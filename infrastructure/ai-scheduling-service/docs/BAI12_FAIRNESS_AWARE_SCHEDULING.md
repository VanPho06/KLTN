# Bài 12 — Fairness-Aware CP-SAT Scheduling

## Dữ liệu đầu vào

Dùng `make_stress_scenario` của Bài 11 nên mỗi phương pháp trong **cùng một instance** có cùng bệnh nhân, số bước, quan hệ phụ thuộc, tài nguyên và cửa sổ hoạt động. Dữ liệu hoàn toàn giả lập; không đọc/ghi MongoDB hay S2 Scheduling, không lấy dự đoán từ model đã huấn luyện.

## 1. Vấn đề Bài 11

CP-SAT Bài 9 tối thiểu hóa:

`100 * sum(patient.finish - patient.arrival) + sum(step.start - patient.arrival)`

Hàm này không áp đặt giới hạn thời gian chờ ban đầu của từng bệnh nhân. Một vài lịch có tổng hành trình tốt hơn FCFS nhưng chờ ban đầu lớn nhất rất cao. Các chỉ số `nonServiceMinutes` bao gồm thời gian chờ kết quả xét nghiệm, không có nghĩa toàn bộ đều là chờ xếp hàng.

## 2. Thiết kế ràng buộc

- `first_start[p] = min(start[p,step] for step in patient.steps)`.
- `initial_wait[p] = first_start[p] - arrive[p]`.
- `initial_wait[p] <= cap` cho **tất cả** bệnh nhân, được ràng buộc trực tiếp trong mô hình CP-SAT (không phải lọc lời giải sau khi solver chạy).
- Cách đặt cap nghiên cứu: `cap = max_initial_wait(FCFS) + slack`.
- `fair_0`: slack = 0 phút.
- `fair_15`: slack = 15 phút.
- `original`: không có cap, giữ nguyên hàm mục tiêu Bài 9.
- `fcfs`: greedy step-ready FCFS Bài 10.

Các biến có kết thúc bước khám, mốc kết quả CLS, no-overlap bệnh nhân/tài nguyên và availability windows **không thay đổi**. Mục tiêu CP-SAT vẫn nguyên để đánh giá chi phí của ràng buộc công bằng một cách công bằng. Đây **chưa phải** objective kết hợp alpha/beta (có thể nghiên cứu sau).

### Phạm vi fairness

Fair-0 chỉ đảm bảo **thời gian chờ ban đầu lớn nhất** của CP-SAT không lớn hơn thời gian chờ ban đầu lớn nhất của FCFS trên instance đó. **Không** đảm bảo mỗi bệnh nhân được bắt đầu sớm hơn so với lịch FCFS, không giới hạn thời gian chờ giữa các bước và không đảm bảo cap phù hợp với chính sách khám bệnh thật. Báo cáo còn tính số bệnh nhân chờ lâu hơn FCFS.

Nếu FCFS không thể hoàn tất lịch, không thể suy ra cap đối chứng; các biến thể fair được `SKIPPED`. Nếu solver trả `UNKNOWN` trong giới hạn thời gian, **không** được kết luận bài toán vô nghiệm; `FEASIBLE` là tìm được lịch nhưng chưa chứng minh tối ưu. Mọi tỉ lệ cải thiện chỉ tính từ các cặp lịch khả thi.

## 3. Cài đặt

Không cần thư viện mới ngoài các bài trước (`ortools`). Giải nén và chép file theo đúng vị trí trong project `ai-scheduling-service`. File duy nhất thay thế là `src/shms_ai_optimization/journey.py` (nên backup bản đang sử dụng trước khi thay). Signature cũ vẫn giữ được: `optimize_journey(scenario, max_seconds=...)`. Tham số mới tùy chọn `max_initial_wait_minutes=None`.

```powershell
# Trong ai-scheduling-service
Copy-Item .\src\shms_ai_optimization\journey.py .\src\shms_ai_optimization\journey.before_bai12.py
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe scripts/20_benchmark_fairness.py --loads 6,12 --repetitions 1 --max-seconds 3
.\.venv\Scripts\python.exe scripts/20_benchmark_fairness.py --loads 6,12,18 --repetitions 3 --max-seconds 5
```

Nếu đã tạo đúng báo cáo tham số và muốn chạy lại (có thể ghi đè báo cáo Bài 12, không động tới Bài 9–11), thêm `--replace-report`.

**Chi phí thời gian**: mỗi instance chạy `original`, `fair_0` và `fair_15` riêng, mỗi lần tối đa `max-seconds` theo thiết lập. Bản đầy đủ 9 instance × 3 lượt solve × 5 giây có thể mất tới khoảng 135 giây cộng overhead; các lần giải nhỏ có thể nhanh hơn.

## 4. Đầu ra

`data/reports/fairness/seed_.../summary.json`

`data/reports/fairness/seed_.../per_scenario.csv`: 1 hàng cho mỗi biến thể trong mỗi instance, có trạng thái, thời gian chạy, hành trình, P90 / Max / Mean initial wait, makespan, số bệnh nhân chờ lâu hơn FCFS.

`data/reports/fairness/seed_.../B11_Lxx_Rxx.json`: lưu scenario gốc và thống kê các biến thể, có SHA-256 scenario giúp truy vết.

### Cách đọc kết quả

1. Trước hết kiểm tra `status` (`OPTIMAL`, `FEASIBLE`, `UNKNOWN`, `INFEASIBLE`, `SKIPPED`) và `comparable`.
2. So sánh tỷ lệ giảm tổng hành trình so với FCFS ở mỗi biến thể.
3. Kiểm tra `maxInitialWaitMinutes` và `patientsWaitLongerThanFcfs`.
4. Đừng so sánh 2 instance khác khối lượng công việc để kết luận công bằng tuyệt đối.
5. Kiểm tra runtime, trạng thái chứng minh tối ưu; chạy thêm nhiều seed/tải và các cap độc lập FCFS nếu nghiên cứu tiếp.

## 5. Giới hạn

- Dữ liệu giả, thời lượng và result lag giả định. Không phải quy định y tế hay công cụ đặt lịch bệnh viện.
- Chưa có chính sách lâm sàng duyệt cap, chưa có tối ưu theo mức độ ưu tiên và khoảng chờ giữa các bước.
- FCFS là greedy theo bước sẵn sàng, không nhất thiết là FIFO theo toàn bộ bệnh nhân.
- Bước sau cần kiểm thử nhiều seed, giới hạn chờ theo cơ sở, mục tiêu đa tiêu chí và tích hợp qua giao diện đọc-only trước khi đưa sang S2.
