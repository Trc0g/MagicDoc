CREATE TABLE IF NOT EXISTS workspace_users(id text PRIMARY KEY,display_name text NOT NULL);
CREATE TABLE IF NOT EXISTS oidc_users(issuer text,subject text,user_id text UNIQUE REFERENCES workspace_users,PRIMARY KEY(issuer,subject));
CREATE TABLE IF NOT EXISTS profile_photos(user_id text PRIMARY KEY REFERENCES workspace_users,avatar text NOT NULL);
CREATE TABLE IF NOT EXISTS oidc_sessions(digest text PRIMARY KEY,issuer text,client text,subject text,sid text,user_id text REFERENCES workspace_users,avatar text,expires double precision,checked_until double precision);
ALTER TABLE oidc_sessions ADD COLUMN IF NOT EXISTS issued_at double precision,
 ADD COLUMN IF NOT EXISTS authorized_at double precision,
 ADD COLUMN IF NOT EXISTS retry_after double precision DEFAULT 0;
UPDATE oidc_sessions SET issued_at=expires-86400,authorized_at=expires-86400 WHERE issued_at IS NULL;
ALTER TABLE oidc_sessions ALTER COLUMN issued_at SET DEFAULT extract(epoch FROM now()),
 ALTER COLUMN authorized_at SET DEFAULT extract(epoch FROM now());
CREATE INDEX IF NOT EXISTS oidc_sid ON oidc_sessions(issuer,client,sid);
CREATE TABLE IF NOT EXISTS oidc_login(digest text PRIMARY KEY,verifier text,nonce text,destination text,expires double precision);
ALTER TABLE oidc_login ADD COLUMN IF NOT EXISTS renew_session text DEFAULT '',
 ADD COLUMN IF NOT EXISTS silent_cookie text DEFAULT '',
 ADD COLUMN IF NOT EXISTS expected_user text DEFAULT '';
CREATE TABLE IF NOT EXISTS oidc_logout(jti text PRIMARY KEY,expires double precision);

CREATE TABLE IF NOT EXISTS knowledge_nodes(id text PRIMARY KEY,name text NOT NULL,parent text REFERENCES knowledge_nodes DEFERRABLE INITIALLY DEFERRED);
CREATE INDEX IF NOT EXISTS nodes_parent ON knowledge_nodes(parent);
CREATE INDEX IF NOT EXISTS nodes_child_cursor ON knowledge_nodes(parent,id);
INSERT INTO knowledge_nodes VALUES('default','我的文档',null) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS files(
 id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),kind text NOT NULL CHECK(kind IN ('rich','md','office')),
 file_key text GENERATED ALWAYS AS (kind||':'||id) STORED UNIQUE,
 name text NOT NULL,icon text NOT NULL DEFAULT '',content text NOT NULL DEFAULT '',storage_name text UNIQUE,
 version bigint NOT NULL DEFAULT 0,created text NOT NULL,updated_at bigint NOT NULL,
 node text REFERENCES knowledge_nodes NOT NULL DEFAULT 'default',deleted_at bigint,owner_id text REFERENCES workspace_users);
-- Older deployments enforced globally unique Markdown titles.
DROP INDEX IF EXISTS markdown_name;
CREATE INDEX IF NOT EXISTS owned_files ON files(owner_id);
CREATE TABLE IF NOT EXISTS changes(doc text REFERENCES files,version bigint,client text NOT NULL,data text NOT NULL,PRIMARY KEY(doc,version));
CREATE TABLE IF NOT EXISTS user_file_state(user_id text REFERENCES workspace_users,file_key text REFERENCES files(file_key),favorite boolean NOT NULL DEFAULT false,opened bigint NOT NULL DEFAULT 0,PRIMARY KEY(user_id,file_key));
CREATE TABLE IF NOT EXISTS state_imports(user_id text PRIMARY KEY REFERENCES workspace_users);
CREATE TABLE IF NOT EXISTS file_grants(file_key text REFERENCES files(file_key),principal text,role text NOT NULL CHECK(role IN ('viewer','editor','admin')),PRIMARY KEY(file_key,principal));
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_constraint WHERE conrelid='file_grants'::regclass AND conname='file_grants_role_check') THEN
  ALTER TABLE file_grants DROP CONSTRAINT file_grants_role_check,
   ADD CONSTRAINT file_grants_roles CHECK(role IN ('viewer','editor','admin'));
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS grants_principal ON file_grants(principal);
CREATE TABLE IF NOT EXISTS policies(
 file_key text PRIMARY KEY REFERENCES files(file_key),scope text NOT NULL DEFAULT 'private' CHECK(scope IN ('private','orgView','orgEdit','public')),
 token text UNIQUE, password_hash text NOT NULL DEFAULT '',expires bigint NOT NULL DEFAULT 0,
 reshare boolean NOT NULL DEFAULT false,requests boolean NOT NULL DEFAULT true,
 copy_level text NOT NULL DEFAULT 'viewer',download_level text NOT NULL DEFAULT 'viewer',print_level text NOT NULL DEFAULT 'viewer',
 revision bigint NOT NULL DEFAULT 0);
