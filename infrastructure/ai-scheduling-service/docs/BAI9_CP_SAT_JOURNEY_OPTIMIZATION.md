# SHMS AI — Bài 9: Tối ưu hành trình khám đa dịch vụ (demo độc lập)

## 1. Phạm vi và lý do triển khai

Bài 8 đã xây mô hình dự báo nhu cầu theo **chuyên khoa – giờ hẹn** từ các lịch đã biết tại 18:00 ngày hôm trước. Kết quả Validation của `demo_002`:

| Mô hình | MAE | RMSE | Bias dự báo trừ thực tế |
|---|---:|---:|---:|
| Dummy mean | 0.91229 | 1.15467 | 0 |
| Known bookings as-of | **0.50000** | 0.81138 | **+0.50000** |
| Ridge | 0.53872 | 0.62770 | +0.00647 |
| Random Forest | 0.51481 | **0.61674** | +0.00441 |

Mô hình được code Bài 8 chọn theo MAE là `known_bookings_asof` (không phải mô hình ML). Nó có bias dương và không tự động trở thành quy tắc phân bổ nguồn lực tối ưu.

**Bài 9 là bộ tối ưu riêng cho các kịch bản mô phỏng**, không đọc database SHMS, không đụng tới lịch hẹn thật, và **chưa nạp kết quả ML**. Tách riêng để kiểm định chính xác từng ràng buộc trước khi kết nối với S2.

## 2. Cấu trúc file

- `requirements-optimization.txt`: OR-Tools CP-SAT.
- `src/shms_ai_optimization/journey.py`: validator, model CP-SAT, kiểm chứng hậu nghiệm.
- `scripts/17_optimize_journey.py`: lệnh CLI, xuất báo cáo JSON.
- `scenarios/journey/*.json`: bộ kịch bản demo độc lập.
- `tests/test_journey_optimization.py`: test validation và CP-SAT.

Sao chép các file vào **thư mục gốc `ai-scheduling-service` đang dùng**. Không thay thế `src/shms_ai_demo` hoặc `src/shms_ai_training`. Thêm `src/shms_ai_optimization` ngang hàng với 2 package đó.

