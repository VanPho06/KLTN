# Bài 14 — Paired ML-assisted Scheduling Evaluation (nghiên cứu mô phỏng)

## Mục đích

Ở Bài 13, `cpSatOriginalInput.totalJourneyMinutes = 415`, còn `cpSatMlAssistedInput.totalJourneyMinutes = 591` trong thí nghiệm không giới hạn thời gian chờ. **Không được lấy 591 − 415 để kết luận ML làm lịch kém hơn**, vì hai phương án được giải trên thời lượng bước khám khác nhau. Các giá trị objective cũng không so sánh trực tiếp được.

Bài 14 tạo 4 lịch: `fcfs_original`, `cp_sat_original`, `fcfs_ml_input`, `cp_sat_ml_input`.

- **Đánh giá lựa chọn thuật toán lập lịch**: so sánh CP-SAT và FCFS riêng trên **cùng thời lượng đầu vào** (gốc hoặc có điều chỉnh ML).
- **Đánh giá tác động thay đổi thời lượng khi thực hiện**: giữ *thời điểm bắt đầu đã lên kế hoạch* của cả bốn lịch và đối chiếu với **cùng một bộ thời lượng thực hiện mô phỏng**. Nếu xảy ra chồng lấn, vi phạm cửa sổ tài nguyên hoặc thứ tự CLS, lịch đó được đánh dấu không hợp lệ; không tính phần trăm cải thiện từ lịch không hợp lệ.

Đây **không phải mô phỏng sự kiện rời rạc động**: không thực hiện dịch chuyển các bước, xử lý hàng đợi mới, hủy lịch, hoặc tái lập lịch khi bị trễ. `durationMultiplier = 1.0` là chính thời lượng gốc của kịch bản Bài 11, không phải thời lượng đo từ bệnh nhân thật. Các hệ số `1.15` và `1.30` chỉ là kiểm tra độ nhạy giả định.

## Cài đặt

Giải nén 3 file vào project `ai-scheduling-service`: `src/shms_ai_integration/evaluation.py`, `scripts/23_evaluate_ml_plans.py`, `tests/test_ml_plan_evaluation.py` cùng file hướng dẫn này. Không ghi đè nguồn Bài 9–13.

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

## Chạy với giả định của Bài 13

```powershell
.\.venv\Scripts\python.exe scripts/23_evaluate_ml_plans.py --snapshot demo_002 --patients 6 --repetition 1 --max-seconds 10 --research-use-first-priority --duration-buffer 5 --fair-slack 25 --realization-multipliers 1.0,1.15,1.3 --output-tag paired_p6_r1
```

Để thử lịch **không giới hạn chờ**, script cung cấp tham số `--no-fair-cap` (không truyền đồng thời `--fair-slack`).

Báo cáo lưu ở `data/reports/ml_cpsat_evaluation/<snapshot>_<scenario>_<output-tag>.json`, không chạm MongoDB hay artifact model cũ.

## Cách đọc

- `planningComparisonOnSameInputs.original_input`: FCFS vs CP-SAT trên thời lượng gốc.
- `planningComparisonOnSameInputs.ml_input`: FCFS vs CP-SAT trên thời lượng điều chỉnh bằng ML.
- `fcfsMeetsCpSatFairnessCap`: có thể so sánh với cùng giới hạn công bằng không. Nếu `false`, FCFS vẫn là đối chứng tham khảo nhưng không thỏa giới hạn riêng của CP-SAT.
- `fixedStartSensitivityOnSameRealizedDurations`: kiểm tra các lịch trên cùng thời lượng thực hiện mô phỏng và xác định có thể so sánh an toàn hay không.
- `validUnderFixedStarts=false`: không sử dụng `totalJourneyMinutes` của lịch đó như một hiệu quả vận hành đã được chứng minh.

## Giới hạn cần ghi trong khóa luận

1. Mô hình khám được học ở thời điểm bệnh nhân đến, nhưng ở đây dùng giờ đến theo kịch bản làm proxy.
2. `dummy_median` chưa học được biến thiên thời lượng theo từng ca.
3. Mô hình CLS chỉ có thể dự đoán từ `performedAt`, không thể tự cho biết kết quả ngay lúc lập lịch trước.
4. Kịch bản giả định không chứa độ biến thiên thực tế, sự cố máy, nhân lực đột xuất, ưu tiên khẩn cấp và chỉ định phát sinh.
5. Dự báo không được dùng để vi phạm các lịch đã xác nhận hay giới hạn năng lực thực tế của SHMS.
