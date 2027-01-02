-- Family board: people who joined with one code see each other's name, streak and XP.
-- Clients only call the functions below; the tables are not readable through the API.
create table public.families (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default upper(left(replace(gen_random_uuid()::text, '-', ''), 10)),
  created_at timestamptz not null default now()
);

-- One family per user.
create table public.family_members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  name text not null,
  joined_at timestamptz not null default now(),
  constraint family_members_name check (name = btrim(name) and char_length(name) between 1 and 24)
);
create index family_members_family on public.family_members (family_id);

alter table public.families enable row level security;
alter table public.family_members enable row level security;
revoke all on table public.families, public.family_members from anon, authenticated;

-- The last member to go (also by deleting the account) takes the family with them.
create function private.drop_empty_family()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.families f
  where f.id = old.family_id
    and not exists (select 1 from public.family_members m where m.family_id = f.id);
  return null;
end;
$$;
revoke all on function private.drop_empty_family() from public;
create trigger family_members_drop_empty after delete or update of family_id on public.family_members
  for each row execute function private.drop_empty_family();

-- null when the caller has no family. Progress is written by clients, so only values of
-- the expected type are passed on. Dates are returned as they are: each learner's "today"
-- is known only to the app.
create function public.family_board()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'code', f.code,
    'members', (
      select jsonb_agg(jsonb_build_object(
        'me', m.user_id = auth.uid(),
        'name', m.name,
        'streak', case when jsonb_typeof(p.data #> '{streak,current}') = 'number' then p.data #> '{streak,current}' end,
        'lastActive', left(p.data #>> '{streak,lastActiveDate}', 10),
        'freeze', coalesce(p.data #> '{streak,freezeEquipped}' = 'true'::jsonb
          and p.data #> '{streak,freezesAvailable}' > '0'::jsonb, false),
        'days', (
          select coalesce(jsonb_object_agg(d.key, d.value), '{}')
          from jsonb_each(case when jsonb_typeof(p.data -> 'xpByDay') = 'object' then p.data -> 'xpByDay' else '{}' end) d
          where d.key ~ '^\d{4}-\d\d-\d\d$'
            and d.key between to_char(now() - interval '8 days', 'YYYY-MM-DD') and to_char(now() + interval '1 day', 'YYYY-MM-DD')
            and jsonb_typeof(d.value) = 'number'
        )
      ) order by m.joined_at, m.user_id)
      from public.family_members m
      left join public.progress p on p.user_id = m.user_id
      where m.family_id = f.id
    )
  )
  from public.families f
  join public.family_members own on own.family_id = f.id
  where own.user_id = auth.uid();
$$;

create function public.family_create(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.families default values returning id into v_id;
  insert into public.family_members as m (user_id, family_id, name) values (auth.uid(), v_id, btrim(p_name))
  on conflict (user_id) do update set family_id = excluded.family_id, name = excluded.name, joined_at = now();
  return public.family_board();
end;
$$;

create function public.family_join(p_code text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- The lock keeps two people from taking the last place together.
  select id into v_id from public.families where code = upper(btrim(p_code)) for update;
  if v_id is null then
    raise exception 'no such family' using errcode = 'P0002';
  end if;
  if (select count(*) from public.family_members where family_id = v_id and user_id <> auth.uid()) >= 10 then
    raise exception 'family is full' using errcode = '54000';
  end if;
  insert into public.family_members as m (user_id, family_id, name) values (auth.uid(), v_id, btrim(p_name))
  on conflict (user_id) do update set family_id = excluded.family_id, name = excluded.name,
    joined_at = case when m.family_id = excluded.family_id then m.joined_at else now() end;
  return public.family_board();
end;
$$;

create function public.family_leave()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.family_members where user_id = auth.uid();
$$;

revoke all on function public.family_board() from public, anon;
revoke all on function public.family_create(text) from public, anon;
revoke all on function public.family_join(text, text) from public, anon;
revoke all on function public.family_leave() from public, anon;
grant execute on function public.family_board() to authenticated;
grant execute on function public.family_create(text) to authenticated;
grant execute on function public.family_join(text, text) to authenticated;
grant execute on function public.family_leave() to authenticated;
