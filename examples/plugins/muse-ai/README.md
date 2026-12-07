# Muse.ai — Chrome riêng cho Orca

Plugin độc lập, không sửa hay chèn mã vào bộ cài Orca. Mở panel Muse.ai (logo Muse ở thanh bên phải), chọn **Mở Chrome / Đăng nhập**. Mỗi tài khoản có một thư mục Chrome riêng.

Trên Windows, dữ liệu được lưu ở `%LOCALAPPDATA%\Orca\MuseAI\chrome-profiles\account-N`, ngoài mã plugin và bộ cài Orca. Cập nhật Orca bình thường không thay thế thư mục này. Giữ bật plugin trong Settings → Plugins. Đổi máy, xóa dữ liệu ứng dụng hoặc một thay đổi phá vỡ API plugin có thể cần thiết lập lại; đây không phải bản Chrome portable kèm executable riêng.

Plugin dùng Chrome đã cài, khởi chạy với `--user-data-dir` riêng và URL cố định `https://muse.ai/`. Khi Chrome đang mở, plugin đọc metadata cookie qua CDP để tránh file cookie bị khóa. Dữ liệu cookie do CDP trả về được lọc ngay trong bộ nhớ; không lưu hoặc xuất giá trị cookie, không đọc mật khẩu, không nhập phiên từ Chrome cá nhân hoặc Editor Video AI. Không cần Muse Code hay Meta Model API.

Phiên bản 1.1.1 tự kiểm tra mỗi 10 phút khi panel hiển thị. “Đã đăng nhập” nghĩa là tab Muse.ai có giao diện chat và cookie phiên còn hạn; “Đã lưu phiên đăng nhập” chỉ xác nhận cookie còn hạn. Khi Chrome đã đóng, plugin đọc metadata từ file cookie. Ngày hết hạn hiển thị theo định dạng Việt Nam, UTC+7; máy chủ Muse.ai vẫn có thể thu hồi phiên trước hạn.

Plugin chạy Node worker với quyền tài khoản Windows hiện tại để mở Chrome và lưu profile riêng. Không yêu cầu quyền đọc workspace, agent, terminal, hay secrets của Orca. Mã dùng các thư viện có sẵn của Node, không tải dependency lúc chạy.

## MCP cho Claude/Codex

Phiên bản 1.1.0 đóng góp server `muse_ai` tại Settings → MCP servers → From plugins. Các agent khởi chạy qua Orca có thể dùng server này khi nó được bật. Chat/agent đã chạy từ trước có thể cần mở phiên mới để nhận danh sách công cụ.

- `muse_accounts`: liệt kê các tài khoản và metadata phiên. Mỗi tài khoản lưu Chrome riêng.
- `muse_open_login(account_id)`: mở Chrome đúng tài khoản để người dùng đăng nhập.
- `muse_create(account_id, request_id, prompt, kind, count, aspect_ratio, duration_seconds)`: gửi tác vụ ảnh hoặc video; có thể dùng quota Muse.ai. `account_id` bắt buộc. Giữ nguyên `request_id` khi thử lại cùng yêu cầu để không gửi trùng.
- `muse_job(job_id)`: đọc tiến độ, phản hồi và `media_id`; không gửi prompt. Tác vụ nền có thể cần vài phút khi Muse.ai đang khởi động.
- `muse_download(job_id, media_id)`: tải đúng kết quả đã tạo, kiểm tra chữ ký file ảnh/video và trả đường dẫn cục bộ.
- `muse_cancel(job_id)`: đóng riêng tab tác vụ; việc xử lý phía Muse.ai có thể vẫn tiếp tục và quota không được hoàn lại.

Ví dụ nhờ agent: “Dùng Muse.ai tài khoản 2 tạo một ảnh căn phòng tối giản tỷ lệ 16:9, tải kết quả về và gửi đường dẫn.” Agent nên gọi `muse_accounts` trước, dùng một `request_id` cố định, rồi kiểm tra `muse_job` mỗi 5–15 giây. Khi trạng thái không rõ, không đổi mã yêu cầu để gửi lại. Kết quả có thể chỉ là văn bản hoặc một phần media; chỉ khẳng định đã tạo ảnh/video khi media và file trả về xác nhận điều đó. Tỷ lệ, số lượng, thời lượng là yêu cầu cho website, không phải bảo đảm của mô hình.

Trên máy này, mã chạy MCP được triển khai tại `%LOCALAPPDATA%\Orca\MuseAI\bridge\1.1.0`; file tác vụ và kết quả tại `%LOCALAPPDATA%\Orca\MuseAI\jobs`. Vì vậy bản đã cài không cần dựa vào thư mục mã nguồn trong chat. Chrome mở cổng CDP ngẫu nhiên, chỉ trên loopback `127.0.0.1`, cho đúng profile Muse.ai; không bật điều khiển Chrome cá nhân. Nếu một Chrome Muse.ai mở theo chế độ cũ không có cổng này, đóng đúng các cửa sổ Muse.ai đó và mở lại qua plugin.

Đã kiểm thử đầu cuối đúng một ảnh hình tròn xanh trên nền trắng: gửi một lần, nhận media, tải WebP, kiểm tra file và thử lại cùng mã không gửi trùng. Nhánh video có công cụ và kiểm tra tham số, nhưng chưa tạo video thật trong lần kiểm thử này.

Cài lại từ bản nguồn: `orca plugin install <thư mục này> --json`, xem quyền được báo rồi dùng fingerprint do Orca trả về khi cần. Mã nguồn và cấu hình trong thư mục này là bản sao lưu có thể dùng để cài lại.
