import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile, rename, open, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { accountPath, profileRoot } from './accounts.mjs'
import { Cdp, endpoint, pageConnection } from './cdp.mjs'

const terminal = new Set([
  'completed',
  'completed_partial',
  'completed_text_only',
  'failed',
  'cancelled',
  'timed_out'
])
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export const jobRoot = () => join(dirname(profileRoot()), 'jobs')
const hash = (value) => createHash('sha256').update(value).digest('hex')
export function jobPath(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
    throw new Error('Invalid job_id.')
  }
  return join(jobRoot(), id)
}
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
export async function saveJob(job) {
  const root = jobPath(job.job_id)
  await mkdir(root, { recursive: true })
  const temporary = join(root, `state-${randomUUID()}.tmp`)
  await writeFile(temporary, JSON.stringify(job), { flag: 'wx' })
  await rename(temporary, join(root, 'job.json'))
}
const save = saveJob
export const loadJob = (id) => json(join(jobPath(id), 'job.json'))
export function downloadedComplete(job) {
  return (
    job.media.length === job.requested_count &&
    job.media.every(
      (media) =>
        media.kind === job.kind &&
        job.downloads.some((file) => file.media_id === media.media_id && file.bytes > 0)
    )
  )
}
function visibleJob(job) {
  const { prompt: _prompt, signature: _signature, input: _input, ...result } = job
  return result
}

const snapshotScript = `(()=>{
 const messages=[...document.querySelectorAll('[data-message-id]')];
 const media=[];
 const candidates=[...document.querySelectorAll('button[aria-label^="Open generated image"],[role="button"][aria-label^="Open animated video"]')];
 candidates.forEach((node,index)=>{const m=node.closest('[data-message-id]');const label=node.getAttribute('aria-label')||'';const img=node.querySelector('img');media.push({index,kind:label.startsWith('Open generated image')?'image':'video',label,message_id:m?.getAttribute('data-message-id')||null,turn_id:m?.getAttribute('data-message-turn-id')||null,width:img?.naturalWidth||null,height:img?.naturalHeight||null})});
 return {url:location.href,composer:!!document.querySelector('textarea[aria-label="Message"]'),draft:document.querySelector('textarea[aria-label="Message"]')?.value||'',busy:!!document.querySelector('button[aria-label="Stop"]'),messages:messages.map(m=>({id:m.getAttribute('data-message-id'),text:(m.innerText||'').slice(0,16000)})),alerts:[...document.querySelectorAll('[role="alert"]')].map(e=>(e.innerText||'').slice(0,1500)),media};
})()`

async function lockAccount(id) {
  const root = join(dirname(profileRoot()), 'locks')
  await mkdir(root, { recursive: true })
  const file = join(root, `account-${id}.lock`)
  let handle
  try {
    handle = await open(file, 'wx')
  } catch (error) {
    if (error.code !== 'EEXIST') {
      throw error
    }
    const owner = await json(file).catch(() => null)
    if (!owner) {
      throw new Error('Account lock is being created. Retry the same request_id.')
    }
    try {
      process.kill(owner.pid, 0)
      throw new Error('Account is handling another request. Retry the same request_id later.')
    } catch (reason) {
      if (reason.code !== 'ESRCH') {
        throw reason
      }
    }
    await unlink(file)
    handle = await open(file, 'wx')
  }
  await handle.writeFile(JSON.stringify({ pid: process.pid }))
  return async () => {
    await handle.close()
    await unlink(file).catch(() => {})
  }
}

export function validateCreation(args) {
  const {
    account_id,
    request_id,
    prompt,
    kind = 'image',
    count = 1,
    aspect_ratio = '1:1',
    duration_seconds = 5
  } = args || {}
  accountPath(account_id)
  if (typeof request_id !== 'string' || !/^[\w.-]{1,128}$/.test(request_id)) {
    throw new Error(
      'request_id is required (1–128 letters, digits, dot, underscore or dash); reuse it on retries.'
    )
  }
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000) {
    throw new Error('prompt must be 1–12000 characters.')
  }
  if (!['image', 'video'].includes(kind) || !Number.isInteger(count) || count < 1 || count > 4) {
    throw new Error('Choose image/video and count 1–4.')
  }
  if (!['1:1', '16:9', '9:16', '4:3', '3:4'].includes(aspect_ratio)) {
    throw new Error('Unsupported aspect_ratio.')
  }
  if (!Number.isInteger(duration_seconds) || duration_seconds < 1 || duration_seconds > 60) {
    throw new Error('duration_seconds must be 1–60.')
  }
  return {
    account_id,
    request_id,
    prompt: prompt.trim(),
    kind,
    count,
    aspect_ratio,
    duration_seconds
  }
}

