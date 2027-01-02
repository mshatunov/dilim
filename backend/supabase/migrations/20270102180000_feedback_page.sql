-- Telegram reports name the page the feedback was sent from and what was in view.
create or replace function private.feedback_text(f public.feedback)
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
    'Страница: ' || case f.context ->> 'page'
      when 'home' then 'Учеба'
      when 'map' then 'Карта'
      when 'practice' then 'Практика'
      when 'words' then 'Слова'
      when 'profile' then 'Профиль'
      when 'complete' then 'Итог урока'
      else nullif(f.context ->> 'page', '')
    end,
    'На экране: ' || nullif(f.context ->> 'seen', ''),
    'Вопрос: ' || nullif(f.context ->> 'prompt', ''),
    'Верно: ' || nullif(f.context ->> 'correct', ''),
    'Ответ: ' || nullif(f.context ->> 'answer', ''),
    nullif(concat_ws(' · ', f.context ->> 'exercise', f.context ->> 'lang', f.context ->> 'app', f.context ->> 'screen', f.context ->> 'build'), '')
  ), 4000);
$$;
