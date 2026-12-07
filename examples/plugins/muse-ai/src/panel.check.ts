import { defineCheck } from 'orca/testing'
export default defineCheck({
  authenticated: {
    requests: {
      'muse.list': () => [
        {
          id: 1,
          name: 'Muse.ai 1',
          profilePath: 'isolated/account-1',
          session: { state: 'authenticated', expiresAt: 4102444800000, source: 'chrome' }
        }
      ]
    }
  },
  fresh: {
    requests: {
      'muse.list': () => [
        {
          id: 1,
          name: 'Muse.ai 1',
          profilePath: 'C:\\Users\\you\\AppData\\Local\\Orca\\MuseAI\\chrome-profiles\\account-1',
          session: { state: 'missing', expiresAt: null }
        }
      ]
    }
  },
  saved: {
    requests: {
      'muse.list': () => [
        {
          id: 1,
          name: 'Muse.ai 1',
          profilePath: 'C:\\Users\\you\\AppData\\Local\\Orca\\MuseAI\\chrome-profiles\\account-1',
          session: { state: 'saved', expiresAt: 4102444800000 }
        }
      ]
    }
  }
})
