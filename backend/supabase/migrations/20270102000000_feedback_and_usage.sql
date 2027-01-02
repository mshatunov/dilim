-- Anonymous feedback and daily usage counters. Nobody can read them through the API:
-- clients only call the two functions below, the owner reads the tables in the dashboard.
create table public.feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null,
  message text not null default '',
  context jsonb not null default '{}',
  constraint feedback_kind check (kind in ('idea', 'mistake')),
  constraint feedback_message_size check (char_length(message) <= 2000),
  constraint feedback_idea_has_text check (kind <> 'idea' or btrim(message) <> ''),
  constraint feedback_context_is_object check (jsonb_typeof(context) = 'object'),
  constraint feedback_context_size check (octet_length(context::text) <= 4096)
);
create index feedback_created_at on public.feedback (created_at);

create table public.usage_daily (
  day date not null default (now() at time zone 'utc')::date,
  event text not null,
  count bigint not null default 1,
  primary key (day, event),
  constraint usage_daily_event check (event ~ '^[a-z0-9_]{1,64}$')
);

alter table public.feedback enable row level security;
alter table public.usage_daily enable row level security;
revoke all on table public.feedback, public.usage_daily from anon, authenticated;

-- The daily cap keeps a script with the public key from filling the database.
create function public.send_feedback(p_kind text, p_message text, p_context jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('dilim.feedback'));
  if (select count(*) from public.feedback where created_at > now() - interval '1 day') >= 500 then
    raise exception 'too much feedback today' using errcode = '54000';
  end if;
  insert into public.feedback (kind, message, context)
  values (p_kind, coalesce(btrim(p_message), ''), coalesce(p_context, '{}'));
end;
$$;

-- Counts only: no user, device or time of day is stored.
create function public.track_event(p_event text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
begin
  update public.usage_daily set count = count + 1 where day = v_day and event = p_event;
  if found then
    return;
  end if;
  if (select count(*) from public.usage_daily where day = v_day) >= 500 then
    return;
  end if;
  insert into public.usage_daily as u (day, event) values (v_day, p_event)
  on conflict (day, event) do update set count = u.count + 1;
end;
$$;

revoke all on function public.send_feedback(text, text, jsonb) from public;
revoke all on function public.track_event(text) from public;
grant execute on function public.send_feedback(text, text, jsonb) to anon, authenticated;
grant execute on function public.track_event(text) to anon, authenticated;
