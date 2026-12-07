import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { profileRoot } from './accounts.mjs'

export async function installBridge() {
  const destination = join(dirname(profileRoot()), 'bridge', '1.1.0')
  await mkdir(destination, { recursive: true })
  for (const name of [
    'accounts.mjs',
    'session.mjs',
    'cdp.mjs',
    'jobs.mjs',
    'job-runner.mjs',
    'download.mjs',
    'mcp-server.mjs'
  ]) {
    const content = await readFile(new URL(name, import.meta.url))
    const temporary = join(destination, `${name}.${randomUUID()}.tmp`)
    await writeFile(temporary, content, { flag: 'wx' })
    await rename(temporary, join(destination, name))
  }
  return join(destination, 'mcp-server.mjs')
}
