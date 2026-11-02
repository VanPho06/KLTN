# Bài 5 — Kiểm tra dữ liệu và huấn luyện No-Show mô phỏng

## Mục đích
- Tiếp tục từ `data/processed/demo_002/no_show_features.parquet` đã có.
- Tuyệt đối **không seed lại MongoDB** và **không ghi đè raw hoặc processed data**.
- Đây là **thí nghiệm ML trên dữ liệu tổng hợp**, không phải mô hình sử dụng để quyết định cho người bệnh thật.

## Lệnh PowerShell
Tại thư mục `ai-scheduling-service`:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-training.txt
.\.venv\Scripts\python.exe scripts/11_audit_training.py --snapshot demo_002
.\.venv\Scripts\python.exe scripts/12_train_noshow.py --snapshot demo_002
```

## Giải thích `TRAINING_READY: false`
Trong `scripts/06_build_features.py` của Bài 3, giá trị này được viết cố định là `False` (không phải lỗi khi tạo Parquet). **Không chỉnh tay thành True**. `11_audit_training.py` bổ sung đánh giá riêng:
- `experimentAllowed` — đủ điều kiện cho **thí nghiệm mô phỏng** theo các tiêu chí kỹ thuật hiện tại.
- `productionReady` — luôn **False** (chưa có dữ liệu thực tế, chứng minh ngoài đời hoặc kiểm định chuyên môn).

## Dữ liệu và thời điểm dự đoán
- Dự đoán tại `booked_at_utc` (thời điểm tạo lịch).
- Label `label_no_show=1`: NO_SHOW, `0`: COMPLETED.
- CANCELLED và CONFIRMED không được tự ý xem là NOT_NO_SHOW.
- Các đặc trưng lịch sử phải biết được trước thời điểm đặt lịch.
- `updatedAt` đang dùng làm proxy cho thời điểm trạng thái lịch được giải quyết. Đây là hạn chế lớn của synthetic pipeline, cần event/time-stamped trạng thái thật khi áp dụng SHMS.

## Chia dữ liệu theo thời gian (UTC)
- **Train:** đặt trước 2026-08-01, chỉ giữ lịch dự kiến + 24 giờ không vượt 2026-08-01.
- **Validation:** đặt từ 2026-08-01 đến trước 2026-09-15, chỉ giữ lịch dự kiến + 24 giờ không vượt 2026-09-15.
- **Test:** đặt từ 2026-09-15 trở đi, lịch đã có nhãn trong snapshot 2026-10-19.
- Một số dòng bị loại (`excluded`) để tránh dùng nhãn chưa chắc đã biết lúc tạo dự báo ở kỳ tiếp theo.
- 24 giờ là giả định thận trọng cho generator v2, **không phải quy tắc vận hành thực tế**.

## Mô hình
- `dummy_prior`: model đối chứng, dự đoán từ tỷ lệ nhãn train.
- `logistic_regression`: baseline tuyến tính với categorical OneHotEncoder.
- `random_forest`: baseline phi tuyến.
- Chọn mô hình theo PR-AUC (Average Precision) của tập Validation, hòa thì chọn Brier thấp hơn.
- Test được dùng **một lần** để đánh giá mô hình đã chọn, không điều chỉnh tham số bằng Test.

## Kết quả
- `data/reports/demo_002_training_audit.json`.
- `artifacts/noshow/demo_002_experiment_v1/model.joblib`.
- `artifacts/noshow/demo_002_experiment_v1/metrics.json`.

Kiểm tra `noShowRate` của các split, `prAucAveragePrecision`, `rocAuc`, `brierScoreLowerBetter`, `precisionAtThreshold0_5`, `recallAtThreshold0_5`, `f1AtThreshold0_5`.

## Giới hạn học thuật và tích hợp
- Các quan hệ xác suất trong generator v2 là **do chính chương trình tạo**, chưa chứng minh tính đúng với dữ liệu bệnh viện.
- Không dùng dự đoán No-Show để chiếm lịch hẹn đã được xác nhận hay giảm ưu tiên người bệnh.
- Chưa làm tối ưu hành trình đa dịch vụ; OR-Tools và gói khám nhiều bước thuộc bài khác.
- Trước khi triển khai thực tế: ghi nhận thời điểm trạng thái từng lịch, làm đúng split point-in-time, kiểm định trên dữ liệu thật được phép sử dụng và đánh giá an toàn.
- `joblib` dùng cơ chế deserialization có rủi ro thực thi mã. Chỉ nạp artifact do chính hệ thống tạo và đã xác minh nguồn gốc.
