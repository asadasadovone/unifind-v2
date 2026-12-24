-- AI usage log. One row per completed Anthropic response from /api/chat.
-- No message content is ever stored here; this table is for counts only.

create table if not exists public.ai_usage (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  user_id       uuid,                    -- null for anonymous visitors
  session_id    text,                    -- stable anonymous id per browser
  model         text,
  input_tokens  int,
  output_tokens int,
  program_id    text,
  message_index int
);

create index if not exists ai_usage_created_at_idx on public.ai_usage (created_at desc);
create index if not exists ai_usage_user_id_idx    on public.ai_usage (user_id);
create index if not exists ai_usage_session_id_idx on public.ai_usage (session_id);

-- RLS: anonymous visitors (no session) MUST be able to insert, since most
-- chat traffic is pre-signup. Nobody anonymous may read. Only authenticated
-- requests may select — the admin stats page runs with elevated creds and
-- bypasses RLS entirely.

alter table public.ai_usage enable row level security;

-- Table privileges are checked before RLS; grant the minimum each role needs.
grant usage on schema public to anon, authenticated;
grant insert on table public.ai_usage to anon;
grant insert, select on table public.ai_usage to authenticated;

drop policy if exists ai_usage_anon_insert on public.ai_usage;
create policy ai_usage_anon_insert
  on public.ai_usage
  for insert
  to anon
  with check (true);

drop policy if exists ai_usage_authenticated_select on public.ai_usage;
create policy ai_usage_authenticated_select
  on public.ai_usage
  for select
  to authenticated
  using (true);