ALTER TABLE policies ALTER COLUMN reshare SET DEFAULT false,
 ALTER COLUMN copy_level SET DEFAULT 'viewer',
 ALTER COLUMN download_level SET DEFAULT 'viewer',
 ALTER COLUMN print_level SET DEFAULT 'viewer';
CREATE TABLE IF NOT EXISTS link_visits(digest text PRIMARY KEY,file_key text REFERENCES policies,revision bigint NOT NULL,actor text NOT NULL,expires bigint NOT NULL);
CREATE INDEX IF NOT EXISTS visits_expiry ON link_visits(expires);
CREATE TABLE IF NOT EXISTS access_requests(file_key text REFERENCES files(file_key),user_id text REFERENCES workspace_users,role text NOT NULL CHECK(role IN ('editor','viewer')),PRIMARY KEY(file_key,user_id));
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS requested_at bigint NOT NULL DEFAULT 0;
-- Each application message is bound to one issuer, recipient and request
-- generation. New applications for the same role create different choices.
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS request_id text NOT NULL DEFAULT gen_random_uuid()::text;
-- Grant confirmations and reminder delivery have independent lifetimes.
-- A revoked grant must not be recreated by a delayed confirmation.
CREATE TABLE IF NOT EXISTS mention_grants(
 file_key text REFERENCES files(file_key) ON DELETE CASCADE, recipient text NOT NULL, occurrence text NOT NULL,
 PRIMARY KEY(file_key,recipient,occurrence));
CREATE TABLE IF NOT EXISTS chat_outbox(
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
 issuer text NOT NULL,app_id text NOT NULL,kind text NOT NULL CHECK(kind IN ('request','approved','rejected','mention','stale')),
 file_key text NOT NULL,actor text NOT NULL,recipient text NOT NULL,subject text NOT NULL,
 occurrence text NOT NULL,role text NOT NULL DEFAULT '',block_id text NOT NULL DEFAULT '',
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','cancelled','failed')),
 created_at timestamptz NOT NULL DEFAULT now(),ready timestamptz NOT NULL DEFAULT now(),attempts integer NOT NULL DEFAULT 0,
 last_error text,conversation_id text,message_id text,body text,
 UNIQUE(issuer,app_id,kind,file_key,recipient,occurrence));
CREATE INDEX IF NOT EXISTS chat_ready ON chat_outbox(issuer,app_id,ready) WHERE state='pending';
CREATE UNIQUE INDEX IF NOT EXISTS chat_choice ON chat_outbox(issuer,app_id,message_id) WHERE kind='request' AND message_id IS NOT NULL;
-- Earlier builds queued one choice per manager. Keep delivered bindings
-- and at most one pending attempt. Prefer a possibly delivered RPC, then
-- the author, then the current owner. Never backfill historical requests.
DO $$ BEGIN
 IF to_regclass('chat_admin_checks') IS NOT NULL THEN
  WITH ordered AS (
   SELECT o.id,row_number() OVER (PARTITION BY o.issuer,o.app_id,o.file_key,o.occurrence
    ORDER BY (o.state='sent') DESC,(o.attempts>0) DESC,
      (o.recipient=f.creator_id) DESC NULLS LAST,(o.recipient=f.owner_id) DESC NULLS LAST,o.id) AS pos
   FROM chat_outbox o LEFT JOIN file_scope f USING(file_key)
   WHERE o.kind='request' AND o.state IN ('pending','sent')
  )
  UPDATE chat_outbox o SET state='cancelled',body=NULL,last_error='superseded'
  FROM ordered d WHERE o.id=d.id AND o.state='pending' AND d.pos>1;
  DROP TABLE chat_admin_checks;
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS chat_pending_request ON chat_outbox(issuer,app_id,file_key,occurrence)
 WHERE kind='request' AND state='pending';
