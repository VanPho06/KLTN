# SHMS – Staff Portal (React + TypeScript + Tailwind CSS)

**Mã nguồn nguyên mẫu giao diện dành cho nhân viên bệnh viện** dựa trên các hình UI SHMS trong dự án khóa luận. Đây là một ứng dụng React **độc lập** với Patient Portal, phù hợp để đặt tại `apps/web-staff` trong monorepo.

> ⚠️ Đây là **prototype/demo**. Chưa có kết nối API Gateway, chưa xác thực người dùng thật, chưa xử lý dữ liệu y tế thật, chưa đủ kiểm thử/bảo mật để sử dụng trong bệnh viện. Dữ liệu mẫu được tạo giả lập và lưu trong `localStorage` của trình duyệt. Trước khi kết nối môi trường thật phải loại bỏ mock role selector, mock persistence và thay toàn bộ logic nghiệp vụ bằng API backend có authorization.

## Công nghệ

- React 18 + React Router 6
- TypeScript 5
- Tailwind CSS 3 + Lucide Icons
- Recharts cho biểu đồ
- Vite + TanStack React Query (đặt sẵn provider để nối API)

## Chạy độc lập

Yêu cầu: Node.js >= 20, pnpm hoặc npm.

```bash
cd shms-web-staff
pnpm install
pnpm dev
```

Mặc định chạy tại `http://localhost:5174` (Vite có thể đổi port nếu cổng đã được sử dụng).

Hoặc với npm:

```bash
npm install
npm run dev
```

Để build:

```bash
pnpm build
```

**Lưu ý kiểm tra môi trường tạo mã:** Môi trường tạo artifact không truy cập được npm registry, nên chỉ kiểm tra được cú pháp TypeScript/TSX, chưa chạy được `pnpm install`, `pnpm build` hoặc browser E2E tại đó. Bạn nên chạy các lệnh trên trong môi trường Windows/WSL của mình và gửi log nếu có lỗi để xử lý.

## Các workspace

| Route | UI/Prototype | Thao tác mô phỏng |
|---|---|---|
| `/dashboard` | Tổng quan | KPI, biểu đồ, truy cập nhanh |
| `/appointments` | Lịch hẹn | Thêm, xác nhận, hủy, lọc, xuất CSV |
| `/reception` | Tiếp nhận | Chọn lịch, check-in, tạo số thứ tự, tiếp nhận vãng lai |
| `/queue` | Hàng chờ | Gọi bệnh nhân, đánh dấu vắng, hoàn tất, ưu tiên + lý do |
| `/nursing` | Điều dưỡng | Ghi nhận sinh hiệu, dị ứng và ghi chú |
| `/examinations` | Khám bệnh | Lưu nháp/hoàn tất khám, chỉ định CLS, kê đơn demo |
| `/laboratory` | Cận lâm sàng | Nhận chỉ định, bắt đầu, nhập kết luận, chọn file mẫu, trả kết quả |
| `/consultations` | Tư vấn trực tuyến | Chuyển trạng thái buổi tư vấn, chat/video giả lập, lưu kết luận |
| `/payments` | Thanh toán | Thu toàn bộ hoặc một phần, theo dõi công nợ, in trình duyệt |
| `/pharmacy` | Nhà thuốc | Kiểm tra tồn minh họa, xác nhận cấp phát |
| `/accounts` | IAM/Staff | Tìm kiếm, tạo STAFF/PENDING, khóa/mở, role mô phỏng |
| `/reports` | Báo cáo | KPI, biểu đồ giả lập, chi tiết doanh thu thật của mock, xuất CSV |
| `/settings` | Cấu hình | Tham số demo, reset dữ liệu |
| `/login` | Cổng demo | Chọn vai trò mô phỏng, **không phải đăng nhập thật** |

Đổi vai trò ở góc trên bên phải (Admin / Receptionist / Doctor / Nurse / Technician / Cashier / Pharmacist / Manager) để xem sidebar và quyền theo vai trò **giả lập**. Admin mở được tất cả page; những vai trò khác chỉ xem workspace phù hợp. Guard frontend **không thay thế** permission checks tại API.

