# SHMS AI — Bài 7: Hồi quy thời lượng khám và trả kết quả CLS

## Mục tiêu

Dùng **processed snapshot `demo_002`** để huấn luyện hai bài toán hồi quy độc lập:

1. `examination_duration`: dự đoán thời lượng bác sĩ đang khám, **tại thời điểm bệnh nhân check-in** (`arrival_at_utc`). Nhãn `label_examination_duration_min` lấy từ `inServiceAt` → `completedAt`.
2. `result_release`: dự đoán số phút từ `performedAt` đến khi **công bố** kết quả CLS, **tại thời điểm `performedAt`**. Nhãn `label_result_release_lag_min` không phải thời gian chạy máy hoặc lấy mẫu.

Cả hai tập dữ liệu được sinh tổng hợp, **không phải dữ liệu bệnh viện thật**.

## Cài đặt

Tại `ai-scheduling-service/` (Windows PowerShell):

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-regression.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe scripts/14_train_regressions.py --snapshot demo_002
```

Package `src/shms_ai_training/regression.py` **nằm cạnh** `src/shms_ai_training/noshow.py`; không đổi hoặc xóa module No-Show.
Script tự thêm `src/` vào đường dẫn import (không cần cấu hình `PYTHONPATH`).

## Tiền xử lý

| Task | Feature đưa vào model | Metadata KHÔNG huấn luyện | Label |
|---|---|---|---|
| Examination | `service_code`, `priority_class`, `arrival_hour_local`, `arrival_weekday_local` | `queue_entry_id`, `arrival_at_utc`, `queue_id` | `label_examination_duration_min` |
| Result release | `service_code`, `performed_hour_local`, `performed_weekday_local` | `diagnostic_task_id`, `performed_at_utc` | `label_result_release_lag_min` |

`queue_id` được cố tình bỏ khỏi feature để tránh quá phụ thuộc mã hàng đợi hoặc ngày cụ thể. Nó vẫn có thể dùng nghiên cứu về sau sau khi chứng minh là feature hợp lệ tại thời điểm dự đoán.

Categorical: one-hot encoder với `handle_unknown=ignore`. Numeric: điền median, standard scaler. **Toàn bộ preprocessing fit chỉ trên Train**, không làm `fit_transform` trên dữ liệu Validation hoặc Test.

## Chia thời gian

Thứ tự theo thời điểm bắt đầu dự đoán; ranh giới theo khoảng 60%/20%/20% **số mốc thời gian duy nhất**.

Loại các record Train/Validation có nhãn chưa chắc đã phát sinh trước phần tiếp theo theo giả định:

- Examination: nhãn hoàn tất trong 4 giờ sau check-in.
- Result release: nhãn công bố trong 12 giờ sau `performedAt`.

Code kiểm tra nhãn mô phỏng thực tế không lớn hơn giới hạn đó, nhưng với dữ liệu bệnh viện thật phải dùng timestamp sự kiện **thực tế** để tính label availability. Độ trễ này chỉ là cơ chế phòng ngừa nghiên cứu, **không chứng minh hoàn toàn không có data leakage**.

## Baseline, models, evaluation

- `dummy_median`: luôn dự đoán trung vị thời gian của Train.
- `ridge`: mô hình hồi quy tuyến tính có regularization.
- `random_forest`: hồi quy phi tuyến, cấu hình cố định và seed 42.
- Lựa chọn bằng **MAE thấp nhất trên Validation** (RMSE là tie-breaker).
- Đánh giá trên Test **một lần sau chọn model**, không tune trên Test.
- Metrics: MAE (phút), RMSE (phút), Median AE (phút), R², trung bình thời lượng thực tế và dự đoán.

Nếu baseline tốt ngang hoặc tốt hơn các mô hình khác, hãy báo cáo trung thực; **không cần cố chọn mô hình phức tạp**.

## Output

```text
artifacts/regression/demo_002_experiment_v1/
    examination_duration/
        model.joblib
        metrics.json
    result_release/
        model.joblib
        metrics.json
```

Script **không ghi đè** artifact đã tồn tại. Đổi tên phiên bản thí nghiệm trong code có kiểm soát nếu cần chạy thí nghiệm khác (không xóa kết quả cũ để tránh mất khả năng tái lập).

## Giới hạn và nguyên tắc vận hành

- Dữ liệu synthetic, không suy rộng được sang bệnh viện thật.
- Khám chỉ là thời gian phục vụ tại một hàng đợi, **không** dự đoán thời gian chờ hoặc tổng thời gian hành trình khám.
- CLS dự đoán **độ trễ công bố** kết quả, không phải thời gian chiếm dụng máy/phòng.
- Chưa có thông tin gói khám đa bước hay đặt chỗ tài nguyên thật; không đưa trực tiếp dự đoán vào overbooking/hủy lịch.
- Không dùng Test này để tối ưu tiếp hyperparameter rồi báo cáo là đánh giá độc lập; với bản thí nghiệm kế tiếp cần tập Test mới.
- `model.joblib` chỉ mở từ nguồn tin cậy: file Joblib/Pickle không an toàn khi nạp file từ người lạ.
