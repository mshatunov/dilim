// Runs against a local stack through the HTTP API; see ../README.md.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'

const { API_URL, PUBLISHABLE_KEY, SECRET_KEY } = process.env
assert.ok(API_URL && PUBLISHABLE_KEY && SECRET_KEY, 'set API_URL, PUBLISHABLE_KEY, SECRET_KEY')
// The tests create and delete users, so they must never reach a hosted project.
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(API_URL).hostname), 'API_URL must be local')

const client = (key) => createClient(API_URL, key, { auth: { persistSession: false, autoRefreshToken: false } })
const admin = client(SECRET_KEY)
const users = []

async function newUser() {
  const email = `${randomUUID()}@example.test`
  const password = randomUUID()
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  assert.ifError(created.error)
  const api = client(PUBLISHABLE_KEY)
  const signedIn = await api.auth.signInWithPassword({ email, password })
  assert.ifError(signedIn.error)
  const user = { id: created.data.user.id, api }
  users.push(user)
  return user
}

const save = (api, data, revision) =>
  api.rpc('save_progress', { p_data: data, p_expected_revision: revision }).single()
const pull = (api) => api.from('progress').select('data, revision').maybeSingle()

async function expectRow(request, expected) {
  const { data, error } = await request
  assert.ifError(error)
  assert.deepEqual(data, expected)
}

let a
let b
before(async () => {
  a = await newUser()
  b = await newUser()
})
after(async () => {
  for (const user of users) await admin.auth.admin.deleteUser(user.id)
})

test('anonymous requests are refused', async () => {
  const anon = client(PUBLISHABLE_KEY)
  assert.equal((await pull(anon)).error?.code, '42501')
  assert.equal((await save(anon, {}, 0)).error?.code, '42501')
  assert.equal((await anon.rpc('delete_account')).error?.code, '42501')
})

test('save, read back, conflict', async () => {
  await expectRow(pull(a.api), null)
  await expectRow(save(a.api, { n: 1 }, 0), { saved: true, revision: 1, data: { n: 1 } })
  await expectRow(save(a.api, { n: 9 }, 0), { saved: false, revision: 1, data: { n: 1 } })
  await expectRow(save(a.api, { n: 2 }, 1), { saved: true, revision: 2, data: { n: 2 } })
  await expectRow(save(a.api, { n: 9 }, 1), { saved: false, revision: 2, data: { n: 2 } })
  await expectRow(pull(a.api), { data: { n: 2 }, revision: 2 })
})

test('bad data is rejected', async () => {
  assert.equal((await save(a.api, [1], 2)).error?.code, '23514')
  assert.equal((await save(a.api, { x: 'a'.repeat(262144) }, 2)).error?.code, '23514')
})

test('users are isolated', async () => {
  await expectRow(pull(b.api), null)
  await expectRow(save(b.api, { hacked: true }, 2), { saved: false, revision: 0, data: null })

  const inserted = await b.api.from('progress').insert({ user_id: a.id, data: { hacked: true } })
  assert.ok(inserted.error)
  const updated = await b.api.from('progress').update({ data: { hacked: true } }).eq('user_id', a.id)
  assert.ifError(updated.error)
  await expectRow(pull(a.api), { data: { n: 2 }, revision: 2 })
})

test('delete_account removes only the caller', async () => {
  await expectRow(save(b.api, { b: 1 }, 0), { saved: true, revision: 1, data: { b: 1 } })
  assert.ifError((await a.api.rpc('delete_account')).error)

  assert.ok((await admin.auth.admin.getUserById(a.id)).error)
  // The old token stays valid until it expires, but there is nothing left to read.
  await expectRow(pull(a.api), null)
  await expectRow(save(a.api, { n: 3 }, 2), { saved: false, revision: 0, data: null })
  await expectRow(pull(b.api), { data: { b: 1 }, revision: 1 })
})
