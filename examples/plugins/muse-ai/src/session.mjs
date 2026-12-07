import { Cdp, endpoint, pageConnection } from './cdp.mjs'

// Return metadata only. CDP returns cookie values internally; never persist,
// return, or log them. Query only Muse.ai cookies in the selected profile.
export function cookieMetadata(cookies, now = Date.now()) {
  const sessions = cookies.filter(
    (cookie) =>
      cookie.name === 'hatch_sess' && (cookie.domain === 'muse.ai' || cookie.domain === '.muse.ai')
  )
  const expiry = sessions.map((cookie) =>
    cookie.session || cookie.expires <= 0 ? null : cookie.expires * 1000
  )
  const live = expiry.filter((value) => value === null || value > now)
  return {
    state: live.length ? 'saved' : sessions.length ? 'expired' : 'missing',
    expiresAt: live.length
      ? live.includes(null)
        ? null
        : Math.max(...live)
      : expiry.length
        ? Math.max(...expiry)
        : null,
    source: 'chrome'
  }
}

export async function liveSessionStatus(id) {
  const address = await endpoint(id, false)
  const response = await fetch(`${address.http}/json/list`, {
    signal: AbortSignal.timeout(2000),
    redirect: 'error'
  })
  const targets = (await response.json()).filter(
    (target) => target.type === 'page' && /^https:\/\/muse\.ai(?:\/|$)/.test(target.url)
  )
  if (!targets.length) {
    const browser = await Cdp.connect(address.ws)
    try {
      return cookieMetadata((await browser.send('Storage.getCookies', {}, 3000)).cookies)
    } finally {
      browser.close()
    }
  }
  const page = await pageConnection(address, targets[0].id)
  try {
    const metadata = cookieMetadata(
      (await page.send('Network.getCookies', { urls: ['https://muse.ai/'] }, 3000)).cookies
    )
    if (metadata.state === 'saved') {
      const signedIn = await page.evaluate(
        `!!document.querySelector('textarea[aria-label="Message"]') && !document.querySelector('input[type="password"]')`
      )
      if (signedIn) {
        metadata.state = 'authenticated'
      }
    }
    return metadata
  } finally {
    page.close()
  }
}
