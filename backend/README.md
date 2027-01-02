# Dilim backend

Supabase (Postgres + Auth) that keeps one progress blob per signed-in user. There is no server code of our own.

## How sync works

1. The app is local-first: progress lives in the browser and everything works without an account.
2. After Google sign-in the client reads its row in `public.progress` (`data`, `revision`).
3. It merges local, remote and the last synced copy (three-way) on the device.
4. It writes with `save_progress(data, expected_revision)`; `0` means "no row yet".
5. If someone else wrote first, the call returns `saved = false` with the current row; the client merges again and retries.
6. Row level security limits every user to their own row; anonymous requests get nothing.
7. `data` must be a JSON object of at most 256 KiB.
8. `delete_account()` removes the caller's auth user; the progress row goes with it.
9. Offline or on errors the app stays local and tries again later.

## Feedback and usage counters

Both are anonymous and work without an account. Clients can only call two functions; nobody can read the tables through the API. Read them in the dashboard (**Table Editor** or **SQL Editor**).

- `send_feedback(kind, message, context)` adds a row to `public.feedback`: `idea` from the feedback form (the context holds the page and the headings and words in view on it), `mistake` from "Found a mistake" on a question (the context holds the question, the right answer and the learner's answer). At most 500 rows a day.
- `track_event(event)` adds 1 to today's row in `public.usage_daily`. `active_day` counts devices that opened the app that day; `app_open_d1` and `app_open_d7` are opens on the first and seventh day.

```sql
select created_at, kind, message, context from public.feedback order by id desc limit 50;
select day, event, count from public.usage_daily order by day desc, count desc;
```

### Reports in Telegram

A trigger on `public.feedback` sends each new row to the owner's Telegram (`pg_net`, at most 20 an hour; the rest stay in the table). It is off until two secrets exist in the dashboard under **Integrations → Vault → Secrets**:

- `telegram_bot_token`: from @BotFather (`/newbot`). Never put it in the repository.
- `telegram_chat_id`: your numeric Telegram id. Open the bot and press **Start** first, or it may not write to you.

To see why a message did not arrive (answers are kept for 6 hours): `select status_code, content, error_msg from net._http_response order by id desc limit 5;`

## Family board

People who joined with one code see each other's name, streak and XP by day for the last week; nothing else of their progress. Clients call `family_create(name)`, `family_join(code, name)`, `family_board()` and `family_leave()`; the tables are not readable through the API. One family per user, ten people per family. The last one to leave, or to delete the account, removes the family.

An invitation is a link to the site with `?family=<code>`; the code is kept on the device until the learner has signed in.

## Run locally

Needs Docker and Node.js 22+. In this folder:

```bash
npm ci
npx supabase@3.8.0 start
npx supabase@3.8.0 test db                     # pgTAP: supabase/tests
set -a; eval "$(npx supabase@3.8.0 status -o env)"; set +a
npm test                                       # HTTP API tests, local stack only
npx supabase@3.8.0 stop
```

To try Google sign-in against the local stack, put `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` in `supabase/.env` (git-ignored), add `http://127.0.0.1:54321/auth/v1/callback` to the Google client's redirect URIs, set `VITE_SUPABASE_URL=http://127.0.0.1:54321` and `VITE_SUPABASE_KEY=<publishable key>` in `web/.env.local`, and restart the stack.

A schema change is a new file in `supabase/migrations/`; never edit one that has been applied to the hosted project.

## One-time setup

`supabase/config.toml` configures only the local stack. The hosted project is configured by hand, as follows.

### 1. GitHub Pages source

Do this before the first merge of this layout into `main`: **Settings → Pages → Build and deployment → Source: GitHub Actions**. Publishing from the branch would serve the repository root, which no longer holds the site.

### 2. Supabase project

At https://supabase.com/dashboard create a project in an **EU region** (the app tells users their data is stored in the EU). Keep the database password. Note the **project ref** (the `<ref>` in `https://<ref>.supabase.co`) and the **publishable key** (**Connect** dialog, or **Settings → API Keys**). In the SQL editor, `show server_version;` must report version 17, as in `config.toml`.

### 3. Google OAuth client

In https://console.cloud.google.com create or pick a project, then open **Google Auth Platform**:

1. **Branding → Get started**: app name, support e-mail, audience **External**, contact e-mail.
2. **Data access → Add or remove scopes**: only `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`.
3. **Audience → Publish app**. While the status is "Testing", only listed test users can be relied on to sign in.
4. **Clients → Create client → Web application**:
   - Authorized JavaScript origins: `https://mshatunov.github.io`
   - Authorized redirect URIs: `https://<ref>.supabase.co/auth/v1/callback`
5. Copy the client ID and the secret; the secret is shown only once.

Until Google verifies the brand, the consent screen shows the domain instead of the app name. Brand verification needs a home page and a privacy policy on a verified domain.

### 4. Supabase Auth

- **Authentication → Sign In / Providers → Google**: enable, paste the client ID and secret.
- On the same page turn the **Email** provider off: the app does not use it, and it is on by default.
- **Authentication → URL Configuration**: Site URL `https://mshatunov.github.io/dilim/`; add the same address, with the trailing slash, and `dilim://auth` (the iOS app) to Redirect URLs.

### 5. GitHub variables and secrets

Create an access token at https://supabase.com/dashboard/account/tokens. Then **Settings → Secrets and variables → Actions**:

| Tab | Name | Value |
|---|---|---|
| Variables | `SUPABASE_PROJECT_ID` | project ref |
| Variables | `SUPABASE_URL` | `https://<ref>.supabase.co` |
| Variables | `SUPABASE_KEY` | publishable key (never the secret one: this value ships to browsers) |
| Secrets | `SUPABASE_ACCESS_TOKEN` | the access token |
| Secrets | `SUPABASE_DB_PASSWORD` | the database password |

### 6. Deploy

In **Actions**, run on `main`, in this order: **backend** (applies the migrations), then **web** (rebuilds the site with sign-in).

### 7. Check

Open the site, go to **Profile → Account**, sign in, and see the sync status. Sign in on a second device and confirm the progress appears. **Delete account and synced data** must remove the user under **Authentication → Users**.

A project on the Free plan is paused after a week of low activity; sync then fails quietly until it is resumed in the dashboard.
