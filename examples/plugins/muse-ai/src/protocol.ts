export type Account = {
  id: number
  name: string
  profilePath: string
  session: {
    state: 'authenticated' | 'missing' | 'saved' | 'expired' | 'unavailable'
    expiresAt: number | null
    source?: 'chrome'
  }
}

declare module 'orca' {
  // Declaration merging requires an interface for the Orca plugin contract.
  // eslint-disable-next-line typescript/consistent-type-definitions
  interface PluginRequests {
    'muse.list': { output: Account[] }
    'muse.open': { input: { id: number }; output: Account[] }
  }
}