export async function createJob(input, runInWorker = false) {
  const args = validateCreation(input)
  const id = hash(`${args.account_id}:${args.request_id}`)
  const signature = hash(JSON.stringify(args))
  const existing = await loadJob(id).catch((error) => {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  if (existing && !(runInWorker && existing.status === 'queued')) {
    if (existing.signature !== signature) {
      throw new Error(
        'This request_id already belongs to different parameters. Do not change a request when retrying.'
      )
    }
    return visibleJob(existing)
  }
  if (!runInWorker) {
    await mkdir(jobRoot(), { recursive: true })
    try {
      await mkdir(jobPath(id))
    } catch (error) {
      if (error.code === 'EEXIST') {
        throw new Error('The request is being reserved. Retry the SAME request_id.')
      }
      throw error
    }
    const queued = {
      job_id: id,
      account_id: args.account_id,
      request_id: args.request_id,
      signature,
      input: args,
      kind: args.kind,
      requested_count: args.count,
      status: 'queued',
      created_at: Date.now(),
      submitted: false,
      media: [],
      downloads: []
    }
    await save(queued)
    try {
      await new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [fileURLToPath(new URL('./job-runner.mjs', import.meta.url)), id],
          { detached: true, windowsHide: true, stdio: 'ignore', shell: false }
        )
        child.once('error', reject)
        child.once('spawn', () => {
          child.unref()
          resolve()
        })
      })
    } catch (error) {
      queued.status = 'failed'
      queued.error = String(error.message || error)
      await save(queued)
    }
    return visibleJob(queued)
  }
  const release = await lockAccount(args.account_id)
  let browser, page, job
  try {
    const repeated = await loadJob(id).catch((error) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    })
    if (repeated && repeated.status !== 'queued') {
      if (repeated.signature !== signature) {
        throw new Error('request_id parameter mismatch.')
      }
      return visibleJob(repeated)
    }
    const activeFile = join(dirname(profileRoot()), `active-${args.account_id}.json`)
    const active = await json(activeFile).catch((error) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    })
    if (active) {
      const previous = await loadJob(active.job_id)
      if (!terminal.has(previous.status)) {
        throw new Error(
          `Account has an unfinished job ${previous.job_id}. Poll or cancel it before sending another prompt.`
        )
      }
    }
    const ep = await endpoint(args.account_id, true)
    browser = await Cdp.connect(ep.ws)
    const { targetId } = await browser.send('Target.createTarget', {
      url: 'https://muse.ai/thread/new',
      background: true
    })
    const request =
      args.kind === 'image'
        ? `Create exactly ${args.count} NEW image(s), each a separate image file, aspect ratio ${args.aspect_ratio}. Do not reuse earlier images.\n\n${args.prompt}`
        : `Create exactly ${args.count} NEW generated video(s), each a separate playable video, aspect ratio ${args.aspect_ratio}, requested duration ${args.duration_seconds} seconds. If video generation is unavailable, report that clearly; do not substitute a still image or slideshow.\n\n${args.prompt}`
    job = {
      job_id: id,
      account_id: args.account_id,
      request_id: args.request_id,
      signature,
      prompt: request,
      kind: args.kind,
      requested_count: args.count,
      requested_aspect_ratio: args.aspect_ratio,
      requested_duration_seconds: args.kind === 'video' ? args.duration_seconds : null,
      status: 'preparing',
      created_at: Date.now(),
      target_id: targetId,
      submitted: false,
      media: [],
      downloads: []
    }
    await save(job)
    await writeFile(activeFile, JSON.stringify({ job_id: id }))
    let state
    for (let attempt = 0; attempt < 720; attempt++) {
      try {
        page ||= await pageConnection(ep, targetId)
        if (attempt === 0) {
          await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
        }
        state = await page.evaluate(snapshotScript)
        if (state.composer) {
          break
        }
      } catch {}
      await sleep(250)
    }
    if (!state?.composer) {
      throw new Error(
        'Muse.ai composer is not ready. It may be warming up or need sign-in. No prompt was sent.'
      )
    }
    if (state.draft || state.busy) {
      throw new Error('The owned tab has a draft or is busy. No prompt was sent.')
    }
    const filled = await page.evaluate(
      `(()=>{const e=document.querySelector('textarea[aria-label="Message"]');if(!e||e.value)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(request)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`
    )
    if (!filled) {
      throw new Error('Composer changed. No prompt was sent.')
    }
    let ready = false
    for (let attempt = 0; attempt < 30; attempt++) {
      ready = await page.evaluate(
        `!!document.querySelector('button[aria-label="Send"]:not(:disabled)')`
      )
      if (ready) {
        break
      }
      await sleep(200)
    }
    if (!ready) {
      throw new Error('Send is unavailable; Muse.ai may still be warming up. No prompt was sent.')
    }
    if ((await loadJob(id)).status === 'cancelled') {
      return visibleJob(await loadJob(id))
    }
    // Persist the uncertainty boundary before the only click that can incur generation usage.
    job.status = 'delivery_uncertain'
    job.submission_attempted = true
    await save(job)
    const clicked = await page.evaluate(
      `(()=>{const e=document.querySelector('textarea[aria-label="Message"]'),b=document.querySelector('button[aria-label="Send"]:not(:disabled)');if(!e||e.value!==${JSON.stringify(request)}||!b)return false;b.click();return true})()`
    )
    if (!clicked) {
      job.status = 'failed'
      job.error = 'Composer changed before send; no click occurred.'
      await save(job)
      return visibleJob(job)
    }
    job.submitted = true
    job.status = 'sent'
    await save(job)
    for (let attempt = 0; attempt < 20; attempt++) {
      const state = await page.evaluate(snapshotScript).catch(() => null)
      if (state && /^https:\/\/muse\.ai\/thread\/(?!new(?:$|[?#]))[\w-]+/.test(state.url)) {
        job.chat_url = state.url
        job.delivery_confirmed = state.messages.some((message) => message.text.includes(request))
        await save(job)
        break
      }
      await sleep(250)
    }
    return visibleJob(job)
  } catch (error) {
    if (!job) {
      throw error
    }
    const latest = await loadJob(id).catch(() => null)
    if (latest?.status === 'cancelled') {
      return visibleJob(latest)
    }
    if (!job.submission_attempted) {
      job.status = 'failed'
    }
    job.error = String(error.message || error)
    await save(job)
    return visibleJob(job)
  } finally {
    page?.close()
    browser?.close()
    await release()
  }
}

export async function getJob(id) {
  const job = await loadJob(id)
  if (terminal.has(job.status)) {
    return visibleJob(job)
  }
  if (downloadedComplete(job)) {
    job.status = 'completed'
    job.result_matches_request = true
    await save(job)
    return visibleJob(job)
  }
  if (!job.target_id || !job.submission_attempted) {
    return visibleJob(job)
  }
  let page
  try {
    const ep = await endpoint(job.account_id)
    try {
      page = await pageConnection(ep, job.target_id)
    } catch (error) {
      if (!/^https:\/\/muse\.ai\/thread\/(?!new(?:$|[?#]))[\w-]+$/.test(job.chat_url || '')) {
        throw error
      }
      const browser = await Cdp.connect(ep.ws)
      try {
        const target = await browser.send('Target.createTarget', {
          url: job.chat_url,
          background: true
        })
        job.target_id = target.targetId
        await save(job)
      } finally {
        browser.close()
      }
      return {
        ...visibleJob(job),
        hint: 'Reopened the existing task thread without sending anything. Poll the same job_id again after it loads.'
      }
    }
    const state = await page.evaluate(snapshotScript)
    job.chat_url = state.url
    job.delivery_confirmed = state.messages.some((message) => message.text.includes(job.prompt))
    if (job.delivery_confirmed) {
      job.submitted = true
      if (job.status === 'delivery_uncertain') {
        job.status = 'sent'
      }
    }
    job.response = state.messages
      .filter((message) => !message.text.includes(job.prompt))
      .map((message) => message.text)
      .join('\n')
      .slice(-20000)
    job.media = state.media.map((item) => ({
      ...item,
      media_id: hash(`${id}:${item.message_id}:${item.turn_id}:${item.kind}:${item.index}`)
    }))
    job.alerts = state.alerts
    if (state.busy) {
      job.status = 'generating'
    } else if (job.media.length || job.response) {
      const marker = hash(JSON.stringify([job.response, job.media]))
      job.result_matches_request =
        job.media.length === job.requested_count &&
        job.media.every((item) => item.kind === job.kind)
      if (job.last_result_hash === marker && Date.now() - (job.last_result_at || 0) > 1000) {
        job.status = job.media.length
          ? job.result_matches_request
            ? 'completed'
            : 'completed_partial'
          : 'completed_text_only'
      } else {
        job.last_result_hash = marker
        job.last_result_at = Date.now()
        job.status = 'settling'
      }
    } else if (Date.now() - job.created_at > 20 * 60 * 1000) {
      job.status = 'timed_out'
      job.error = 'No result was confirmed within 20 minutes. Never automatically resend.'
    }
    await save(job)
    return visibleJob(job)
  } catch (error) {
    return {
      ...visibleJob(job),
      observation_error: String(error.message || error),
      hint: 'Do not resubmit. Restore this account’s Chrome and poll the same job_id.'
    }
  } finally {
    page?.close()
  }
}

export async function cancelJob(id) {
  const job = await loadJob(id)
  if (terminal.has(job.status)) {
    return visibleJob(job)
  }
  job.status = 'cancelled'
  job.warning =
    'The owned tab is being closed. Server-side generation may continue; usage already incurred is not refunded.'
  await save(job)
  if (!job.target_id) {
    return visibleJob(job)
  }
  const ep = await endpoint(job.account_id)
  const browser = await Cdp.connect(ep.ws)
  try {
    await browser.send('Target.closeTarget', { targetId: job.target_id })
    job.warning =
      'The owned tab was closed. Server-side generation may continue; usage already incurred is not refunded.'
    await save(job)
    return visibleJob(job)
  } finally {
    browser.close()
  }
}
