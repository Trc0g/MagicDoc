#!/bin/sh
# Run against an offline backup only. stdout contains private workspace data.
set -eu
db=${1:?Pass an offline workspace backup}
test -f "$db"
test "$(sqlite3 -readonly "$db" 'pragma quick_check')" = ok
printf '{"format":"workspace-v1"'
for t in rich_documents docs edits rich_changes office_files knowledge_nodes knowledge_files document_trash workspace_users file_creators user_file_state oidc_users oidc_sessions oidc_logout file_grants state_imports profile_photos; do
  printf ',"%s":' "$t"
  if [ "$(sqlite3 -readonly "$db" "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='$t'")" = 1 ] && [ "$(sqlite3 -readonly "$db" "SELECT EXISTS(SELECT 1 FROM $t)")" = 1 ]; then
    sqlite3 -readonly -json "$db" "SELECT * FROM $t"
  else
    printf '[]'
  fi
done
printf '}\n'
