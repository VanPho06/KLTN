# SHMS V3.1–V3.6 — workspace overrides

Kế thừa MASTER.md và tokens.json V3.0, tham chiếu UI UX Pro Max (Medical Clinic, Pharmacy, Invoice & Billing, Accessibility, Data-Dense Dashboard). Đây là quy tắc thực hiện và nghiệm thu, không phải tuyên bố WCAG hoặc kết quả browser audit.

## S2
- Tiếp nhận: chọn lịch, xác nhận, in/bàn giao; giữ nguyên điều kiện ngày khám, lịch đã xác nhận và FIFO.
- Hàng đợi: hiện phòng được chọn, hướng dẫn luồng; giữ nguyên guard theo bác sĩ, ngày, trạng thái. Không cho gọi sai thứ tự.
- Lịch hẹn, lịch làm việc, slot: chỉ dẫn và nút có accessible name; không thay đổi API.

## S3
- Ngữ cảnh bệnh nhân/phiếu khám nổi bật, navigation dùng button group và aria-pressed; giữ draft guard, ký và snapshot cũ.
- Điều dưỡng: tìm không dấu, cảnh báo dữ liệu chưa lưu, giữ bản nhập khi phiên bản server thay đổi, chặn lưu khi conflict; kỹ thuật min/max lấy từ VITALS, không được hiểu là ngưỡng chẩn đoán. Không tự điền giá trị. Cảnh báo beforeunload cho refresh/đóng tab; chưa có global route blocker.
- Hủy CLS: nhập lý do tại dịch vụ, xác nhận riêng, giữ bản nhập nếu API lỗi, không hoàn tiền trong S3. Trạng thái tài chính tách trạng thái chuyên môn.

## S4
- Tra cứu theo lượt từ S2 chỉ khi có vis.visit.read; không gọi danh sách ngoài quyền. ID kỹ thuật là fallback. Khi chọn, bấm lọc để áp dụng. Đọc tên phòng/nhân viên theo quyền danh mục. Giữ nguyên kiểm soát ca trực, phòng, trạng thái và thanh toán phía server.
- Hiển thị tác vụ, bước tiếp theo, xác minh thanh toán, thông tin kỹ thuật trong disclosure. Không hiển thị dữ liệu bệnh nhân giả.

## S5/S6
- Đơn thuốc/kho dùng picker sẵn có, ID fallback; giữ FEFO, kiểm tra tồn, cấp phát và hóa đơn. Không coi giữ tồn là cấp thuốc.
- Duyệt và chi trả là hai bước; chọn phương thức thực tế trước khi xác nhận chi trả, hiển thị mã phiếu, số tiền, phương thức. Mã giao dịch do S6 sinh, không nhập. Đọc hóa đơn để xác minh đúng bệnh nhân. Chặn nút khi dữ liệu đang tải/lỗi; backend vẫn quyết định version, quyền, self-approval, số tiền, idempotency.

## Quản trị/AI
- Liên kết cấu hình/lịch dùng canOpen cùng chính sách sidebar. Route guard và API auth giữ nguyên.
- AI Journey: chọn lượt, tải yêu cầu; không dùng snapshot cũ để thao tác với ID vừa thay đổi. Kết quả xem trước không đồng nghĩa giữ chỗ. Giữ nguyên quyền, kiểm tra evidence và CP-SAT. AI Scheduling Preview là mô phỏng, tách khỏi proposal thật.

## Nghiệm thu
Typecheck, build, thử browser tại 375/768/1024/1440 px và zoom; keyboard/focus, quyền hạn, lỗi mạng, dữ liệu chưa lưu, đúng bệnh nhân, giao dịch không trùng. Xác minh nghiệp vụ bằng checklist trong infrastructure/tests/shms-ui-ux-complete. Không đánh dấu PASS nếu chưa chạy.
