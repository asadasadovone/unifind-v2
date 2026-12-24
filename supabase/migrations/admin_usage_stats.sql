-- Admin stats without a service role key: the app runs with the anon key
-- (RLS blocks SELECT on ai_usage) and instead calls a security-definer
-- function that verifies a shared token from admin_config and returns a
-- single JSONB summary. Nothing readable by anon is exposed.

create table if not exists public.admin_config (
  id    int primary key default 1,
  token text not null,
  constraint admin_config_singleton check (id = 1)
);

-- Insert a placeholder row only if the table is empty, so re-running the
-- migration never clobbers a real token. The operator rotates it with:
--   update public.admin_config set token = '...' where id = 1;
insert into public.admin_config (id, token)
  values (1, 'change-me')
  on conflict (id) do nothing;

-- Lock admin_config down. The function below runs as its owner and can
-- still read it; nobody else can.
alter table public.admin_config enable row level security;
revoke all on public.admin_config from anon, authenticated, public;

create or replace function public.admin_usage_stats(p_token text, p_days int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  expected_token text;
  since          timestamptz := now() - (p_days || ' days')::interval;
  result         jsonb;
begin
  select token into expected_token from public.admin_config where id = 1;
  if p_token is distinct from expected_token then
    raise exception 'forbidden';
  end if;

  with win as (
    select *
      from public.ai_usage
     where created_at >= since
  ),
  per_chat as (
    select coalesce(user_id::text, session_id, '_') as chat_key,
           count(*) as cnt
      from win
     group by 1
  ),
  top as (
    select user_id,
           coalesce(sum(input_tokens), 0)::bigint  as input_tokens,
           coalesce(sum(output_tokens), 0)::bigint as output_tokens
      from win
     where user_id is not null
     group by user_id
     order by coalesce(sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)), 0) desc
     limit 10
  )
  select jsonb_build_object(
    'signups',
      (select count(*) from auth.users where created_at >= since),
    'chatting_users',
      (select count(distinct user_id) from win where user_id is not null),
    'total_messages',
      (select count(*) from win),
    'median_messages_per_chat',
      coalesce((select percentile_cont(0.5) within group (order by cnt) from per_chat), 0),
    'input_tokens',
      coalesce((select sum(input_tokens) from win), 0),
    'output_tokens',
      coalesce((select sum(output_tokens) from win), 0),
    'anon_messages',
      (select count(*) from win where user_id is null),
    'signed_in_messages',
      (select count(*) from win where user_id is not null),
    'top_users',
      coalesce(
        (select jsonb_agg(
           jsonb_build_object(
             'user_id',       user_id,
             'input_tokens',  input_tokens,
             'output_tokens', output_tokens
           )
         )
         from top),
        '[]'::jsonb
      )
  ) into result;

  return result;
end;
$$;

-- Only anon needs to execute this; authenticated users don't call it.
revoke all on function public.admin_usage_stats(text, int) from public;
grant execute on function public.admin_usage_stats(text, int) to anon;
