# Bài 11 — So sánh CP-SAT và greedy FCFS trên nhiều mức tải (synthetic benchmark)

## Mục tiêu

Bài 10 chỉ so sánh ba kịch bản nhỏ. Bài 11 tạo các kịch bản **độc lập, có thể tái lập** ở các mức tải khác nhau (mặc định 6/12/18 bệnh nhân, ba repetition/mức tải) để báo cáo thời gian hành trình, công bằng, thời gian chạy và tỷ lệ solver tìm được lịch.

**Đây là dữ liệu tự sinh cho nghiên cứu, không phải bệnh viện thật.** Không dùng dữ liệu MongoDB, không chỉnh lịch S2, không nạp mô hình ML và không ghi đè Bài 5–10.

## Cài đặt

Giải nén sao cho các file nằm cùng cấp với `src/shms_ai_optimization/journey.py` và `src/shms_ai_optimization/fcfs.py` hiện có.

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe scripts/19_benchmark_multi_load.py --loads 6,12,18 --repetitions 3 --max-seconds 5
```

Để thử nhanh trước, dùng `--loads 6,12 --repetitions 1 --max-seconds 3`.

Output riêng tại `data/reports/benchmark/seed_2026_loads_6_12_18_reps_3_t_5/` gồm `summary.json`, `per_scenario.csv`, và từng file JSON scenario tạo ra. Không chạy lại cùng cấu hình trừ khi dùng `--replace-report` để chỉ ghi đè đúng thư mục báo cáo Bài 11.

## Cách hiểu kết quả

- `cpSatStatus=OPTIMAL`: đã chứng minh tối ưu theo hàm mục tiêu hiện tại.
- `cpSatStatus=FEASIBLE`: đã có lịch hợp lệ nhưng chưa chứng minh tối ưu.
- `UNKNOWN`: hết giới hạn hoặc chưa tìm được lời giải; **không** gọi là vô nghiệm.
- `fcfsStatus=UNSCHEDULED`: heuristic không xếp hết; **không** gọi là INFEASIBLE.
- `pairedComparableInstances`: **chỉ** khi cả hai có lịch hợp lệ, tránh tính phần trăm cải thiện giả từ các ca bị loại.
- `meanJourneyReductionPercentPaired`: trung bình phần trăm giảm thời gian hành trình trên các cặp có thể so sánh.
- `meanMaxInitialWaitDifferenceFcfsMinusCpSat`: số âm nghĩa là CP-SAT khiến người chờ lâu nhất đợi lâu hơn so với FCFS.
- `p90InitialWaitMinutes`: phân vị P90, tính theo nearest-rank để bảo toàn phút nguyên.
- `cpSatRuntimeSeconds`: thời gian đo tường thực thi solver (bao gồm tạo mô hình), không thể so trực tiếp giữa máy khác nhau.

## Ranh giới nghiên cứu

Tài nguyên và thời gian làm việc giống nhau giữa các mức tải, horizon 540 phút và thời điểm đến trong 45 phút đầu. Khi tăng số bệnh nhân, tải/tài nguyên tăng; hỗn hợp dịch vụ và thời lượng được lấy mẫu độc lập giữa các trường hợp. Mỗi bệnh nhân có 2 bước thuộc ba loại: ENT→nội soi, nội soi→ENT, xét nghiệm→ENT sau khi có kết quả.

Để lập luận mạnh hơn trong khóa luận sau Bài 11, cần: 1) số lượng repetition lớn hơn, 2) nhiều chế độ tài nguyên và giờ đến, 3) đo thời gian tính và trường hợp timeout, 4) hàm mục tiêu xem xét tính công bằng/ưu tiên và 5) chạy trên dữ liệu đã được kiểm chứng nghiệp vụ (nếu có). Không sử dụng các xác suất ML để ghi đè lịch đã xác nhận hoặc tự động bỏ bệnh nhân.

`objective = 100 * SUM(finish_patient - arrival_patient) + SUM(start_step - arrival_patient)` — đúng như Bài 9/10.
