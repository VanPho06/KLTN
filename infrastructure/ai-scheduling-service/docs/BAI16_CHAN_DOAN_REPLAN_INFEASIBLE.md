# Bài 16A — Chẩn đoán INFEASIBLE trong Dynamic Rescheduling

**Phạm vi:** bổ sung bằng chứng chẩn đoán cho Bài 15. Không phải hệ thống khôi phục lịch tự động hay production-ready.

## Lý do

Báo cáo `demo_002_B11_L06_R01_dynamic_fair40.json` trước đây ghi nhận ở hệ số 1.30, cả Original và ML-assisted đều thất bại tại `atMinute=61`, `startedSteps=6/12`, `status=INFEASIBLE`, nhưng không lưu **trạng thái ràng buộc tại sự kiện**. Không thể từ log này kết luận bệnh nhân/tài nguyên nào gây ra vô nghiệm.

## File bổ sung/thay thế

- `src/shms_ai_optimization/dynamic.py`: cập nhật từ bản Bài 15, chỉ thêm cờ `diagnose_on_failure=False` và ghi chẩn đoán khi replan có fairness cap thực sự `INFEASIBLE`.
- `src/shms_ai_optimization/recovery.py`: **mới**, thống kê snapshot `frozenStartedSteps`, `pendingSteps`, `occupiedResourcesNow` và chạy một phép thử bỏ ràng buộc chờ trên cùng snapshot.
- `scripts/24_simulate_dynamic_rescheduling.py`: cập nhật để nhận cờ `--diagnose-on-failure`.
- `tests/test_recovery_diagnostics.py`: **mới**, mock-based tests, không cần OR-Tools.

**Sao lưu** trước khi chép đè `dynamic.py` và `24_simulate_dynamic_rescheduling.py`. Không cần ghi đè Bài 9–14.

## Chạy trong PowerShell tại thư mục ai-scheduling-service

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe scripts/24_simulate_dynamic_rescheduling.py --snapshot demo_002 --patients 6 --repetition 1 --max-seconds 5 --research-use-first-priority --duration-buffer 5 --fair-slack 25 --realization-multipliers 1.3 --diagnose-on-failure --output-tag b16_diagnose_fair40
```

**Lưu ý:** khác Bài 15, lệnh chỉ mô phỏng hệ số 1.3 để tiết kiệm thời gian và output-tag mới tránh ghi đè. Khi solver có nhiều thời gian hơn, đường đi trước sự kiện có thể khác. Nếu muốn tái lập sát Bài 15, thay `--max-seconds 5` bằng `3`.

Báo cáo:

```text
data/reports/dynamic_rescheduling/demo_002_B11_L06_R01_b16_diagnose_fair40.json
```

Phần cần gửi cho trợ lý: `realizations[0].methods.original.rolling.replanEvents[-1].failureDiagnosis` và cùng đường dẫn ở `ml_assisted`, hoặc gửi cả JSON.

Đọc nhanh kết quả trong PowerShell:

```powershell
$path = '.\data\reports\dynamic_rescheduling\demo_002_B11_L06_R01_b16_diagnose_fair40.json'
$d = Get-Content $path -Raw | ConvertFrom-Json
foreach ($method in @('original','ml_assisted')) {
  $events = $d.realizations[0].methods.$method.rolling.replanEvents
  Write-Host "=== $method ==="
  $events[-1].failureDiagnosis | ConvertTo-Json -Depth 12
}
```

## Diễn giải phân biệt quan trọng

Khi replan **có cap** được solver chứng minh `INFEASIBLE`, phép chẩn đoán thử tiếp **cùng snapshot** nhưng `max_initial_wait_minutes=None`:

1. `uncappedProbe.status=FEASIBLE|OPTIMAL`: có ít nhất một lịch khả thi nếu không áp cap. Cap có vai trò gây vô nghiệm trên trạng thái đã đóng băng. `witnessPatientsOverFairnessCap` liệt kê các bệnh nhân vượt cap **trong một lịch chứng minh**, không chứng minh họ là nguyên nhân duy nhất, hoặc mức cap tối thiểu phải nâng.
2. `uncappedProbe.status=INFEASIBLE`: bỏ cap vẫn không giải được; có ràng buộc khác hoặc tổ hợp bước đã khóa gây vô nghiệm.
3. `uncappedProbe.status=UNKNOWN`: chưa xác định vì giới hạn solver; không tuyên bố vô nghiệm.

`frozenStartedSteps` và `occupiedResourcesNow` ghi nhận **đầu vào mà solver biết** ở sự kiện, gồm `knownEndMinute` (có thể là ETA đã biết hoặc end dự kiến), không nhất thiết là thời điểm kết thúc thực tế của mọi bước. `pendingSteps[].firstServiceDeadlineMinuteIfUnstarted` chỉ là deadline theo fairness của bệnh nhân chưa bắt đầu; không chứng minh deadline đó khả thi.

## Nguyên tắc an toàn nghiên cứu

- Thử bỏ cap **chỉ là chẩn đoán**. Không tự động nhận lịch uncapped, không thay đổi booking tại S2.
- Không ghi MongoDB, không ghi hệ thống nghiệp vụ.
- Bài 15 dùng ETA thực tế giả lập biết ngay tại lúc trễ; chưa có cảm biến/sự kiện CLS thật.
- Lịch khám đã xác nhận nhưng chưa bắt đầu **chưa có cơ chế bảo vệ** trong bản mô phỏng.
- Báo cáo dùng dữ liệu tổng hợp, không chứng minh hiệu quả bệnh viện thật.

## Hướng mở rộng Bài 16B

Sau khi chẩn đoán được trường hợp cụ thể: (1) tách reason code khỏi solver status, (2) xác minh chính sách chờ do cơ sở khám quy định, (3) sinh các phương án có xét thêm phòng/bác sĩ/khung giờ, (4) chỉ gửi đề xuất tới S2 để con người hoặc policy hợp lệ xét duyệt. Không tự nới cap khi vô nghiệm.
