begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test');

-- anon sees and calls nothing
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

select throws_ok('select * from public.progress', '42501', null, 'anon cannot select');
select throws_ok(
  $$insert into public.progress (user_id, data) values ('11111111-1111-1111-1111-111111111111', '{}')$$,
  '42501', null, 'anon cannot insert');
select throws_ok($$update public.progress set data = '{}'$$, '42501', null, 'anon cannot update');
select throws_ok($$select * from public.save_progress('{}', 0)$$, '42501', null, 'anon cannot call save_progress');
select throws_ok('select public.delete_account()', '42501', null, 'anon cannot call delete_account');

-- user A
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select results_eq(
  $$select * from public.save_progress('{"n":1}', 3)$$,
  $$values (false, 0::bigint, null::jsonb)$$,
  'update without a row reports revision 0');
select results_eq(
  $$select * from public.save_progress('{"n":1}', 0)$$,
  $$values (true, 1::bigint, '{"n":1}'::jsonb)$$,
  'first save creates revision 1');
select results_eq(
  $$select * from public.save_progress('{"n":9}', 0)$$,
  $$values (false, 1::bigint, '{"n":1}'::jsonb)$$,
  'second first-save conflicts and returns the current row');
select results_eq(
  $$select * from public.save_progress('{"n":2}', 1)$$,
  $$values (true, 2::bigint, '{"n":2}'::jsonb)$$,
  'matching revision saves');
select results_eq(
  $$select * from public.save_progress('{"n":9}', 1)$$,
  $$values (false, 2::bigint, '{"n":2}'::jsonb)$$,
  'stale revision conflicts');

select throws_ok($$select * from public.save_progress('[1]', 2)$$, '23514', null, 'array rejected');
select throws_ok($$select * from public.save_progress('"x"', 2)$$, '23514', null, 'scalar rejected');
select throws_ok($$select * from public.save_progress(null, 2)$$, '23502', null, 'null rejected');
select throws_ok(
  $$select * from public.save_progress(jsonb_build_object('x', repeat('a', 262144)), 2)$$,
  '23514', null, 'oversize rejected');
select throws_ok('delete from public.progress', '42501', null, 'rows cannot be deleted directly');

-- user B cannot reach A's row
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

select is_empty('select * from public.progress', 'B cannot read A');
select throws_ok(
  $$insert into public.progress (user_id, data) values ('11111111-1111-1111-1111-111111111111', '{}')$$,
  '42501', null, 'B cannot insert as A');
select is_empty(
  $$update public.progress set data = '{"hacked":true}' where user_id = '11111111-1111-1111-1111-111111111111' returning 1$$,
  'B cannot update A directly');
select results_eq(
  $$select * from public.save_progress('{"hacked":true}', 2)$$,
  $$values (false, 0::bigint, null::jsonb)$$,
  'save_progress never touches or reveals another row');
select results_eq(
  $$select * from public.save_progress('{"b":1}', 0)$$,
  $$values (true, 1::bigint, '{"b":1}'::jsonb)$$,
  'B gets an own row');
select throws_ok(
  $$update public.progress set user_id = '11111111-1111-1111-1111-111111111111'$$,
  '42501', null, 'the owner column cannot be changed');

reset role;
select results_eq(
  $$select data, revision from public.progress where user_id = '11111111-1111-1111-1111-111111111111'$$,
  $$values ('{"n":2}'::jsonb, 2::bigint)$$,
  'A is unchanged');

-- delete_account needs a user id
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok('select public.delete_account()', '42501', 'not authenticated', 'no uid raises');

-- and removes only the caller
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok('select public.delete_account()', 'A deletes the account');
select results_eq(
  $$select * from public.save_progress('{"n":3}', 2)$$,
  $$values (false, 0::bigint, null::jsonb)$$,
  'a deleted row reports revision 0');

reset role;
select is_empty($$select 1 from auth.users where id = '11111111-1111-1111-1111-111111111111'$$, 'A user removed');
select is_empty($$select 1 from public.progress where user_id = '11111111-1111-1111-1111-111111111111'$$, 'A progress cascaded');
select isnt_empty($$select 1 from auth.users where id = '22222222-2222-2222-2222-222222222222'$$, 'B user kept');
select isnt_empty($$select 1 from public.progress where user_id = '22222222-2222-2222-2222-222222222222'$$, 'B progress kept');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.progress'::regclass),
  'RLS is enabled');
select ok(not has_table_privilege('anon', 'public.progress', 'select, insert, update, delete'), 'anon has no table privileges');
select ok(not has_table_privilege('authenticated', 'public.progress', 'delete, truncate'), 'authenticated cannot delete or truncate');
select ok(not has_function_privilege('anon', 'public.save_progress(jsonb, bigint)', 'execute'), 'anon has no execute on save_progress');
select ok(not has_function_privilege('anon', 'public.delete_account()', 'execute'), 'anon has no execute on delete_account');

select * from finish();
rollback;