## Cấu trúc

```text
src/
├── app/App.tsx                 React Router + guards + QueryClient
├── components/
│   ├── Layout.tsx              Sidebar / Header / demo role picker
│   └── UI.tsx                  Panel, forms, badges, modal, metrics
├── features/staff-api.ts       Seam cho API Gateway (chưa gọi)
├── lib/utils.ts                CSV, status mapping, classNames
├── mock/
│   ├── data.ts                 Types + mock data
│   └── Store.tsx               In-memory/localStorage demo actions
├── pages/                     13 màn hình nghiệp vụ
├── styles/index.css           Tailwind + shared component classes
└── main.tsx
```

## Các quyết định phù hợp thiết kế SHMS

- **Khám ngoại trú, không BHYT**. Một số ảnh tham khảo AI trước đó có BHYT; code cố tình bỏ phần đó vì nằm ngoài phạm vi đề tài.
- Một bộ page theo **module nghiệp vụ**, không tạo một page riêng cho từng vai trò. Sidebar và route được lọc theo Role demo, nhưng production phải dựa trên **permission hiệu lực + facility/scope** do IAM Backend xác định.
- Tạo Staff chỉ yêu cầu `{staffCode, fullName, jobType, phone, email?, password}`. Server phải tạo actor context, kiểm tra quyền `iam.staff.create`, chuẩn hóa identifier, hash mật khẩu; repository tạo UserAccount `STAFF/PENDING` + Staff, còn RoleAssignment là nghiệp vụ khác.
- Mọi thao tác khám, thanh toán, cấp phát, dữ liệu cá nhân chỉ hoạt động trên **dữ liệu mẫu**. Không gửi dữ liệu ra mạng.

## Khi gắn vào monorepo

```text
SHMS/
├── apps/
│   ├── web-patient/
│   ├── web-staff/     <-- thư mục này
│   └── api-gateway/
├── packages/
├── services/
└── pnpm-workspace.yaml
```

Ví dụ `pnpm-workspace.yaml`:

```yaml
packages:
  - 'apps/*'
  - 'services/*'
  - 'packages/*'
```

Đảm bảo tên package không trùng. Không copy `node_modules`, không commit `.env`.

## Tích hợp Backend sau khi chốt API

1. Kết nối Staff Login với endpoint Staff Auth thực tế, xác minh `accountType=STAFF` + trạng thái.
2. Thiết lập `AuthProvider`, access token trong **memory**, restore session qua staff refresh cookie `HttpOnly` được chọn theo chính sách Backend.
3. Dùng API `GET /me` và quyền hiệu lực để dựng navigation. Thay `RequireModule` demo bằng permission/scope guard.
4. Tách từng action trong `src/mock/Store.tsx` thành hooks TanStack Query và API adapter của từng module.
5. Chuẩn hóa API method/path, request/response/error code với API Gateway. File `src/features/staff-api.ts` chỉ là ví dụ API seam, endpoint create Staff trong đó là **đề xuất**.
6. Thiết kế xử lý refresh đồng thời, 401/403, CORS + credentials và staff/patient cookies riêng tránh xung đột hai Frontend.
7. Loại bỏ UI đổi vai trò và toàn bộ dữ liệu localStorage demo trong môi trường production.

### Chưa triển khai thật

- SMS/OTP, login/logout, RBAC thật, API Gateway
- Video/audio/WebRTC, file upload thật, in phiếu chuẩn, audit thật
- Validation quy tắc scheduling/queue/CLS/inventory/payment trên server
- Hoàn tiền, phê duyệt giảm giá, nhiều facility, phòng/khoa/danh mục động
- Tests đơn vị/tích hợp/E2E

### Reset demo

Nhấn avatar góc trên bên phải → **Khôi phục dữ liệu mẫu**. Mọi thao tác mock chỉ dùng cho demo, không cập nhật MongoDB.
