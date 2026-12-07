import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access, mkdir, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, parse } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function profileRoot() {
  if (process.platform === 'win32') {
    return join(
      process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
      'Orca',
      'MuseAI',
      'chrome-profiles'
    )
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Orca', 'MuseAI', 'chrome-profiles')
  }
  return join(
    process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'),
    'orca',
    'muse-ai',
    'chrome-profiles'
  )
}

export function accountPath(id, root = profileRoot()) {
  if (!Number.isInteger(id) || id < 1 || id > 100) {
    throw new Error('Số tài khoản phải từ 1 đến 100.')
  }
  return join(root, `account-${id}`)
}

export function sessionStatus(profilePath) {
  const file = [
    join(profilePath, 'Default', 'Network', 'Cookies'),
    join(profilePath, 'Default', 'Cookies')
  ].find(existsSync)
  if (!file) {
    return { state: 'missing', expiresAt: null }
  }
  let db
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: 100 })
    const rows = db
      .prepare(
        "SELECT CAST(expires_utc AS TEXT) AS expires_utc, has_expires FROM cookies WHERE (host_key = 'muse.ai' OR host_key LIKE '%.muse.ai') AND name = 'hatch_sess'"
      )
      .all()
    if (!rows.length) {
      return { state: 'missing', expiresAt: null }
    }
    const expiry = rows.map((row) =>
      Number(row.has_expires) === 0 ? null : Number(row.expires_utc) / 1000 - 11644473600000
    )
    const live = expiry.filter((value) => value === null || value > Date.now())
    return live.length
      ? { state: 'saved', expiresAt: live.includes(null) ? null : Math.max(...live) }
      : { state: 'expired', expiresAt: Math.max(...expiry) }
  } catch {
    return { state: 'unavailable', expiresAt: null }
  } finally {
    db?.close()
  }
}

export async function listAccounts(root = profileRoot()) {
  await mkdir(root, { recursive: true })
  const entries = await readdir(root, { withFileTypes: true })
  const ids = entries
    .filter((entry) => entry.isDirectory() && /^account-(?:[1-9]\d?|100)$/.test(entry.name))
    .map((entry) => Number(entry.name.slice(8)))
    .sort((a, b) => a - b)
  return Promise.all(
    (ids.length ? ids : [1]).map(async (id) => {
      const profilePath = accountPath(id, root)
      let session = sessionStatus(profilePath)
      // Only connect to the endpoint owned by this isolated profile; never launch
      // Chrome just to inspect a session, or fall back to a personal browser.
      if (root === profileRoot()) {
        const { liveSessionStatus } = await import('./session.mjs')
        session = await liveSessionStatus(id).catch(() => session)
      }
      return { id, name: `Muse.ai ${id}`, profilePath, session }
    })
  )
}

export function windowsChromeCandidates(env = process.env) {
  const drive = parse(homedir()).root
  return [
    env.PROGRAMFILES || join(drive, 'Program Files'),
    env['PROGRAMFILES(X86)'] || join(drive, 'Program Files (x86)'),
    env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  ].map((root) => join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
}

export async function chromeExecutable() {
  const candidates =
    process.platform === 'win32'
      ? windowsChromeCandidates()
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            join(
              homedir(),
              'Applications',
              'Google Chrome.app',
              'Contents',
              'MacOS',
              'Google Chrome'
            )
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome']
  for (const candidate of candidates) {
    if (
      await access(candidate).then(
        () => true,
        () => false
      )
    ) {
      return candidate
    }
  }
  throw new Error('Không tìm thấy Google Chrome trên máy này.')
}

export async function openAccount(id, options = {}) {
  const profilePath = accountPath(id)
  const chrome = await chromeExecutable()
  await mkdir(profilePath, { recursive: true })
  await new Promise((resolve, reject) => {
    const child = spawn(
      chrome,
      [
        `--user-data-dir=${profilePath}`,
        '--remote-debugging-port=0',
        '--remote-debugging-address=127.0.0.1',
        '--no-first-run',
        '--no-default-browser-check',
        ...(options.background ? ['--no-startup-window'] : ['--new-window', 'https://muse.ai/'])
      ],
      { shell: false, detached: true, stdio: 'ignore', windowsHide: true }
    )
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
  return listAccounts()
}
