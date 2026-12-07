import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { accountPath, openAccount } from './accounts.mjs'

export class Cdp {
  constructor(socket) {
    this.socket = socket
    this.next = 0
    this.pending = new Map()
    this.listeners = new Set()
    socket.addEventListener('message', (event) => {
      const data = JSON.parse(String(event.data))
      if (data.id) {
        const pending = this.pending.get(data.id)
        if (!pending) {
          return
        }
        this.pending.delete(data.id)
        clearTimeout(pending.timer)
        if (data.error) {
          pending.reject(new Error(data.error.message))
        } else {
          pending.resolve(data.result)
        }
      } else {
        for (const listener of this.listeners) {
          listener(data)
        }
      }
    })
    socket.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(new Error('Chrome connection closed.'))
      }
      this.pending.clear()
    })
  }
  static async connect(url) {
    const parsed = new URL(url)
    if (parsed.protocol !== 'ws:' || parsed.hostname !== '127.0.0.1') {
      throw new Error('Only this account’s loopback Chrome endpoint is allowed.')
    }
    const socket = new WebSocket(url)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.close()
        reject(new Error('Chrome connection timed out.'))
      }, 10000)
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true }
      )
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer)
          reject(new Error('Cannot connect to Chrome.'))
        },
        { once: true }
      )
    })
    return new Cdp(socket)
  }
  send(method, params = {}, timeout = 15000) {
    const id = ++this.next
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Chrome command timed out: ${method}`))
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || 'Page script failed.')
    }
    return result.result.value
  }
  close() {
    this.socket.close()
  }
}

export async function endpoint(id, launch = false) {
  accountPath(id)
  if (launch) {
    await openAccount(id, { background: true })
  }
  for (let attempt = 0; attempt < (launch ? 30 : 1); attempt++) {
    try {
      const lines = (await readFile(join(accountPath(id), 'DevToolsActivePort'), 'utf8'))
        .trim()
        .split(/\r?\n/)
      const port = Number(lines[0])
      if (
        !Number.isInteger(port) ||
        port < 1024 ||
        port > 65535 ||
        !/^\/devtools\/browser\/[\w-]+$/.test(lines[1])
      ) {
        throw new Error('Invalid Chrome endpoint file.')
      }
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(2000),
        redirect: 'error'
      })
      const version = await response.json()
      const expected = `ws://127.0.0.1:${port}${lines[1]}`
      if (version.webSocketDebuggerUrl !== expected) {
        throw new Error('Chrome endpoint identity changed.')
      }
      return { http: `http://127.0.0.1:${port}`, ws: expected }
    } catch {
      if (attempt + 1 < (launch ? 30 : 1)) {
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
    }
  }
  throw new Error(
    'Không nối được Chrome riêng. Mở tài khoản từ panel Muse.ai; nếu cửa sổ cũ còn mở, đóng đúng Chrome Muse.ai rồi mở lại. Không dùng Chrome cá nhân.'
  )
}

export async function pageConnection(endpoint, targetId) {
  const response = await fetch(`${endpoint.http}/json/list`, {
    signal: AbortSignal.timeout(5000),
    redirect: 'error'
  })
  const target = (await response.json()).find(
    (item) => item.id === targetId && item.type === 'page'
  )
  if (!target || new URL(target.url).hostname !== 'muse.ai') {
    throw new Error('The owned Muse.ai task tab is missing or has left muse.ai.')
  }
  return Cdp.connect(target.webSocketDebuggerUrl)
}
