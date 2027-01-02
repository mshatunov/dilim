begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, n || '@example.test' from generate_series(1, 13) n;

create function pg_temp.as_user(n int) returns void language sql as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', '00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'), 'role', 'authenticated')::text, true);
$$;
create temp table kept (code text);
grant all on kept to authenticated;

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok('select public.family_board()', '42501', null, 'anon has no board');
select throws_ok($$select public.family_create('X')$$, '42501', null, 'anon cannot create');
select throws_ok($$select public.family_join('X', 'X')$$, '42501', null, 'anon cannot join');
select throws_ok('select public.family_leave()', '42501', null, 'anon cannot leave');
select throws_ok('select * from public.families', '42501', null, 'anon cannot read families');

reset role;
set local role authenticated;
select pg_temp.as_user(1);
select throws_ok('select * from public.families', '42501', null, 'codes are not readable');
select throws_ok('select * from public.family_members', '42501', null, 'members are not readable');
select is(public.family_board(), null, 'no family yet');
select throws_ok($$select public.family_create('  ')$$, '23514', null, 'a name is required');
select throws_ok($$select public.family_create(repeat('a', 25))$$, '23514', null, 'a long name is refused');
insert into kept select public.family_create('  Max ') ->> 'code';
select matches((select code from kept), '^[0-9A-F]{10}$', 'the code is 10 characters');
select is(public.family_board() #>> '{members,0,name}', 'Max', 'the name is trimmed');

select pg_temp.as_user(2);
select is(public.family_board(), null, 'an outsider sees nothing');
select throws_ok($$select public.family_join('NOPE', 'Lev')$$, 'P0002', null, 'a wrong code is refused');
select public.save_progress(jsonb_build_object(
  'secret', 'x',
  'streak', jsonb_build_object('current', 3, 'lastActiveDate', '2027-01-02', 'freezeEquipped', true, 'freezesAvailable', 1),
  'xpByDay', jsonb_build_object(to_char(now(), 'YYYY-MM-DD'), 15, '2020-01-01', 99, 'junk', 1,
    to_char(now() - interval '1 day', 'YYYY-MM-DD'), 'text')
), 0);
select is(jsonb_array_length(public.family_join(lower((select code from kept)), 'Lev') -> 'members'), 2, 'joined, any letter case');

select pg_temp.as_user(1);
select is(
  public.family_board() #> '{members,1}',
  jsonb_build_object('me', false, 'name', 'Lev', 'streak', 3, 'lastActive', '2027-01-02', 'freeze', true,
    'days', jsonb_build_object(to_char(now(), 'YYYY-MM-DD'), 15)),
  'only the streak and this week''s XP are shared');
select is(public.family_board() #> '{members,0,streak}', 'null'::jsonb, 'a member without progress is listed');

select pg_temp.as_user(3);
select public.save_progress('{"streak":"bad","xpByDay":[1]}', 0);
select lives_ok($$select public.family_join((select code from kept), 'Junk')$$, 'broken progress does not break the board');
select public.family_leave();
select is(public.family_board(), null, 'left');

reset role;
insert into public.family_members (user_id, family_id, name)
select ('00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, f.id, 'n' || n
from generate_series(4, 11) n, public.families f where f.code = (select code from kept);
set local role authenticated;
select pg_temp.as_user(12);
select throws_ok($$select public.family_join((select code from kept), 'Late')$$, '54000', null, 'ten people at most');
select pg_temp.as_user(2);
select lives_ok($$select public.family_join((select code from kept), 'Leo')$$, 'a member can rename in a full family');

select public.family_create('Solo');
select isnt(public.family_board() ->> 'code', (select code from kept), 'creating a family moves the caller');
select is(jsonb_array_length(public.family_board() -> 'members'), 1, 'alone in the new one');
reset role;
select is((select count(*) from public.families), 2::bigint, 'two families');
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select is((select count(*) from public.families), 1::bigint, 'deleting the account removes the empty family');
select is((select count(*) from public.family_members), 9::bigint, 'and keeps the others');

select * from finish();
rollback;
