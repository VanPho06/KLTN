# SHMS AI Scheduling — Data Contract v1.0 (đề xuất nghiên cứu)

**Nguồn chuẩn:** `SHMS_Phase6_Detailed_Database_Data_Dictionary_Microservices_v2.0`, cập nhật 18/09/2026 (file do nhóm cung cấp, 122 trang). **Không phải migration và không thay đổi schema SHMS.**

## 1. Hai phạm vi dữ liệu hoàn toàn khác nhau

- **Business schema baseline:** các collection và field hiện có của SHMS, theo đúng owner S1/S2/S4. Tệp `schema_v2_selected_fields.json` được trích từ bảng mô tả field trong tài liệu (17 collections được chọn, không phải tất cả 57 collection). Mô phỏng không có dữ liệu bệnh nhân thật.
- **AI research data:** input nghiên cứu bổ sung (ví dụ kế hoạch gói khám nhiều bước, quy tắc phụ thuộc, thời gian di chuyển giữa phòng, máy móc). Tách file trong `docs/research_workflow_example.json`, **không tự ý insert** thành collection của SHMS.

## 2. Service ownership (giữ nguyên)

| Service | Logical DB trong SHMS | DB mô phỏng (cố tình khác tên) | Collection thử nghiệm |
|---|---|---|---|
| S1 Identity/Patient | `shms_identity_patient` | `shms_ai_demo_identity_patient` | `patients`, `staff` |
| S2 Access/Visit | `shms_access` | `shms_ai_demo_access` | `facilities`, `departments`, `specialties`, `rooms`, `service_catalogs`, `doctor_schedules`, `appointment_slots`, `appointments`, `visits`, `queue_entries`, `queue_events` |
| S4 Diagnostics | `shms_diagnostics` | `shms_ai_demo_diagnostics` | `diagnostic_orders`, `diagnostic_tasks`, `diagnostic_results`, `result_versions` |

- Khóa local dùng BSON ObjectId; tham chiếu xuyên service là logical ObjectId, không `$lookup`, Mongoose populate hay transaction xuyên database.
- Field đặt theo camelCase; tên collection snake_case số nhiều; Date lưu UTC; `serviceDate` là ngày địa phương.
- `appointment_slots.reservedCount` ≤ `capacity`; trường `status` giữ nguyên enum của v2.0.
- `appointments`: lịch đã đặt, gồm cả NO_SHOW. Chỉ tạo `visits` khi có check-in; không tạo Visit cho NO_SHOW hay CANCELLED.
- `queue_entries` biểu diễn hàng đợi khám; có tối đa một entry **active** trên mỗi Visit. Bài demo tạo 1 entry đã kết thúc / Visit. **Không tự giả định** rằng schema này đủ lưu một hành trình nhiều dịch vụ song song.
- `diagnostic_orders` chỉ phát sinh sau khi bác sĩ thực hiện phần khám; `diagnostic_tasks` và `diagnostic_results` thuộc S4. `result_versions` lưu mô tả giả không có giá trị lâm sàng.

## 3. Mapping từ dữ liệu SHMS sang từng bài toán AI (giai đoạn tiếp theo)

| Bài toán | Dữ liệu nguồn | Feature dự kiến (không phải field trong SHMS) | Label/đại lượng đánh giá |
|---|---|---|---|
| No-show | `appointments`, lịch sử theo logical `patientId` | Giờ khám, thứ trong tuần, lead time, tần suất vắng **trong quá khứ** | NO_SHOW vs thực sự đến; loại CANCELLED, CONFIRMED, REQUESTED khỏi tập đã gắn nhãn |
| Duration | `queue_entries`, `service_catalogs`, `appointments` | Loại dịch vụ, phòng, thời gian trong ngày, độ dài hàng đợi lúc đó | `completedAt - inServiceAt` (khám); với CLS hiện thiếu startedAt |
| Demand | `appointments` + dữ liệu đến từ `visits` (kể cả walk-in khi có) | Ngày/giờ/chuyên khoa/khối lượng lịch đặt lịch sử | Số lượt đến thực tế mỗi giờ (không được nhầm số lịch đặt với số người đến) |
| Result turnaround | `diagnostic_tasks`, `diagnostic_results` | `serviceId` từ order item, loại dịch vụ, khoa, ca làm | `releasedAt - performedAt` (thời gian từ hoàn thành kỹ thuật đến công bố) |
| Scheduling Optimization | slot + schedule + hàng đợi + task + dự báo | Khả dụng tài nguyên, thứ tự bắt buộc, thời gian xử lý + kết quả | Thời điểm hoàn tất toàn bộ hành trình, tính khả thi, xung đột, fairness |

> **Cảnh báo chống data leakage:** tại thời điểm dự đoán phải đảm bảo các feature thực sự đã có. `status` tương lai chỉ là label cho training, không là feature. Thống kê lịch sử của một bệnh nhân phải chỉ tính các sự kiện cũ hơn `predictionAt`.

## 4. Thực tế có gì và chưa có gì?

Đã có ở baseline: `service_catalogs.durationMinutes`, `appointments.startAt/status`, `queue_entries.inServiceAt/completedAt`, `diagnostic_tasks.acceptedAt/performedAt`, `diagnostic_results.releasedAt`.

**Chưa có đủ để tối ưu hành trình khám đa dịch vụ:** gói khám và dependency đã chuẩn y; trạng thái kế hoạch nhiều bước; đặt giữ phòng/máy theo từng bước CLS; `startedAt` thực của diagnostic task; thời lượng vận chuyển/mẫu và khoảng thời gian bàn giao; tài nguyên chung/batch processing của lab. Không tự thêm chúng vào document nghiệp vụ baseline. Cần thầy/nhóm chốt extension **sau giai đoạn nghiên cứu**, có thể là S2-owned planning aggregate hoặc projections/API.

## 5. Dữ liệu giả và giới hạn kết quả

Bộ sinh giả định 1 cơ sở, 60 hồ sơ, 3 bác sĩ, 1 lễ tân và 2 kỹ thuật viên, từ 01/10 đến 21/10/2026 (trong tuần). Đặt lịch trong 6 slot/bác sĩ/ngày, slot 30 phút. Một phần lịch quá khứ gán COMPLETED / NO_SHOW / CANCELLED theo xác suất **tự đặt**, lịch tương lai là CONFIRMED nếu có đặt. Một phần Visit được bác sĩ chỉ định xét nghiệm máu/nội soi sau khám; các mốc thời gian CLS do bộ sinh tạo, không mô phỏng tranh chấp tài nguyên CLS thực tế.

**Không suy diễn** độ chính xác ML hoặc cải thiện năng lực bệnh viện từ dữ liệu giả này. Bài 1 chỉ kiểm chứng cấu trúc, quan hệ và quá trình trích xuất raw.

## 6. Đường dữ liệu và quyền sở hữu

`demo MongoDB (BSON) → raw Extended JSONL immutable snapshot (+ SHA256 manifest) → EDA → feature dataset/Parquet (bài 2–3) → train (bài 4) → FastAPI + OR-Tools (bài 5–6)`.

Dữ liệu nghiệp vụ giữa các service trong hệ thống thật phải qua API hoặc event/projection có phân quyền. Script truy cập trực tiếp nhiều demo DB trong **nghiên cứu offline** không phải kiến trúc tích hợp production. Khi thay bằng dữ liệu thật, cần duyệt quyền khai thác, tối thiểu hóa trường nhận dạng, giới hạn mục đích, lưu an toàn và phân quyền.
