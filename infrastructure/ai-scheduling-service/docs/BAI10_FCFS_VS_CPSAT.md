# SHMS AI — Bài 10: So sánh FCFS và CP-SAT (research-only)

## Điều kiện

- Project đang có đầy đủ Bài 9, trong đó có `src/shms_ai_optimization/journey.py` và `scenarios/journey/*.json`.
- Đã chạy script `17_optimize_journey.py` cho `BASIC_5`, `CONTENTION_6`, `RESULT_GATE_3`, nên ba báo cáo `data/reports/optimization/*.json` tồn tại.
- Bản vá Bài 10 bổ sung `src/shms_ai_optimization/fcfs.py`, `scripts/18_compare_fcfs_cpsat.py`, `tests/test_fcfs_comparison.py`.

## Chạy

Từ thư mục `ai-scheduling-service`, PowerShell:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe scripts/18_compare_fcfs_cpsat.py --scenario ALL
```

Nếu cần chạy lại báo cáo đã có:

```powershell
.\.venv\Scripts\python.exe scripts/18_compare_fcfs_cpsat.py --scenario ALL --replace-report
```

Chương trình chỉ **đọc** scenarios, báo cáo CP-SAT và chỉ **ghi** báo cáo so sánh vào `data/reports/comparison/`. Không truy cập MongoDB hay thay đổi artifact đã train.

## FCFS được định nghĩa như thế nào?

Đây là **heuristic FCFS ở cấp từng bước khám**. Mỗi phút, các bước sẵn sàng thực hiện (đã đến bệnh nhân, các phụ thuộc và thời gian chờ kết quả đã hoàn thành) xếp hàng theo:

1. Thời điểm bước trở nên sẵn sàng (`readyAt`).
2. Thời điểm bệnh nhân đến (`arriveAtMinute`).
3. Thứ tự bệnh nhân, bước trong file scenario.

FCFS cấp tài nguyên hợp lệ đầu tiên có thể phục vụ **ngay tại thời điểm xét**, không dự đoán tương lai, không xếp lại các bước đã chốt. Bước không được phục vụ do bác sĩ/phòng/máy bận sẽ đợi tới phút kế tiếp. Mỗi bước cần chiếm đồng thời primary resource và tất cả `requiredResourceIds`. Mỗi bệnh nhân chỉ có tối đa một bước đang thực hiện. Thuật toán không vi phạm phụ thuộc, thời gian chờ kết quả, cửa sổ hoạt động và công suất tài nguyên.

Cách định nghĩa này không phải duy nhất cho FCFS, không bảo đảm luôn tìm được lịch dù CP-SAT có thể tìm thấy. `UNSCHEDULED` của heuristic **không** chứng minh bài toán `INFEASIBLE`.

## So sánh cùng hàm mục tiêu Bài 9

```text
objective = 100 * SUM(finish_patient - arrival_patient)
            + SUM(start_step - arrival_patient)
```

Đây là hàm mục tiêu được xác minh từ `journey.py` của Bài 9. `makespan` và công bằng **chỉ là chỉ số báo cáo**, không phải thành phần được tối ưu trực tiếp.

`improvementsFcfsMinusCpSat` là FCFS trừ CP-SAT; số dương ở thời gian/chi phí nghĩa là CP-SAT thấp hơn FCFS. Các báo cáo chứa lịch FCFS đầy đủ để kiểm tra.

Không được lấy 3 kịch bản mô phỏng làm bằng chứng về hiệu quả ở bệnh viện thật. Khi nghiên cứu mở rộng, dùng nhiều kịch bản cùng loại/seed, đo hiệu năng và độ ổn định, thêm tiêu chí công bằng, ca khẩn, lịch đã xác nhận, chính sách bệnh viện và dữ liệu vận hành thực.
