# SHMS — Automated S1 Authentication Testing

Mốc mã nguồn đối chiếu: `fc102591252a33552200ef1fd453c6ed842b832d` (VanPho06/KLTN). Phạm vi: IAM-001 đến IAM-021, không phải nghiệm thu toàn bộ S1.

## Cài đặt và chạy trên Windows

1. Giải nén thư mục `shms-s1-tests` vào `E:\KLTN\SHMS\tests\`.
2. Khởi động SHMS bằng `pnpm dev` trong terminal thứ nhất.
3. Tại terminal PowerShell thứ hai, đứng ở thư mục gốc SHMS:

```powershell
cd E:\KLTN\SHMS
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tests\shms-s1-tests\run-s1.ps1 -IncludeWrongPassword -CheckMongo
```

Nếu dùng PowerShell 7 có thể thay `powershell.exe` bằng `pwsh`. ExecutionPolicy Bypass chỉ áp dụng cho tiến trình vừa gọi. Node.js 22+ (máy đang dùng Node 24 là phù hợp). Không cần cài npm package.

Hộp nhập tài khoản yêu cầu một tài khoản nhân viên STAFF ACTIVE dành riêng cho test. Dùng `-IdentifierType PHONE` nếu đăng nhập bằng số điện thoại. Mặc định dùng EMAIL. Script chỉ gửi request đến `127.0.0.1`; cổng mặc định Gateway 3000, S1 3001. Nếu cần, truyền `-GatewayPort` và `-S1Port`.

- `-IncludeWrongPassword`: chạy IAM-013 cuối cùng, đúng một lần cố ý sai mật khẩu. Có thể tăng bộ đếm hoặc khóa tài khoản test theo policy. Không dùng tài khoản quản trị/production. Bỏ cờ này để bỏ qua IAM-013, báo cáo SKIP thay vì PASS.
- `-CheckMongo`: kiểm tra chỉ đọc bằng `docker compose exec -T mongo mongosh`, từ root SHMS, với MongoDB local trong compose. Nếu Mongo ở nơi khác hoặc yêu cầu quyền xác thực bổ sung, phần này có thể BLOCKED. Không truyền mật khẩu DB vào script. Không xóa hoặc chỉnh sửa dữ liệu Mongo trực tiếp.
- Môi trường local HTTP yêu cầu `AUTH_COOKIE_SECURE=false`. Script không hỗ trợ HTTPS hoặc cookie secure. Không tắt secure cookie trên production.

## Kết quả

Thư mục `reports/<run-id>/` cạnh script chứa `report.json`, `report.csv`, `report.html`. Báo cáo chỉ gồm mã lỗi đã lọc, trạng thái, mô tả kiểm tra và các giá trị boolean; không lưu raw response, mật khẩu, token, token hash, tài khoản hay hồ sơ bệnh nhân. HTML mở bằng trình duyệt. JSON dùng để phân tích lại.

Exit code: 0 = tất cả HTTP test PASS và Mongo PASS nếu được yêu cầu; 1 = có FAIL HTTP hoặc Mongo; 2 = chưa hoàn thành (SKIP hoặc Mongo BLOCKED), không có FAIL. Các test phụ thuộc được SKIP nếu login hoặc session không hợp lệ. Không coi SKIP là PASS. `Pass Rate` tính trên 21 test case.

Lưu ý: login/refresh/logout có tạo và cập nhật session thông qua API thật. Các lỗi nghiêm trọng có thể khiến session không thu hồi được; script thử logout lại nếu phát hiện lỗi liên quan session. Không thử lại liên tục vì S1 có rate limit. Không gửi log chứa thông tin bí mật.

Mongo đối chiếu tài khoản ACTIVE, staffId, SHA-256 của refresh token mới (chỉ sử dụng nội bộ, không xuất hash ra báo cáo), hash cũ không còn tồn tại, phiên thu hồi với lý do LOGOUT, tokenVersion và mốc thời gian hợp lệ. Phần Mongo chạy trước bài test sai mật khẩu để tránh ảnh hưởng trạng thái tài khoản.

## Kiểm chứng bộ script

Node syntax check và 21/21 ca trên API mô phỏng đã qua. Đây không phải kết quả SHMS thật. PowerShell launcher và MongoDB thật chưa được chạy trong môi trường Windows của người dùng. Cần xem báo cáo sau khi chạy local để nghiệm thu.
