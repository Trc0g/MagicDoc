package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"time"
)

const copyScopes = "magicdoc.folders.read magicdoc.folders.create magicdoc.documents.read magicdoc.documents.create"

func (c *request) enqueue(kind, source string, args any) M {
	key := c.r.Header.Get("Idempotency-Key")
	valid(len(key) > 0 && len(key) <= 128)
	var k, state string
	foundJob := exists(c.row(`INSERT INTO api_jobs(id,actor,operation,source,issuer,subject,sid,args,request_key,token_id,token_binding,token_exp,source_client)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
 ON CONFLICT(actor,operation,source,request_key) DO UPDATE SET request_key=excluded.request_key WHERE api_jobs.args=excluded.args
 RETURNING id,state`, id(), c.uid, kind, source, c.auth.issuer, c.identity.Subject, c.identity.SID, encode(args), digest(c.sourceClient)+":"+key, c.identity.TokenID, c.tokenBinding, c.delegationExp, c.sourceClient).Scan(&k, &state))
	if !foundJob {
		fail(409, "idempotency_conflict")
	}
	c.status = 202
	return M{"task_id": k, "status": state}
}
func (c *request) taskAPI(d *delegated, p []string, out **exportData) M {
	found(len(p) == 2 || len(p) == 3)
	var kind, state, src, errText, result string
	var total, done int
	found(exists(c.row("SELECT operation,state,source,total,completed,coalesce(result::text,'null'),coalesce(error,'') FROM api_jobs WHERE id=$1 AND actor=$2 AND source_client=$3", p[1], c.uid, c.sourceClient).Scan(&kind, &state, &src, &total, &done, &result, &errText)))
	if kind == "export" {
		d.need("documents.export")
	} else {
		d.need("folders.read")
	}
	if len(p) == 3 && p[2] == "cancel" && c.r.Method == "POST" {
		if c.exec("UPDATE api_jobs SET state='cancelled' WHERE id=$1 AND actor=$2 AND state IN ('pending','running')", p[1], c.uid) == 0 {
			fail(409, "conflict")
		}
		state = "cancelled"
	} else if len(p) == 3 && p[2] == "download" && c.r.Method == "GET" {
		found(kind == "export" && state == "completed")
		f := c.apiFile(src)
		allow(f.perm(f.Download))
		e := new(exportData)
		found(exists(c.row("SELECT filename,download FROM api_jobs WHERE id=$1 AND download IS NOT NULL AND ready>now()", p[1]).Scan(&e.name, &e.data)))
		*out = e
		return nil
	} else {
		found(len(p) == 2 && c.r.Method == "GET")
	}
	return M{"task_id": p[1], "operation": kind, "status": state, "total": total, "completed": done, "result": json.RawMessage(result), "error": errText}
}
func (a *app) jobLoop() {
	nextSweep := time.Time{}
	for {
		if time.Now().After(nextSweep) {
			_, _ = a.db.Exec("DELETE FROM dpop_replays WHERE recorded_at < now()-interval '2 minutes'")
			nextSweep = time.Now().Add(30 * time.Second)
		}
		_, _ = a.db.Exec("UPDATE api_jobs SET download=NULL WHERE download IS NOT NULL AND ready<now()")
		if !a.runJob() {
			time.Sleep(2 * time.Second)
		}
	}
}
func (a *app) runJob() (worked bool) {
	if !a.auth.replay.ready() {
		return false
	}
	var k, uid, kind, src, subject, sid, args, key, tid, binding, client string
	var exp int64
	var attempt int
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	var c *request
	var staged []string
	defer func() {
		if v := recover(); v != nil {
			if c != nil && c.tx != nil {
				c.tx.Rollback()
				for _, file := range staged {
					os.Remove(file)
				}
			}
			if k != "" {
				code := "dependency_unavailable"
				again := attempt < 3
				if f, ok := v.(failure); ok && f.status < 500 {
					code = f.message
					again = false
				}
				_, _ = a.db.Exec(`UPDATE api_jobs SET state=CASE WHEN $1 THEN 'pending' ELSE 'failed' END,error=$2,ready=now()+interval '10 seconds' WHERE id=$3 AND attempt=$4 AND state='running'`, again, code, k, attempt)
			}
			worked = false
		}
	}()
	e := a.db.QueryRowContext(ctx, `UPDATE api_jobs SET state='running',attempt=attempt+1,ready=now()+interval '6 minutes',error=NULL,completed=0
 WHERE id=(SELECT id FROM api_jobs WHERE state IN ('pending','running') AND ready<=now() AND issuer=$1 ORDER BY ready LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING id,actor,operation,source,subject,sid,args,request_key,attempt,coalesce(token_id,''),coalesce(token_binding,''),coalesce(token_exp,0),coalesce(source_client,'')`, a.auth.issuer).Scan(&k, &uid, &kind, &src, &subject, &sid, &args, &key, &attempt, &tid, &binding, &exp, &client)
	if errors.Is(e, sql.ErrNoRows) {
		return false
	}
	check(e)
	if exp <= time.Now().Unix() || tid == "" || !approvedSource(client) {
		fail(401, "delegation_expired")
	}
	jobCtx, stop := context.WithDeadline(ctx, time.Unix(exp, 0))
	defer stop()
	key = strings.TrimPrefix(key, digest(client)+":")
	r, e := http.NewRequestWithContext(jobCtx, "POST", a.auth.origin+"/openapi/v1/folders/"+src+"/copy", strings.NewReader(args))
	check(e)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Idempotency-Key", key)
	c = &request{app: a, uid: uid, post: true, r: r, w: httptest.NewRecorder(), identity: checkKey{Subject: subject, SID: sid, TokenID: tid}, job: k, tokenBinding: binding, sourceClient: client, delegationExp: exp}
	c.authorizeDelegation()
	c.begin()
	c.actor()
	var result M
	var data []byte
	var filename string
	if kind == "copy" {
		result = c.copyFolder(&delegated{Scope: copyScopes}, src, &staged)
	} else {
		f := c.apiFile(src)
		allow(f.perm(f.Download))
		var format string
		check(json.Unmarshal([]byte(args), &format))
		file := c.converted(f, format)
		data = file.data
		filename = file.name
		result = M{"filename": filename}
	}
	c.refreshAPI()
	found(c.exec(`UPDATE api_jobs SET state='completed',ready=now()+interval '1 hour',result=$1,download=$2,filename=$3,completed=greatest(total,1),total=greatest(total,1) WHERE id=$4 AND state='running' AND attempt=$5`, encode(result), data, filename, k, attempt) == 1)
	staged = nil
	check(c.tx.Commit())
	c.tx = nil
	return true
}
func (c *request) refreshAPI() {
	if !c.auth.replay.ready() {
		fail(503, "replay_store_unavailable")
	}
	if !c.liveSession() {
		c.authorizeDelegation()
	}
	var ids []string
	for _, k := range c.verified {
		if !c.groupQueue().current(k) {
			ids = append(ids, k.Group)
		}
	}
	if len(ids) > 0 {
		c.verifyGroups(ids)
	}
	c.checkAccess()
}
