# Bài 15 — Dynamic Rescheduling (mô phỏng nghiên cứu)

## Mục tiêu

Kiểm tra hiện tượng các lịch đặt cố định Bài 14 có thể vi phạm khi thời lượng khám tăng. Bài 15 là **discrete-event simulator** với CP-SAT tái tối ưu phần chưa bắt đầu khi phát hiện vượt thời gian dự kiến.

- Giữ nguyên bước **đã bắt đầu** (giờ bắt đầu, nhân sự/phòng/máy được chọn). Khi phát hiện quá giờ, bước đang chạy được dự kiến kết thúc theo *ETA mô phỏng đã biết*, không bị dời hoặc phân lại tài nguyên.
- Bước **chưa bắt đầu** được CP-SAT tìm thời điểm mới từ `now` trở đi; giữ nguyên khả năng phục vụ, quan hệ phụ thuộc và chờ kết quả CLS.
- Trong thí nghiệm, **tại đúng thời điểm kết thúc dự kiến** mà công việc chưa xong, trình mô phỏng tiết lộ *đích thời gian hoàn thành thực tế* của bước đó như một ETA chính xác. Đây là giả định **oracle/idealized** của nghiên cứu, **không có trong hệ thống bệnh viện thực**. Không dùng thông tin thời lượng thực tế của các bước tương lai khi giải lại.
- Tăng thời lượng thực hiện nhân `1`, `1.15`, `1.3`; **resultLagMinutes không tăng**; không bật CLS performedAt proxy, không xử lý No-Show, huỷ/đổi slot hoặc bệnh nhân đến trễ trong phiên bản này.
- Chỉ đánh giá khi lịch được xác minh đầy đủ bằng `verify_solution` trên kịch bản chứa toàn bộ thời lượng đã thực hiện. Nếu solver chưa tìm ra lịch, hết số lần sửa, hoặc có công việc vượt cửa sổ, báo lỗi riêng; tuyệt đối không kết luận thành công.

## Yêu cầu

Cài các dependencies trong project Bài 9–14: `ortools`, `scikit-learn`, `joblib`, `pandas`. Dùng `.venv` của Windows đã có. Copy patch vào thư mục gốc `ai-scheduling-service`. **Không ghi đè** `journey.py`, `bridge.py`, `benchmark.py`, `fcfs.py`, model artifact hay Raw/Parquet.

## Chạy thử nhỏ

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v

.\.venv\Scripts\python.exe scripts/24_simulate_dynamic_rescheduling.py --snapshot demo_002 --patients 6 --repetition 1 --max-seconds 3 --research-use-first-priority --duration-buffer 5 --realization-multipliers 1.0,1.15,1.3 --output-tag dynamic_p6_r1
```

Chạy có giới hạn công bằng (có thể **không khả thi** khi phục vụ bị kéo dài):

```powershell
.\.venv\Scripts\python.exe scripts/24_simulate_dynamic_rescheduling.py --snapshot demo_002 --patients 6 --repetition 1 --max-seconds 3 --research-use-first-priority --duration-buffer 5 --fair-slack 25 --realization-multipliers 1.0,1.15,1.3 --output-tag dynamic_fair40
```

Tệp báo cáo: `data/reports/dynamic_rescheduling/demo_002_B11_L06_R01_dynamic_p6_r1.json` (hoặc hậu tố tương ứng).

## Diễn giải

- `fixedStart`: kết quả kiểm tra giữ nguyên mọi giờ bắt đầu như Bài 14.
- `rolling.status == COMPLETE`: lịch mô phỏng đã hoàn thành và vượt qua phép kiểm tra cấu trúc với *thời lượng thực tế giả lập*.
- `replanCount`, `replanEvents`: số lần và lý do giải lại; `changedPendingSteps`: số bước chưa bắt đầu có thay đổi giờ/tài nguyên ở lần đó.
- `stepsMovedVsInitialPlan`: số bước khác so với lịch ban đầu. `patientsDelayedVsInitialStarts` đếm bệnh nhân bắt đầu muộn hơn.
- `REPLAN_INFEASIBLE`: mô hình phụ không có lịch phù hợp với ràng buộc cứng hiện tại. `REPLAN_UNKNOWN`: hết thời gian tìm lời giải, **không chứng minh vô nghiệm**.
- `REALIZED_CONSTRAINT_VIOLATION`: lịch cuối cùng không đáp ứng cửa sổ hoặc thứ tự dù đã cố sửa; **không được tính là thành công**.

## Giới hạn và hướng nghiên cứu

Phiên bản này **không tự ghi SHMS S2**. Chưa khóa các lịch bệnh nhân đã xác nhận trong các slot tương lai, không có lý do chấp thuận thay đổi lịch, không nhận trạng thái realtime, không kiểm tra version/transaction, không bồi hoàn. Chưa dùng phân bố sai số ML để ước lượng robust buffer và không phải hệ thống tái lập lịch production. Kết quả từ mô phỏng *oracle ETA* có thể lạc quan hơn vận hành thực.

Bước tiếp theo: thiết kế API proposal-only, concurrency/version/capacity checks do S2 kiểm soát; thực nghiệm với ETA có sai số và lịch ràng buộc cam kết trước khi tích hợp thực tế.
