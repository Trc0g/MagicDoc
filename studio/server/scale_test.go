package main

import (
	"crypto/md5"
	"fmt"
	"net/http/httptest"
	"os"
	"sort"
	"testing"
	"time"
)

func TestScalePages(t *testing.T) {
	if os.Getenv("STUDIO_SCALE_TEST") != "1" {
		t.Skip("opt in on isolated DB")
	}
	db := testDatabase(t)
	tx, e := db.Begin()
	check(e)
	defer tx.Rollback()
	r := httptest.NewRequest("GET", "/openapi/v1/documents?limit=50", nil)
	c := &request{app: &app{db: db, auth: &provider{issuer: "scale"}}, tx: tx, uid: "scale1", r: r}
	c.exec(`INSERT INTO workspace_users SELECT 'scale'||i,'测试' FROM generate_series(1,10000)i;
 INSERT INTO oidc_users SELECT 'scale','subject'||i,'scale'||i FROM generate_series(1,10000)i;
 INSERT INTO knowledge_nodes SELECT md5('folder'||i),'测试目录',CASE WHEN i BETWEEN 2 AND 20 THEN md5('folder'||(i-1)) ELSE 'default' END FROM generate_series(1,10000)i;
 INSERT INTO folder_owners SELECT md5('folder'||i),'scale1' FROM generate_series(1,10000)i;
 INSERT INTO files(id,kind,name,created,updated_at,node,owner_id)
 SELECT md5('file'||i),'rich','测试'||i,'2026',i,md5('folder'||CASE WHEN i<=10000 THEN 1 ELSE (i%9999)+2 END),'scale1' FROM generate_series(1,100000)i;
 INSERT INTO file_grants SELECT 'rich:'||md5('file'||i),'group:scale|'||((i+j)%1000),'viewer' FROM generate_series(1,100000)i CROSS JOIN generate_series(1,5)j;
 ANALYZE files;ANALYZE file_grants;ANALYZE folder_owners;ANALYZE knowledge_nodes`)
	for _, node := range []string{"", fmt.Sprintf("%x", md5.Sum([]byte("folder1")))} {
		times := []time.Duration{}
		for i := 0; i < 20; i++ {
			start := time.Now()
			page := c.documentPage(node, M{})
			times = append(times, time.Since(start))
			if len(page["items"].([]M)) != 50 || page["has_more"] != true {
				t.Fatal("short page")
			}
			r.URL.RawQuery = "limit=50&cursor=" + str(page["next_cursor"])
		}
		sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
		t.Logf("node %q p50=%v p95=%v", node, times[9], times[18])
		r.URL.RawQuery = "limit=50"
	}
}
