package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
)

// The old engine is never linked into the service. Consume an offline export
// exactly once, under a single transaction, before accepting any requests.
func importData(db *sql.DB, r io.Reader) {
	var data map[string]json.RawMessage
	dec := json.NewDecoder(r)
	check(dec.Decode(&data))
	if string(data["format"]) != `"workspace-v1"` || dec.Decode(new(any)) != io.EOF {
		panic("invalid workspace backup")
	}
	tx, e := db.Begin()
	check(e)
	defer tx.Rollback()
	_, e = tx.Exec("LOCK TABLE files,workspace_users,knowledge_nodes,migrations IN ACCESS EXCLUSIVE MODE")
	check(e)
	var existing bool
	check(tx.QueryRow("SELECT EXISTS(SELECT FROM migrations UNION ALL SELECT FROM files UNION ALL SELECT FROM workspace_users UNION ALL SELECT FROM knowledge_nodes WHERE id<>'default')").Scan(&existing))
	if existing {
		panic("refusing to overwrite initialized workspace")
	}
	load := func(table, query string) {
		raw := data[table]
		if len(raw) == 0 || raw[0] != '[' {
			panic("missing " + table)
		}
		res, e := tx.Exec(query, string(raw))
		check(e)
		n, e := res.RowsAffected()
		check(e)
		var count int64
		check(tx.QueryRow("SELECT jsonb_array_length($1::jsonb)", string(raw)).Scan(&count))
		if n != count {
			panic("row count mismatch: " + table)
		}
		fmt.Println(table, n)
	}
	for _, name := range []string{"workspace_users", "oidc_users", "oidc_sessions", "oidc_logout", "profile_photos", "state_imports"} {
		load(name, "INSERT INTO "+name+" SELECT * FROM jsonb_populate_recordset(null::"+name+",$1::jsonb)")
	}
	load("knowledge_nodes", "INSERT INTO knowledge_nodes SELECT * FROM jsonb_populate_recordset(null::knowledge_nodes,$1::jsonb) ON CONFLICT(id) DO UPDATE SET name=excluded.name,parent=excluded.parent")
	for table, kind := range map[string]string{"rich_documents": "rich", "docs": "md", "office_files": "office"} {
		load(table, `INSERT INTO files(id,kind,name,icon,storage_name,content,version,created,updated_at)
 SELECT x->>'id','`+kind+`',x->>'name',coalesce(x->>'icon',''),x->>'storage_name',coalesce(x->>'content',x->>'text',''),coalesce((x->>'version')::bigint,0),coalesce(x->>'created',''),coalesce((x->>'updated_at')::bigint,0) FROM jsonb_array_elements($1::jsonb) AS x`)
	}
	load("knowledge_files", "UPDATE files SET node=x->>'node' FROM jsonb_array_elements($1::jsonb) x WHERE file_key=x->>'file_key'")
	load("document_trash", "UPDATE files SET deleted_at=(x->>'deleted_at')::bigint FROM jsonb_array_elements($1::jsonb) x WHERE file_key=x->>'file_key'")
	load("file_creators", "UPDATE files SET owner_id=x->>'user_id',creator_id=x->>'user_id' FROM jsonb_array_elements($1::jsonb) x WHERE file_key=x->>'file_key'")
	load("user_file_state", `INSERT INTO user_file_state SELECT x->>'user_id',x->>'file_key',(x->>'favorite')::boolean,coalesce(floor(extract(epoch from (x->>'last_opened_at')::timestamptz)*1000)::bigint,0) FROM jsonb_array_elements($1::jsonb) x`)
	load("file_grants", "INSERT INTO file_grants SELECT * FROM jsonb_populate_recordset(null::file_grants,$1::jsonb)")
	_, e = tx.Exec("CREATE TEMP TABLE staged_changes (LIKE changes) ON COMMIT DROP")
	check(e)
	load("edits", "INSERT INTO staged_changes SELECT x->>'id',(x->>'version')::bigint,coalesce((x->>'data')::jsonb->>'clientID',''),x->>'data' FROM jsonb_array_elements($1::jsonb) x")
	load("rich_changes", "INSERT INTO staged_changes SELECT x->>'doc',(x->>'version')::bigint,x->>'client',x->>'steps' FROM jsonb_array_elements($1::jsonb) x")
	// Keep historical edits whose source file has already been removed out of live collaboration.
	_, e = tx.Exec(`INSERT INTO changes SELECT s.* FROM staged_changes s JOIN files f ON s.doc=f.id;
    INSERT INTO archived_changes SELECT s.* FROM staged_changes s WHERE NOT EXISTS(SELECT FROM files f WHERE f.id=s.doc)`)
	check(e)
	_, e = tx.Exec("INSERT INTO migrations(name) VALUES('workspace-v1'); UPDATE oidc_sessions SET checked_until=0,issued_at=expires-86400,authorized_at=expires-86400,retry_after=0")
	check(e)
	check(tx.Commit())
}
