# Chênh lệch dữ liệu — cần quyết định, chưa áp dụng vào SHMS

1. **Gói khám đa bước:** `service_catalogs` chỉ định nghĩa dịch vụ riêng. Trong baseline v2.0 **không có** `care_packages`. Dùng workflow JSON nghiên cứu ngoài database để khai báo steps và dependencies được cơ sở/bác sĩ phê duyệt; chưa tự tạo collection.
2. **Plan/hold từng công đoạn:** `appointments` gắn một slot, `visits` mô tả lượt khám, `queue_entries` mô tả một hàng đợi tại một thời điểm. Chưa có schedule plan aggregate chứa toàn bộ step/expectedResultAt/hold version. Giai đoạn tích hợp phải xem xét S2-owned collection hoặc read model mới để giữ chỗ nhiều phòng an toàn.
3. **Máy/ghế/phòng dùng chung:** `rooms` có roomType và trạng thái, chưa có máy/thiết bị, lịch bảo trì/batch lab, throughput hay hold từng CLS task.
4. **Thời điểm bắt đầu CLS:** `diagnostic_tasks` có `acceptedAt` và `performedAt` (hoàn tất kỹ thuật) nhưng không có thời điểm **bắt đầu thực tế**. Không dùng `acceptedAt` thay thế startedAt một cách ngầm định.
5. **Thời gian trả kết quả:** `diagnostic_results.releasedAt` là dữ liệu quan sát thực tế, chưa có cấu hình SLA/ETA theo loại dịch vụ/kỳ/ca/điều kiện.
6. **Tài nguyên xét nghiệm vs nghiệp vụ:** Chỉ định chuyên môn do bác sĩ tạo, AI không được tự đặt xét nghiệm y khoa hoặc xem No-Show probability như hủy lịch.

**Trạng thái:** đề xuất nghiên cứu; chờ xác nhận, không phải lỗi thiết kế DB trước đó, và không có migration.
