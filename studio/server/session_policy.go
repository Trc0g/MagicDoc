package main

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

// Session deadlines use epoch seconds, unlike oauth_tokens (milliseconds).
type sessionPolicy struct {
	ttl, before, maximum int64
	sliding              bool
}

var defaultSession = sessionPolicy{7 * 86400, 3 * 86400, 30 * 86400, true}

func sessionConfig() (sessionPolicy, error) {
	s := defaultSession
	for key, dst := range map[string]*int64{"MAGICDOC_SESSION_TTL": &s.ttl, "MAGICDOC_SESSION_RENEW_BEFORE": &s.before, "MAGICDOC_SESSION_MAX_AGE": &s.maximum} {
		if v := os.Getenv(key); v != "" {
			d, err := time.ParseDuration(v)
			if err != nil || d < time.Second || d%time.Second != 0 {
				return s, fmt.Errorf("%s must be a positive whole-second duration", key)
			}
			*dst = int64(d / time.Second)
		}
	}
	if v := os.Getenv("MAGICDOC_SESSION_SLIDING"); v != "" {
		b, err := strconv.ParseBool(v)
		if err != nil {
			return s, fmt.Errorf("invalid MAGICDOC_SESSION_SLIDING")
		}
		s.sliding = b
	}
	if s.ttl > s.maximum || s.sliding && s.before >= s.ttl {
		return s, fmt.Errorf("require session renew-before < TTL <= max age")
	}
	return s, nil
}
func (p *provider) policy() sessionPolicy {
	if p.policyConfig.ttl == 0 {
		return defaultSession
	}
	return p.policyConfig
}

func (c *request) activity() {
	p := c.auth
	s := p.policy()
	now := time.Now().Unix()
	if s.sliding && c.deadline <= now+s.before {
		var deadline float64
		if exists(c.db.QueryRowContext(c.r.Context(), `UPDATE oidc_sessions
   SET expires=LEAST($2::float8+$3::float8,issued_at+$4)
   WHERE digest=$1 AND expires>$2 AND expires<=$2+$5 AND expires<issued_at+$4
   RETURNING expires`, c.session, now, s.ttl, s.maximum, s.before).Scan(&deadline)) {
			c.setCookie(p.cookie, c.cookie(p.cookie), int(int64(deadline)-now))
		}
	}
	respond(c.w, 200, M{})
}

// One attempt per session across tabs. A lost refresh response must never
// cause the one-time token to be sent again.
func (c *request) renewGrant() {
	result, err := c.db.ExecContext(c.r.Context(), `UPDATE oidc_sessions SET retry_after=extract(epoch FROM now())+300
 WHERE digest=$1 AND expires>extract(epoch FROM now()) AND retry_after<=extract(epoch FROM now())
 AND (authorized_at<=extract(epoch FROM now())-82800 OR NOT EXISTS
 (SELECT 1 FROM oauth_tokens WHERE digest=$1 AND expires_at>$2))`, c.session, now())
	check(err)
	n, err := result.RowsAffected()
	check(err)
	if n == 0 {
		respond(c.w, 200, M{})
		return
	}
	c.login(false)
}
