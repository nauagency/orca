import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cookieMetadata } from './session.mjs'

test('live cookie metadata excludes secrets, unrelated domains and expired sessions', () => {
  const now = 2000000
  const cookie = {
    name: 'hatch_sess',
    domain: '.muse.ai',
    value: 'never-return-this',
    expires: 3000,
    session: false
  }
  assert.deepEqual(cookieMetadata([cookie], now), {
    state: 'saved',
    expiresAt: 3000000,
    source: 'chrome'
  })
  assert.deepEqual(cookieMetadata([{ ...cookie, expires: 1000 }], now), {
    state: 'expired',
    expiresAt: 1000000,
    source: 'chrome'
  })
  assert.equal(cookieMetadata([{ ...cookie, domain: 'other.muse.ai' }], now).state, 'missing')
  assert.equal(cookieMetadata([{ ...cookie, session: true }], now).expiresAt, null)
  assert.ok(!JSON.stringify(cookieMetadata([cookie], now)).includes(cookie.value))
})
