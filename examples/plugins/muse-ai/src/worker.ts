import type { OrcaWorkerApi } from 'orca/worker'
import { listAccounts, openAccount } from './accounts.mjs'
import './protocol'
import { installBridge } from './install-bridge.mjs'

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  await installBridge()
  orca.panels.handle('muse.list', () => listAccounts())
  orca.panels.handle('muse.open', ({ id }) => openAccount(id))
  orca.commands.register('muse.open', async () => {
    await openAccount(1)
    return 'Đã mở Muse.ai 1 bằng Chrome riêng. Bạn đăng nhập trong cửa sổ Chrome.'
  })
}
