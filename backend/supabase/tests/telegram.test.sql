begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

create function pg_temp.queued() returns bigint language sql as 'select count(*) from net.http_request_queue';
delete from vault.secrets where name in ('telegram_bot_token', 'telegram_chat_id');

select public.send_feedback('idea', 'before setup', '{}');
select is(pg_temp.queued(), 0::bigint, 'nothing is sent without the secrets');

select vault.create_secret('1:test', 'telegram_bot_token');
select vault.create_secret('42', 'telegram_chat_id');

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select lives_ok(
  $$select public.send_feedback('mistake', 'look', '{"reason":"translation","prompt":"biz","correct":"мы","answer":"вы"}')$$,
  'anon still can report');
select throws_ok('select private.notify_feedback()', '42501', null, 'anon cannot reach the private schema');
select throws_ok('select * from vault.decrypted_secrets', '42501', null, 'anon cannot read secrets');
reset role;

select is(pg_temp.queued(), 1::bigint, 'the report is queued once');
select is((select url from net.http_request_queue), 'https://api.telegram.org/bot1:test/sendMessage', 'to the bot');
select is(
  (select convert_from(body, 'utf8')::jsonb ->> 'text' from net.http_request_queue),
  E'🚩 Dilim: ошибка в вопросе\nНеверный перевод или слово\nlook\nВопрос: biz\nВерно: мы\nОтвет: вы',
  'with the question and the answer');
select is(
  (select convert_from(body, 'utf8')::jsonb ->> 'chat_id' from net.http_request_queue), '42', 'to the owner');

select is(
  private.feedback_text(row(1, now(), 'idea', 'typo', '{"page":"words","seen":"Salam · Sağ ol","lang":"ru","app":"web"}')::public.feedback),
  E'💬 Dilim: отзыв\ntypo\nСтраница: Слова\nНа экране: Salam · Sağ ol\nru · web',
  'feedback names the page');

select public.send_feedback('idea', 'x', '{}') from generate_series(1, 30);
select is(pg_temp.queued(), 19::bigint, 'a flood stops after 20 reports an hour');

select * from finish();
rollback;
