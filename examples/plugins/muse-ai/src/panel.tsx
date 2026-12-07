import { atom, Button, Card, Code, Heading, plugin, read, Row, set, Stack, Text } from 'orca'
import type { Account } from './protocol'
import type { PanelContext } from 'orca'

const accounts = atom<Account[]>([])
const busy = atom(false)
const error = atom<string | null>(null)

let checking = false
async function refresh(quiet = false): Promise<void> {
  if (checking || read(busy)) {
    return
  }
  checking = true
  if (!quiet) {
    set(busy, true)
  }
  set(error, null)
  try {
    set(accounts, await plugin.request('muse.list'))
  } catch (reason) {
    set(error, String(reason))
  } finally {
    checking = false
    if (!quiet) {
      set(busy, false)
    }
  }
}

async function open(id: number): Promise<void> {
  set(busy, true)
  set(error, null)
  try {
    set(accounts, await plugin.request('muse.open', { id }))
  } catch (reason) {
    set(error, String(reason))
  } finally {
    set(busy, false)
  }
}

export function setup(ctx: PanelContext): () => void {
  void refresh()
  const timer = setInterval(
    () => {
      if (!ctx.signal.aborted && read(ctx.visible)) {
        void refresh(true)
      }
    },
    10 * 60 * 1000
  )
  return () => clearInterval(timer)
}

export default function Panel() {
  const items = read(accounts)
  const nextId = Math.max(0, ...items.map((item) => item.id)) + 1
  return (
    <Stack gap="md">
      <Heading>Muse.ai</Heading>
      <Text muted>
        Chrome riêng cho từng tài khoản. Dữ liệu được giữ ngoài bộ cài Orca và thư mục plugin.
      </Text>
      <Text size="sm">
        MCP: muse_ai. Agent dùng muse_accounts để xem tài khoản, rồi chọn account_id khi tạo
        ảnh/video.
      </Text>
      {read(error) ? <Text tone="danger">{read(error)}</Text> : null}
      {items.map((item) => (
        <Card key={item.id} title={item.name}>
          <Stack gap="sm">
            <Text size="sm" tone={item.session.state === 'authenticated' ? 'success' : undefined}>
              {item.session.state === 'authenticated'
                ? '● Đã đăng nhập — Chrome Muse.ai đang mở phiên hoạt động.'
                : item.session.state === 'saved'
                  ? 'Đã lưu phiên đăng nhập; cookie còn hạn.'
                  : item.session.state === 'expired'
                    ? 'Cookie đã hết hạn. Mở Chrome để đăng nhập lại.'
                    : item.session.state === 'unavailable'
                      ? 'Chưa đọc được trạng thái phiên. Mở Chrome riêng rồi bấm Kiểm tra phiên.'
                      : 'Chưa đăng nhập. Mở Chrome để đăng nhập.'}
            </Text>
            {item.session.expiresAt ? (
              <Text size="xs" muted>
                Hạn phiên:{' '}
                {new Date(item.session.expiresAt).toLocaleString('vi-VN', {
                  timeZone: 'Asia/Bangkok',
                  hour12: false
                })}
              </Text>
            ) : null}
            <Code block>{item.profilePath}</Code>
            <Button
              variant="outline"
              icon="open-external"
              disabled={read(busy)}
              onPress={() => void open(item.id)}
            >
              Mở Chrome / Đăng nhập
            </Button>
          </Stack>
        </Card>
      ))}
      <Row gap="sm" wrap>
        <Button variant="ghost" icon="refresh" disabled={read(busy)} onPress={() => void refresh()}>
          Kiểm tra phiên
        </Button>
        <Button
          variant="outline"
          icon="add"
          disabled={read(busy) || nextId > 100}
          onPress={() => void open(nextId)}
        >
          Thêm tài khoản
        </Button>
      </Row>
      <Text size="xs" muted>
        Tự kiểm tra mỗi 10 phút khi panel đang hiển thị. Plugin chỉ trả về trạng thái và hạn phiên;
        không lưu hoặc xuất mật khẩu, giá trị cookie.
      </Text>
    </Stack>
  )
}