CREATE INDEX IF NOT EXISTS chat_active_users ON oidc_sessions(issuer,client,user_id,expires DESC);
-- Persist just the authenticated choice fields. Never store incoming chat
-- content, profile details or the connection secret.
CREATE TABLE IF NOT EXISTS chat_replies(
 issuer text NOT NULL,app_id text NOT NULL,event_cursor bigint NOT NULL,subject text NOT NULL,
 conversation_id text NOT NULL,message_id text NOT NULL,action text NOT NULL CHECK(action IN ('approve','reject')),
 received_at timestamptz NOT NULL DEFAULT now(),processed_at timestamptz,ready timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(issuer,app_id,event_cursor),UNIQUE(issuer,app_id,message_id,conversation_id,subject));
CREATE INDEX IF NOT EXISTS chat_unprocessed ON chat_replies(issuer,app_id,event_cursor) WHERE processed_at IS NULL;
CREATE TABLE IF NOT EXISTS archived_changes (LIKE changes INCLUDING INDEXES);
CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY,applied_at timestamptz DEFAULT now());

-- Each login has an independent, rotating OAuth grant. Session deletion
-- (including back-channel logout) atomically removes its credentials.
CREATE TABLE IF NOT EXISTS oauth_tokens (
 digest text PRIMARY KEY REFERENCES oidc_sessions(digest) ON DELETE CASCADE,
 sealed bytea NOT NULL, expires_at bigint NOT NULL,
 refresh_at bigint, claim text, directory boolean NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_refresh_due ON oauth_tokens(refresh_at) WHERE refresh_at IS NOT NULL;

-- Pre-existing knowledge nodes retain their shared catalog behavior.
CREATE TABLE IF NOT EXISTS folder_owners(
 node text PRIMARY KEY REFERENCES knowledge_nodes(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES workspace_users);
CREATE INDEX IF NOT EXISTS folders_per_owner ON folder_owners(owner_id);
CREATE TABLE IF NOT EXISTS api_creations(
 actor text REFERENCES workspace_users, endpoint text, operation text,
 fingerprint text NOT NULL, resource text NOT NULL,
 PRIMARY KEY(actor,endpoint,operation));

CREATE TABLE IF NOT EXISTS doc_spaces(
 root text PRIMARY KEY REFERENCES knowledge_nodes, issuer text NOT NULL, group_id text NOT NULL,
 UNIQUE(issuer,group_id));
CREATE TABLE IF NOT EXISTS folder_grants(
 node text REFERENCES folder_owners ON DELETE CASCADE,principal text,role text NOT NULL CHECK(role IN ('viewer','editor')),PRIMARY KEY(node,principal));
-- Existing installations used the automatically named two-role check.
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_constraint WHERE conrelid='folder_grants'::regclass AND conname='folder_grants_role_check') THEN
  ALTER TABLE folder_grants DROP CONSTRAINT folder_grants_role_check,
   ADD CONSTRAINT folder_grants_roles CHECK(role IN ('viewer','editor') OR (role='admin' AND principal NOT LIKE 'group:%'));
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS folder_trash(node text PRIMARY KEY REFERENCES folder_owners ON DELETE CASCADE,deleted_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS restricted_nodes(node text PRIMARY KEY REFERENCES folder_owners ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS restricted_files(file_key text PRIMARY KEY REFERENCES files(file_key) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS file_node ON files(node);
CREATE OR REPLACE VIEW folder_tree AS
 WITH RECURSIVE lineage(node,ancestor,inherit) AS (
 SELECT node,node,true FROM folder_owners
 UNION
 SELECT l.node,n.parent,l.inherit AND r.node IS NULL FROM lineage l
 JOIN knowledge_nodes n ON n.id=l.ancestor LEFT JOIN restricted_nodes r ON r.node=l.ancestor WHERE n.parent IS NOT NULL)
 SELECT * FROM lineage;
-- Only managed, top-level knowledge bases have non-inheritable management authority.
CREATE OR REPLACE VIEW knowledge_roots AS
 SELECT o.node,o.owner_id FROM folder_owners o JOIN knowledge_nodes n ON n.id=o.node
 WHERE n.parent IS NULL AND n.id<>'default' AND NOT EXISTS(SELECT FROM doc_spaces s WHERE s.root=n.id);
-- Personal title and authorship are independent. Never consult personal title
-- for access while the resource is inside a library, even across restricted nodes.
ALTER TABLE files ADD COLUMN IF NOT EXISTS creator_id text REFERENCES workspace_users;
ALTER TABLE folder_owners ADD COLUMN IF NOT EXISTS creator_id text REFERENCES workspace_users;
CREATE OR REPLACE VIEW library_nodes AS
 SELECT t.node,r.node AS library_id,r.owner_id FROM folder_tree t JOIN knowledge_roots r ON r.node=t.ancestor;
CREATE OR REPLACE VIEW folder_scope AS
 SELECT o.node,coalesce(l.owner_id,o.owner_id) AS owner_id,o.creator_id,l.library_id
 FROM folder_owners o LEFT JOIN library_nodes l USING(node);
CREATE OR REPLACE VIEW file_scope AS
 SELECT f.id,f.kind,f.file_key,f.name,f.icon,f.storage_name,f.version,f.created,f.updated_at,
 f.node,f.deleted_at,coalesce(l.owner_id,f.owner_id) AS owner_id,f.creator_id,l.library_id
 FROM files f LEFT JOIN library_nodes l USING(node);
CREATE OR REPLACE VIEW knowledge_managers AS
 SELECT node,owner_id AS principal FROM knowledge_roots
 UNION ALL SELECT g.node,g.principal FROM folder_grants g JOIN knowledge_roots r USING(node) WHERE g.role='admin';
CREATE OR REPLACE FUNCTION clear_library_admins() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM folder_grants WHERE node=NEW.id AND role='admin';
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS clear_library_admins ON knowledge_nodes;
CREATE TRIGGER clear_library_admins AFTER UPDATE OF parent ON knowledge_nodes
 FOR EACH ROW WHEN (OLD.parent IS NULL AND NEW.parent IS NOT NULL) EXECUTE FUNCTION clear_library_admins();
CREATE OR REPLACE VIEW folder_access AS
 SELECT t.node,m.principal,'admin'::text AS role FROM folder_tree t JOIN knowledge_managers m ON m.node=t.ancestor
 UNION ALL
 SELECT t.node,g.principal,g.role FROM folder_tree t JOIN folder_grants g ON g.node=t.ancestor WHERE t.inherit AND g.role<>'admin'
 UNION ALL SELECT t.node,'group:'||s.issuer||'|'||s.group_id,'editor' FROM folder_tree t JOIN doc_spaces s ON s.root=t.ancestor WHERE t.inherit
 UNION ALL SELECT t.node,o.owner_id,'editor' FROM folder_tree t JOIN folder_scope o ON t.ancestor=o.node WHERE t.inherit;
CREATE OR REPLACE VIEW effective_grants AS
 SELECT file_key,principal,role FROM file_grants
 UNION ALL SELECT f.file_key,a.principal,a.role FROM files f JOIN folder_access a ON f.node=a.node
 LEFT JOIN restricted_files r ON r.file_key=f.file_key WHERE r.file_key IS NULL OR a.role='admin';
CREATE OR REPLACE VIEW hidden_nodes AS
 SELECT DISTINCT node FROM folder_tree WHERE ancestor IN (SELECT node FROM folder_trash);
CREATE OR REPLACE VIEW space_nodes AS
 SELECT t.node,s.root,'group:'||s.issuer||'|'||s.group_id AS principal FROM folder_tree t JOIN doc_spaces s ON s.root=t.ancestor;

CREATE TABLE IF NOT EXISTS activity(
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 request_id text,actor text, event_type text NOT NULL,resource text NOT NULL,
 attempts int NOT NULL DEFAULT 0, next_try timestamptz, delivered_at timestamptz);
-- Prefer recorded authors when a personal asset was transferred before this migration.
WITH authors AS (SELECT DISTINCT ON(resource) resource,actor FROM activity JOIN workspace_users ON id=actor
 WHERE event_type='document.created' ORDER BY resource,event_id)
UPDATE files f SET creator_id=a.actor FROM authors a WHERE f.id=a.resource AND f.creator_id IS NULL;
UPDATE files SET creator_id=owner_id WHERE creator_id IS NULL AND owner_id IS NOT NULL;
WITH authors AS (SELECT DISTINCT ON(resource) resource,actor FROM activity JOIN workspace_users ON id=actor
 WHERE event_type='folder.created' ORDER BY resource,event_id)
UPDATE folder_owners o SET creator_id=a.actor FROM authors a WHERE o.node=a.resource AND o.creator_id IS NULL;
UPDATE folder_owners SET creator_id=owner_id WHERE creator_id IS NULL;
CREATE INDEX IF NOT EXISTS latest_document_trash ON activity(resource,event_id DESC) WHERE event_type='document.trashed';
CREATE INDEX IF NOT EXISTS pending_activity ON activity(next_try) WHERE next_try IS NOT NULL;
CREATE OR REPLACE FUNCTION studio_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 k text;
 kind text := TG_ARGV[0];
BEGIN
 IF TG_TABLE_NAME='files' THEN
  k:=NEW.id;
  IF TG_OP='UPDATE' THEN
   kind:=CASE WHEN old.deleted_at IS DISTINCT FROM new.deleted_at THEN
      CASE WHEN new.deleted_at IS NULL THEN 'document.restored' ELSE 'document.trashed' END
     WHEN old.node<>new.node THEN 'document.moved'
     WHEN old.name<>new.name THEN 'document.renamed'
     ELSE 'document.updated' END;
  END IF;
 ELSIF TG_TABLE_NAME='knowledge_nodes' THEN
  k:=coalesce(NEW.id,OLD.id);
  IF TG_OP='DELETE' THEN kind:='folder.deleted';
  ELSIF TG_OP='UPDATE' THEN kind:=CASE WHEN old.parent IS DISTINCT FROM new.parent THEN 'folder.moved' ELSE 'folder.renamed' END; END IF;
 ELSIF TG_TABLE_NAME='doc_spaces' THEN k:=NEW.root;
 ELSIF TG_TABLE_NAME IN ('folder_grants','folder_trash','restricted_nodes') THEN
  k:=coalesce(NEW.node,OLD.node);
  IF TG_TABLE_NAME='folder_trash' THEN
   IF EXISTS(SELECT FROM doc_spaces WHERE root=k) THEN kind:=CASE WHEN TG_OP='DELETE' THEN 'space.restored' ELSE 'space.archived' END;
   ELSIF TG_OP='DELETE' THEN kind:='folder.restored'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='policies' THEN
  IF TG_OP='INSERT' AND NEW.revision=0 THEN RETURN NULL; END IF;
  k:=split_part(coalesce(NEW.file_key,OLD.file_key),':',2);
 ELSE k:=split_part(coalesce(NEW.file_key,OLD.file_key),':',2);
 END IF;
 IF nullif(current_setting('magicdoc.actor',true),'') IS NOT NULL THEN
 INSERT INTO activity(request_id,actor,event_type,resource,next_try)
 VALUES(current_setting('magicdoc.request',true),current_setting('magicdoc.actor',true),kind,k,
 CASE WHEN current_setting('magicdoc.notify',true)='1' THEN now() END);
 END IF;
 RETURN NULL;
END $$;
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES ('files','document.created'),('knowledge_nodes','folder.created'),('doc_spaces','space.created'),
 ('folder_trash','folder.trashed'),('policies','policy.changed'),('file_grants','permissions.changed'),
 ('folder_grants','permissions.changed'),('restricted_nodes','permissions.changed'),('restricted_files','permissions.changed')) AS t(tbl,kind)
 LOOP
 EXECUTE format('CREATE OR REPLACE TRIGGER studio_activity AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION studio_event(%L)',r.tbl,r.kind);
 END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS files_node_cursor ON files(node,id) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS office_drafts(doc text PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE);

CREATE TABLE IF NOT EXISTS api_jobs(
 id text PRIMARY KEY,actor text NOT NULL REFERENCES workspace_users, operation text NOT NULL,
 subject text NOT NULL,sid text NOT NULL,issuer text NOT NULL,source text NOT NULL,
 args jsonb NOT NULL,request_key text NOT NULL,state text NOT NULL DEFAULT 'pending',
 completed int NOT NULL DEFAULT 0,total int NOT NULL DEFAULT 0,attempt int NOT NULL DEFAULT 0,
 ready timestamptz NOT NULL DEFAULT now(),result jsonb,error text,download bytea,filename text,
 UNIQUE(actor,operation,source,request_key));
CREATE INDEX IF NOT EXISTS job_ready ON api_jobs(ready) WHERE state IN ('pending','running');

CREATE TABLE IF NOT EXISTS dpop_replays(
 verifier text NOT NULL,jkt text NOT NULL,proof_id text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(verifier,jkt,proof_id));
CREATE INDEX IF NOT EXISTS dpop_cleanup ON dpop_replays(recorded_at);
ALTER TABLE api_jobs ADD COLUMN IF NOT EXISTS token_id text;
ALTER TABLE api_jobs ADD COLUMN IF NOT EXISTS token_binding text;
ALTER TABLE api_jobs ADD COLUMN IF NOT EXISTS token_exp bigint;
ALTER TABLE api_jobs ADD COLUMN IF NOT EXISTS source_client text;

-- One shared, encrypted sender key ring per OIDC registration.
CREATE TABLE IF NOT EXISTS sender_keys (
 registration text PRIMARY KEY, sealed bytea NOT NULL
);

CREATE TABLE IF NOT EXISTS document_attachments(
 id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
 doc_id text NOT NULL REFERENCES files(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
 name text NOT NULL,
 size bigint NOT NULL CHECK(size >= 0),
 content_type text NOT NULL DEFAULT 'application/octet-stream',
 data bytea NOT NULL,
 created_at bigint NOT NULL,
 creator_id text REFERENCES workspace_users
);
CREATE INDEX IF NOT EXISTS document_attachments_doc ON document_attachments(doc_id);

-- Staging keys are separate from immutable objects. Retain consumed tickets
-- until the signed PUT has expired so a second PUT cannot leak a staging file.
CREATE TABLE IF NOT EXISTS media_uploads(
 id text PRIMARY KEY, doc_id text NOT NULL, actor text NOT NULL, backend text NOT NULL,
 name text NOT NULL, is_image boolean NOT NULL, size bigint NOT NULL, checksum text NOT NULL,
 expires_at timestamptz NOT NULL, consumed boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS media_upload_expiry ON media_uploads(expires_at);

-- Object rows outlive individual document references. A tombstone makes failed
-- backend deletions retryable without ever reusing a key that is being removed.
CREATE TABLE IF NOT EXISTS storage_objects(
 id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
 backend text NOT NULL, sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 size bigint NOT NULL CHECK(size>=0), ready boolean NOT NULL DEFAULT false,
 deleting boolean NOT NULL DEFAULT false, touched_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS storage_digest ON storage_objects(backend,sha256) WHERE NOT deleting;
CREATE INDEX IF NOT EXISTS storage_age ON storage_objects(touched_at);
ALTER TABLE document_attachments ALTER COLUMN data DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS object_id text REFERENCES storage_objects(id),
 ADD COLUMN IF NOT EXISTS thumbnail_id text REFERENCES storage_objects(id),
 ADD COLUMN IF NOT EXISTS is_image boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS unlinked_at timestamptz DEFAULT now();
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='document_attachments'::regclass AND conname='attachment_payload') THEN
  ALTER TABLE document_attachments ADD CONSTRAINT attachment_payload CHECK(
    (data IS NULL) <> (object_id IS NULL) AND (NOT is_image OR object_id IS NOT NULL));
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS storage_original ON document_attachments(object_id);
CREATE INDEX IF NOT EXISTS storage_thumbnail ON document_attachments(thumbnail_id) WHERE thumbnail_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS storage_unlinked ON document_attachments(unlinked_at) WHERE unlinked_at IS NOT NULL;

-- Current Office payload, previous committed revisions and original Example
-- history files all participate in deduplication and garbage collection.
CREATE TABLE IF NOT EXISTS office_objects (
 doc text REFERENCES files(id) ON DELETE CASCADE,
 slot text NOT NULL, object_id text NOT NULL REFERENCES storage_objects(id),
 edit_key text UNIQUE, force_time bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(doc,slot), CHECK((slot='current')=(edit_key IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS office_payload ON office_objects(object_id);
CREATE TABLE IF NOT EXISTS office_saves (
 doc text REFERENCES files(id) ON DELETE CASCADE,
 edit_key text NOT NULL, receipt text NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(doc,edit_key,receipt)
);
CREATE OR REPLACE VIEW storage_references AS
 SELECT object_id FROM document_attachments WHERE object_id IS NOT NULL
 UNION ALL SELECT thumbnail_id FROM document_attachments WHERE thumbnail_id IS NOT NULL
 UNION ALL SELECT object_id FROM office_objects;
