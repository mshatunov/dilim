-- One row of synced progress per user. `revision` provides optimistic concurrency.
create table public.progress (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  constraint progress_data_is_object check (jsonb_typeof(data) = 'object'),
  constraint progress_data_size check (octet_length(data::text) <= 262144)
);

alter table public.progress enable row level security;

-- Hosted projects may grant everything on new tables by default, so revoke first.
revoke all on table public.progress from anon, authenticated;
grant select on table public.progress to authenticated;
grant insert (user_id, data) on table public.progress to authenticated;
grant update (data, revision, updated_at) on table public.progress to authenticated;

create policy progress_select_own on public.progress
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy progress_insert_own on public.progress
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy progress_update_own on public.progress
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Compare-and-swap write. p_expected_revision = 0 means "no row yet".
-- saved = false returns the row that won, or (false, 0, null) if there is none.
create function public.save_progress(p_data jsonb, p_expected_revision bigint)
returns table (saved boolean, revision bigint, data jsonb)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_expected_revision = 0 then
    insert into public.progress as p (user_id, data)
    values (auth.uid(), p_data)
    on conflict (user_id) do nothing
    returning true, p.revision, p.data into saved, revision, data;
  else
    update public.progress as p
    set data = p_data, revision = p.revision + 1, updated_at = now()
    where p.user_id = auth.uid() and p.revision = p_expected_revision
    returning true, p.revision, p.data into saved, revision, data;
  end if;

  if not found then
    select false, p.revision, p.data into saved, revision, data
    from public.progress as p
    where p.user_id = auth.uid();

    if not found then
      saved := false;
      revision := 0;
      data := null;
    end if;
  end if;

  return next;
end;
$$;

-- Definer rights because clients cannot touch auth.users; limited to the caller's own row.
create function public.delete_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.save_progress(jsonb, bigint) from public, anon;
revoke all on function public.delete_account() from public, anon;
grant execute on function public.save_progress(jsonb, bigint) to authenticated;
grant execute on function public.delete_account() to authenticated;
