-- Sends each feedback row to the owner's Telegram. Off until both secrets exist in Vault:
-- telegram_bot_token and telegram_chat_id (see ../../README.md).
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

-- Not exposed through the API.
create schema if not exists private;
revoke all on schema private from public;

create function private.feedback_text(f public.feedback)
returns text
language sql
stable
set search_path = ''
as $$
  select left(concat_ws(E'\n',
    case f.kind when 'mistake' then '🚩 Dilim: ошибка в вопросе' else '💬 Dilim: отзыв' end,
    case f.context ->> 'reason'
      when 'answer_ok' then 'Мой ответ тоже верный'
      when 'translation' then 'Неверный перевод или слово'
      when 'audio' then 'Проблема со звуком'
      when 'other' then 'Другое'
    end,
    nullif(f.message, ''),
    'Вопрос: ' || nullif(f.context ->> 'prompt', ''),
    'Верно: ' || nullif(f.context ->> 'correct', ''),
    'Ответ: ' || nullif(f.context ->> 'answer', ''),
    nullif(concat_ws(' · ', f.context ->> 'exercise', f.context ->> 'lang', f.context ->> 'app', f.context ->> 'build'), '')
  ), 4000);
$$;

create function private.notify_feedback()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
  v_chat text;
begin
  -- A flood stays in the table and does not reach the phone.
  if (select count(*) from public.feedback where created_at > now() - interval '1 hour') > 20 then
    return null;
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'telegram_bot_token';
  select decrypted_secret into v_chat from vault.decrypted_secrets where name = 'telegram_chat_id';
  if v_token is null or v_chat is null then
    return null;
  end if;
  perform net.http_post(
    url := 'https://api.telegram.org/bot' || btrim(v_token) || '/sendMessage',
    body := jsonb_build_object(
      'chat_id', btrim(v_chat),
      'text', private.feedback_text(new),
      'link_preview_options', jsonb_build_object('is_disabled', true)
    )
  );
  return null;
exception when others then
  -- The report is saved even when the notification cannot be queued.
  raise warning 'feedback notification failed: %', sqlstate;
  return null;
end;
$$;

revoke all on function private.feedback_text(public.feedback) from public;
revoke all on function private.notify_feedback() from public;

create trigger feedback_notify after insert on public.feedback
  for each row execute function private.notify_feedback();