## 3. Chạy trên Windows PowerShell

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-optimization.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe scripts/17_optimize_journey.py --scenario BASIC_5
.\.venv\Scripts\python.exe scripts/17_optimize_journey.py --scenario CONTENTION_6
.\.venv\Scripts\python.exe scripts/17_optimize_journey.py --scenario RESULT_GATE_3
.\.venv\Scripts\python.exe scripts/17_optimize_journey.py --scenario INFEASIBLE_WINDOW
```

Các báo cáo được ghi vào `data/reports/optimization/<scenario>.json`. Nếu chạy lại cùng kịch bản, phải thêm `--replace-report`, chỉ ghi đè **báo cáo phái sinh**; không ghi đè `data/raw`, `data/processed`, `artifacts`, MongoDB.

Đầu ra `OPTIMAL`: chứng minh phương án tốt nhất theo **hàm mục tiêu của mô hình hiện tại**. `FEASIBLE`: đã tìm được phương án thỏa ràng buộc, chưa chứng minh tối ưu. `INFEASIBLE`: không có lịch hợp lệ theo bộ ràng buộc và giới hạn hiện tại. `UNKNOWN`: hết giới hạn tìm kiếm hoặc chưa đủ kết luận.

## 4. Ý nghĩa hợp đồng dữ liệu kịch bản

Một file JSON bao gồm:

- `scenarioId`, `anchorLocal` (thời điểm gốc có UTC offset), `horizonMinutes` (0–1440 phút).
- `resources[]`: mỗi tài nguyên (bác sĩ, phòng khám, máy, khu CLS) và các `windows` **không giao nhau** (phút kể từ `anchorLocal`).
- `patients[]`: bệnh nhân **giả** với `arriveAtMinute`, danh sách `steps`.
- Mỗi `step`: `serviceCode`, `durationMinutes`, `allowedResourceIds` (chọn đúng **một** nguồn lực ứng viên, ví dụ một trong hai bác sĩ), `requiredResourceIds` tùy chọn (các nguồn lực **bắt buộc dùng đồng thời**, ví dụ phòng khám), `dependsOn` (các bước phải xong trước), `resultLagMinutes` (thời gian chờ trả kết quả **sau khi bước này kết thúc**, được áp dụng khi có bước phụ thuộc).

Ví dụ: xét nghiệm 15 phút, `resultLagMinutes=45`, sau đó bác sĩ đọc kết quả. Bước đọc kết quả chỉ được bắt đầu **sau ít nhất 60 phút từ lúc xét nghiệm bắt đầu**. Khoảng 45 phút chờ kết quả *không chiếm chỗ máy xét nghiệm* trong bản demo (máy chỉ bị chiếm 15 phút).

**Các ràng buộc cứng**:

1. Bước khám không bắt đầu trước thời gian bệnh nhân sẵn sàng.
2. Mỗi bước gắn đúng 1 tài nguyên ứng viên, và tất cả tài nguyên bắt buộc (nếu có) đều sẵn sàng **đồng thời**.
3. Không trùng thời gian dùng bất kỳ bác sĩ, phòng hay thiết bị nào; không để một bệnh nhân làm hai bước cùng lúc.
4. Bước phụ thuộc chỉ bắt đầu sau bước trước kết thúc cộng `resultLagMinutes` của bước trước.
5. Mọi bước phải nằm trọn trong lịch khả dụng của tài nguyên; không tự bỏ bệnh nhân để giải bài toán.

Hàm mục tiêu nghiên cứu: `100 × tổng thời gian từ đến tới kết thúc hành trình + tổng(start_step – arrival)`. Đây là **hàm mục tiêu demo**, chưa được thầy duyệt, không tối ưu chi phí, phân phối công bằng, ưu tiên cấp cứu hay nguồn lực có thể thay đổi theo thời gian.

## 5. Kịch bản mẫu

- `BASIC_5`: năm bệnh nhân, bác sĩ, phòng, lab và tái khám sau kết quả.
- `CONTENTION_6`: sáu bệnh nhân cạnh tranh bác sĩ, phòng chung, máy nội soi và phòng lab; bác sĩ B có quãng thời gian không làm việc (90–100 phút).
- `RESULT_GATE_3`: ba hành trình có bước chờ kết quả CLS 30–45 phút trước khi khám lại.
- `INFEASIBLE_WINDOW`: thủ thuật 40 phút nhưng máy chỉ có 15 phút — kỳ vọng `INFEASIBLE`, **không âm thầm giảm thời lượng hoặc bỏ bước**.

## 6. Giới hạn và an toàn tích hợp

- **Không** phải hệ thống khám bệnh vận hành thật. Không kết nối MongoDB, không tạo hoặc sửa `appointments`, `visits`, `appointment_slots` S2.
- Thời lượng đầu vào đang là các **giá trị giả định trong JSON**, chưa tự động lấy từ `model.joblib`; dữ liệu No-Show và Demand không dùng để quyết định xóa hoặc cấp phát lại lịch đã xác nhận.
- Chưa mô hình hóa chuyên môn/giấy phép hành nghề, chống chỉ định, bác sĩ được phân công cho lịch có sẵn, ưu tiên cấp cứu, thiết bị vệ sinh/chuẩn bị, hàng đợi phát sinh theo thời gian, đặt lại lịch, nghỉ đột xuất, bất định thời lượng, giao dịch/khóa đồng thời của S2.
- Số phút chỉ là **offset kể từ `anchorLocal`**; chưa có UI xác nhận lịch hoặc định dạng thời gian hiển thị tại cơ sở.
- Quy tắc phụ thuộc được khai báo **thủ công và cần chuyên gia nghiệp vụ duyệt**. Không tự suy diễn tính hợp lệ y khoa hay thay đổi trình tự thủ thuật của bác sĩ.
- Nếu bước có nhiều tài nguyên ứng viên, mô hình chọn một, và vẫn phải có tất cả `requiredResourceIds` ở cùng thời điểm. Không tự gắn kỹ thuật viên khi JSON chưa mô tả.
- Phải kiểm tra input, lưu giải thích, nhận phê duyệt của S2 trước khi ghi lịch khi tích hợp thực tế. Cần thiết kế độ bền giao dịch và kiểm tra chỗ trống lần hai để tránh đặt trùng khi có request đồng thời.

## 7. Tiếp theo sau khi chạy xong

1. Đối chiếu đầu ra với 4 kịch bản có/không khả thi và mọi xung đột tài nguyên.
2. Bổ sung baseline FIFO/heuristic để so sánh thời gian chờ và thời gian hoàn tất hành trình với CP-SAT trên **cùng tập kịch bản**.
3. Thiết kế adapter lấy duration có kiểm soát từ Bài 7 (fallback/upper-bound), xem Demand Bài 8 là **thông tin công suất**, không cam kết chính xác số bệnh nhân đến.
4. Thiết kế API FastAPI nhận yêu cầu lập kế hoạch từ S2 theo hợp đồng dữ liệu được duyệt, trả phương án *đề xuất*, chưa commit lịch.
5. Chỉ sau đó mới làm bài toán thực tế có định mức phòng/máy, quy tắc bác sĩ/chuyên khoa và đánh giá nhiều kịch bản (khả thi, chậm, sự cố, quá tải).

**Công cụ kiểm thử:** môi trường tạo patch hiện không có package `ortools` và không thể tải qua mạng, vì vậy chỉ xác thực cú pháp và test validator ở đây; test solver CP-SAT được đặt trong test suite và sẽ chạy sau khi cài `requirements-optimization.txt` trên Windows. KHÔNG nên tuyên bố đã kiểm chứng tối ưu CP-SAT trước khi người dùng gửi kết quả chạy thực tế.
