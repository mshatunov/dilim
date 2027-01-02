begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

select throws_ok('select * from public.feedback', '42501', null, 'anon cannot read feedback');
select throws_ok($$insert into public.feedback (kind, message) values ('idea', 'x')$$, '42501', null, 'anon cannot insert directly');
select throws_ok('select * from public.usage_daily', '42501', null, 'anon cannot read counters');
select throws_ok($$update public.usage_daily set count = 0$$, '42501', null, 'anon cannot change counters');

select lives_ok($$select public.send_feedback('idea', '  more words  ', '{"build":"1"}')$$, 'anon sends an idea');
select lives_ok($$select public.send_feedback('mistake', '', '{"reason":"audio"}')$$, 'a mistake report needs no text');
select throws_ok($$select public.send_feedback('idea', '   ', '{}')$$, '23514', null, 'an idea needs text');
select throws_ok($$select public.send_feedback('spam', 'x', '{}')$$, '23514', null, 'unknown kind is refused');
select throws_ok($$select public.send_feedback('idea', repeat('a', 2001), '{}')$$, '23514', null, 'long text is refused');
select throws_ok($$select public.send_feedback('idea', 'x', '[1]')$$, '23514', null, 'context must be an object');
select throws_ok($$select public.send_feedback('idea', 'x', jsonb_build_object('a', repeat('a', 5000)))$$, '23514', null, 'large context is refused');

select lives_ok($$select public.track_event('app_open')$$, 'first event of the day');
select lives_ok($$select public.track_event('app_open')$$, 'second event of the day');
select throws_ok($$select public.track_event('Bad name!')$$, '23514', null, 'free text is not an event');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.track_event('app_open')$$, 'a signed-in user is counted the same way');
select throws_ok('select * from public.feedback', '42501', null, 'a signed-in user cannot read feedback');

reset role;
select results_eq('select count from public.usage_daily where event = ''app_open''', array[3::bigint], 'events are summed');
select results_eq('select message from public.feedback where kind = ''idea''', array['more words'], 'text is trimmed');

insert into public.feedback (kind, message) select 'idea', 'x' from generate_series(1, 500);
insert into public.usage_daily (event) select 'e' || n from generate_series(1, 500) n;
set local role anon;
select throws_ok($$select public.send_feedback('idea', 'x', '{}')$$, '54000', null, 'the daily feedback cap holds');
select public.track_event('one_more_name');
reset role;
select is_empty($$select 1 from public.usage_daily where event = 'one_more_name'$$, 'new event names stop at the cap');

select * from finish();
rollback;
