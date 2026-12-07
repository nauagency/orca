import { open, rename, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Cdp, endpoint, pageConnection } from './cdp.mjs'
import { downloadedComplete, jobPath, loadJob, saveJob } from './jobs.mjs'

export async function downloadMedia(jobId, mediaId) {
  const job = await loadJob(jobId)
  const media = job.media.find((item) => item.media_id === mediaId)
  if (!media) {
    throw new Error('Unknown media_id. Poll muse_job and use a returned media_id.')
  }
  const cached = job.downloads.find((item) => item.media_id === mediaId)
  if (
    cached &&
    (await stat(cached.path).then(
      () => true,
      () => false
    ))
  ) {
    return cached
  }
  const ep = await endpoint(job.account_id)
  const browser = await Cdp.connect(ep.ws)
  const page = await pageConnection(ep, job.target_id)
  let timer
  try {
    const { frameTree } = await page.send('Page.getFrameTree')
    let download
    let settled = false
    let resolveDownload, rejectDownload
    const finished = new Promise((resolve, reject) => {
      resolveDownload = resolve
      rejectDownload = reject
    })
    finished.catch(() => {})
    timer = setTimeout(() => {
      settled = true
      rejectDownload(
        new Error(
          'Download did not finish within 50 seconds. The generation will not be resubmitted.'
        )
      )
    }, 50000)
    browser.listeners.add((event) => {
      if (
        event.method === 'Browser.downloadWillBegin' &&
        event.params.frameId === frameTree.frame.id &&
        !download
      ) {
        download = {
          guid: event.params.guid,
          extension: extname(event.params.suggestedFilename).toLowerCase()
        }
      }
      if (
        event.method === 'Browser.downloadProgress' &&
        download?.guid === event.params.guid &&
        !settled
      ) {
        if (event.params.state === 'completed') {
          settled = true
          resolveDownload(download)
        }
        if (event.params.state === 'canceled') {
          settled = true
          rejectDownload(new Error('Chrome cancelled the download.'))
        }
      }
    })
    await browser.send('Browser.setDownloadBehavior', {
      behavior: 'allowAndName',
      downloadPath: jobPath(jobId),
      eventsEnabled: true
    })
    await page.evaluate(
      `(()=>{const close=document.querySelector('[role="dialog"] button[aria-label="Close"]');close?.click()})()`
    )
    const selected = await page.evaluate(
      `(()=>{const nodes=[...document.querySelectorAll('button[aria-label^="Open generated image"],[role="button"][aria-label^="Open animated video"]')];const n=nodes[${media.index}];const m=n?.closest('[data-message-id]');if(!n||n.getAttribute('aria-label')!==${JSON.stringify(media.label)}||(m?.getAttribute('data-message-id')||null)!==${JSON.stringify(media.message_id)}||(m?.getAttribute('data-message-turn-id')||null)!==${JSON.stringify(media.turn_id)})return false;n.click();return true})()`
    )
    if (!selected) {
      throw new Error('Media identity changed. Stop instead of downloading another response.')
    }
    let clicked = false,
      menuOpened = false
    for (let attempt = 0; attempt < 30; attempt++) {
      if (download) {
        clicked = true
        break
      }
      clicked = await page.evaluate(
        `(()=>{const nodes=[...document.querySelectorAll('[role="dialog"] button[aria-label="Download"],button[aria-label="Download"],[role="menuitem"]')].filter(e=>e.getBoundingClientRect().width>0&&!e.disabled&&(e.getAttribute('aria-label')==='Download'||/^(Save|Download)$/.test(e.innerText.trim())));if(nodes.length!==1)return false;nodes[0].click();return true})()`
      )
      if (clicked) {
        break
      }
      if (attempt >= 2 && !menuOpened) {
        menuOpened = await page.evaluate(
          `(()=>{const nodes=[...document.querySelectorAll('[role="dialog"] button[aria-label="More options"]')].filter(e=>e.getBoundingClientRect().width>0);if(nodes.length!==1)return false;nodes[0].dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,buttons:1,pointerType:'mouse'}));return true})()`
        )
      }
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    if (!clicked) {
      throw new Error(
        'A unique Download button was not found in this result viewer. No alternate file was fetched.'
      )
    }
    const result = await finished
    clearTimeout(timer)
    if (!/^[\w-]{8,80}$/.test(result.guid)) {
      throw new Error('Invalid download identifier.')
    }
    if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm'].includes(result.extension)) {
      throw new Error(
        'Downloaded file type is not an expected image/video; kept as an unnamed artifact for inspection.'
      )
    }
    const temporary = join(jobPath(jobId), result.guid)
    const fileStat = await stat(temporary)
    if (!fileStat.size || fileStat.size > 1024 * 1024 * 1024) {
      throw new Error('Downloaded file is empty or larger than the 1 GiB limit.')
    }
    const handle = await open(temporary, 'r')
    const bytes = Buffer.alloc(16)
    try {
      await handle.read(bytes, 0, 16, 0)
    } finally {
      await handle.close()
    }
    const valid =
      bytes.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71])) ||
      (bytes[0] === 255 && bytes[1] === 216) ||
      bytes.subarray(0, 3).toString() === 'GIF' ||
      (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') ||
      bytes.subarray(4, 8).toString() === 'ftyp' ||
      bytes.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163]))
    if (!valid) {
      throw new Error('Downloaded bytes do not match a supported image/video signature.')
    }
    const destination = join(
      jobPath(jobId),
      `result-${media.index + 1}-${result.guid}${result.extension}`
    )
    await rename(temporary, destination)
    const artifact = {
      media_id: mediaId,
      path: destination,
      bytes: fileStat.size,
      kind: media.kind
    }
    const latest = await loadJob(jobId)
    latest.downloads = [...latest.downloads.filter((item) => item.media_id !== mediaId), artifact]
    if (downloadedComplete(latest)) {
      latest.status = 'completed'
      latest.result_matches_request = true
    }
    await saveJob(latest)
    return artifact
  } finally {
    clearTimeout(timer)
    await browser.send('Browser.setDownloadBehavior', { behavior: 'default' }).catch(() => {})
    page.close()
    browser.close()
  }
}
