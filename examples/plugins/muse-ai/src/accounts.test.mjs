import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { accountPath, listAccounts, sessionStatus, windowsChromeCandidates } from './accounts.mjs'

test('finds system Chrome even when Orca removes ProgramFiles from worker environment', () => {
  const candidates = windowsChromeCandidates({})
  assert.ok(
    candidates.some((path) =>
      path.endsWith('Program Files\\Google\\Chrome\\Application\\chrome.exe')
    )
  )
  assert.ok(
    candidates.some((path) =>
      path.endsWith('AppData\\Local\\Google\\Chrome\\Application\\chrome.exe')
    )
  )
})

test('isolated account directories persist and do not accept arbitrary paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-muse-plugin-test-'))
  const first = accountPath(1, root)
  const second = accountPath(2, root)
  assert.notEqual(first, second)
  await mkdir(first)
  await mkdir(second)
  assert.deepEqual(
    (await listAccounts(root)).map((item) => item.id),
    [1, 2]
  )
  assert.deepEqual(
    (await listAccounts(root)).map((item) => item.profilePath),
    [first, second]
  )
  for (const invalid of ['../Default', '1', 0, 101, 1.5, null]) {
    assert.throws(() => accountPath(invalid, root))
  }
})

test('reads saved and expired session metadata without any cookie value column', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-muse-cookie-test-'))
  assert.deepEqual(sessionStatus(root), { state: 'missing', expiresAt: null })
  await mkdir(join(root, 'Default', 'Network'), { recursive: true })
  const db = new DatabaseSync(join(root, 'Default', 'Network', 'Cookies'))
  try {
    db.exec(
      'CREATE TABLE cookies (host_key TEXT, name TEXT, expires_utc INTEGER, has_expires INTEGER)'
    )
    db.exec("INSERT INTO cookies VALUES ('muse.ai', 'hatch_sess', 15746918400000000, 1)")
    assert.deepEqual(sessionStatus(root), { state: 'saved', expiresAt: 4102444800000 })
    db.exec('UPDATE cookies SET expires_utc=11644473600000000')
    assert.deepEqual(sessionStatus(root), { state: 'expired', expiresAt: 0 })
    db.exec("UPDATE cookies SET host_key='not-muse.ai'")
    assert.deepEqual(sessionStatus(root), { state: 'missing', expiresAt: null })
  } finally {
    db.close()
  }
})
