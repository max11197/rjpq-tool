-- 免費專案防暫停用：GitHub Actions 每天呼叫一次，產生資料庫查詢
-- 已套用到 Supabase 專案 rjpq-tool；Data API 的 Exposed schemas 只開 keepalive
create schema if not exists keepalive;
revoke all on schema keepalive from public;
grant usage on schema keepalive to anon;

create or replace function keepalive.ping()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$ select now() $$;

revoke all on function keepalive.ping() from public;
grant execute on function keepalive.ping() to anon;
