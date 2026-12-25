-- Durable per-user limits for the server endpoints that cost money or send messages.
-- Each user can only spend their own allowance; nobody can read or reset the counters from the browser.
create table if not exists public.api_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  day date not null default (now() at time zone 'utc')::date,
  day_count integer not null default 0,
  minute_start timestamptz not null default now(),
  minute_count integer not null default 0,
  primary key (user_id, kind)
);

alter table public.api_usage enable row level security;
revoke all on table public.api_usage from public, anon, authenticated;

-- Counts one request for the signed-in user. Returns 'ok', 'minute' or 'day' (the limit that was reached).
-- To change a limit, edit the numbers below and run this file again.
create or replace function public.consume_api_quota(p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  -- Always UTC: the session time zone can be chosen by the caller (Prefer: timezone=...).
  v_today date := (now() at time zone 'utc')::date;
  v_per_minute integer;
  v_per_day integer;
  v_usage public.api_usage;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  case p_kind
    when 'coach' then v_per_minute := 8; v_per_day := 60;
    when 'parse' then v_per_minute := 8; v_per_day := 60;
    when 'rest_alert' then v_per_minute := 30; v_per_day := 400;
    else raise exception 'Unknown usage kind' using errcode = '22023';
  end case;

  insert into public.api_usage (user_id, kind, day) values (v_user, p_kind, v_today)
  on conflict (user_id, kind) do nothing;

  -- The row lock makes simultaneous requests count one at a time.
  select * into v_usage from public.api_usage
  where user_id = v_user and kind = p_kind for update;

  if v_usage.day < v_today then
    v_usage.day := v_today;
    v_usage.day_count := 0;
  end if;
  if v_usage.minute_start <= clock_timestamp() - interval '1 minute' then
    v_usage.minute_start := clock_timestamp();
    v_usage.minute_count := 0;
  end if;

  if v_usage.day_count >= v_per_day then return 'day'; end if;
  if v_usage.minute_count >= v_per_minute then return 'minute'; end if;

  update public.api_usage set
    day = v_usage.day,
    day_count = v_usage.day_count + 1,
    minute_start = v_usage.minute_start,
    minute_count = v_usage.minute_count + 1
  where user_id = v_user and kind = p_kind;
  return 'ok';
end;
$$;

revoke all on function public.consume_api_quota(text) from public, anon;
grant execute on function public.consume_api_quota(text) to authenticated;

notify pgrst, 'reload schema';
