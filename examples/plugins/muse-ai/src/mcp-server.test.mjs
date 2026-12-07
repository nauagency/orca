import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { handle, callTool } from './mcp-server.mjs'
import { validateCreation, jobPath } from './jobs.mjs'

test('requires an explicit account and a stable request id before any browser action', async () => {
  await assert.rejects(callTool('muse_create', { prompt: 'test' }), /Missing argument/)
  await assert.rejects(callTool('muse_open_login', { account_id: '1' }), /Invalid account_id/)
  await assert.rejects(
    callTool('muse_open_login', { account_id: 1, url: 'https://example.com' }),
    /Unknown argument/
  )
  await assert.rejects(callTool('muse_job', { job_id: '../../secret' }), /Invalid job_id/)
  assert.throws(() => jobPath('../secret'))
  const value = validateCreation({
    account_id: 2,
    request_id: 'same-on-retry',
    prompt: 'Blue circle'
  })
  assert.equal(value.account_id, 2)
  assert.equal(value.count, 1)
  assert.throws(() => validateCreation({ account_id: 1, request_id: 'bad/key', prompt: 'x' }))
})

test('negotiates protocol and advertises six scoped tools', async () => {
  const init = await handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26' }
  })
  assert.equal(init.result.protocolVersion, '2025-03-26')
  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  assert.deepEqual(
    list.result.tools.map((tool) => tool.name),
    ['muse_accounts', 'muse_open_login', 'muse_create', 'muse_job', 'muse_download', 'muse_cancel']
  )
  const error = await handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'muse_create', arguments: {} }
  })
  assert.equal(error.result.isError, true)
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null)
})

test('stdio emits valid newline-delimited responses without diagnostic output', async () => {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('./mcp-server.mjs', import.meta.url))],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
  )
  let stdout = '',
    stderr = ''
  child.stdout.on('data', (data) => (stdout += data))
  child.stderr.on('data', (data) => (stderr += data))
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', resolve)
  })
  child.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'tools/list' })}\n`)
  assert.equal(await exited, 0, stderr)
  const lines = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(lines.length, 1)
  assert.equal(lines[0].id, 42)
  assert.equal(lines[0].result.tools.length, 6)
})
