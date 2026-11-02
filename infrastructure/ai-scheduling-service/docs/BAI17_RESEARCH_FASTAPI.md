# Bài 17 — Research-only FastAPI (SHMS AI Scheduling)

## Mục tiêu

Gói một phần chức năng đã kiểm thử của Bài 9–16B thành HTTP API nội bộ **chỉ dành cho dữ liệu giả lập**: kiểm tra kịch bản, xếp lịch FCFS/CP-SAT, tạo Recovery Advisory. Không chuyển sang vận hành S2 ở Bài 17. API không có database client, không xác nhận/cập nhật appointment, slot, visit, queue hay tài khoản.

**Quan trọng:** Bài 17 chưa có xác thực S2→AI, quản lý quyền, nguồn dữ liệu real-time, kiểm soát phiên bản lịch, tránh xung đột cập nhật đồng thời hay cơ chế phê duyệt ngoại lệ. Đừng mở cổng mạng ra Internet/LAN. Chạy chỉ trên `127.0.0.1` và dữ liệu demo. Các mã `P01`/`R1` trong JSON là định danh giả lập, không đưa hồ sơ bệnh nhân thật vào.

## File thêm mới

- `src/shms_ai_api/__init__.py`
- `src/shms_ai_api/app.py`
- `scripts/26_run_research_api.py`
- `scripts/27_smoke_research_api.py`
- `tests/test_research_api.py`
- `requirements-api.txt`
- `docs/BAI17_RESEARCH_FASTAPI.md`

Không ghi đè bất kỳ file nào từ Bài 1–16B.

## Cài đặt (PowerShell tại thư mục ai-scheduling-service)

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-api.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Các bài trước vẫn phải tồn tại: `shms_ai_optimization/journey.py` (bản có `max_initial_wait_minutes` từ Bài 12), `fcfs.py`, `recovery_advice.py`, `benchmark.py`.

Terminal 1:

```powershell
$env:SHMS_AI_RESEARCH_API_ENABLED = "1"
.\.venv\Scripts\python.exe scripts/26_run_research_api.py --port 8017
```

Terminal 2:

```powershell
.\.venv\Scripts\python.exe scripts/27_smoke_research_api.py --port 8017 --cp-sat
```

Lệnh trên sử dụng scenario do `make_stress_scenario(patients=6, repetition=1)` sinh ra, không tải từ DB.

- `http://127.0.0.1:8017/docs` — Swagger dành cho demo.
- `GET /health/live` — kiểm tra process sống.
- `GET /health/ready` — trả `READY` chỉ khi opt-in và OR-Tools importable.
- `POST /v1/research/scenarios/validate` — xác nhận kịch bản demo.
- `POST /v1/research/schedules/solve` — chạy `FCFS` hoặc `CP_SAT` (giới hạn 0.1–10 s mỗi lần giải).
- `POST /v1/research/recovery/advice` — nhận **báo cáo Bài 16A** (không phải output Bài 16B), đưa ra phương án để người có thẩm quyền xem xét.

### Example payload: /v1/research/schedules/solve

```json
{
  "acknowledgeSyntheticOnly": true,
  "method": "CP_SAT",
  "maxSeconds": 3,
  "maxInitialWaitMinutes": 40,
  "scenario": {
    "scenarioId": "B17_EXAMPLE_1",
    "anchorLocal": "2026-10-21T08:00:00+07:00",
    "horizonMinutes": 120,
    "resources": [
      {"id": "R1", "kind": "ROOM", "windows": [{"start": 0, "end": 120}]}
    ],
    "patients": [
      {"id": "P01", "arriveAtMinute": 0,
       "steps": [{"id": "exam", "serviceCode": "EXAM", "durationMinutes": 15,
                  "allowedResourceIds": ["R1"]}]}
    ]
  }
}
```

- Với `method: "FCFS"`, bỏ `maxInitialWaitMinutes` (FCFS không tối ưu theo cap).
- `acknowledgeSyntheticOnly: true` bắt buộc.
- Trạng thái solver `FEASIBLE`, `OPTIMAL`, `INFEASIBLE`, `UNKNOWN` được trả nguyên vẹn. `UNKNOWN` tuyệt đối không được coi là vô nghiệm.
- `maxInitialWaitMinutes` là cấu hình thí nghiệm nhập rõ, không tự suy ra hoặc tự thay đổi chính sách.
- API từ chối các trường ngoài schema demo, giới hạn JSON request 256 KiB và tắt endpoint nếu chưa thiết lập biến môi trường.
- Kết quả chứa `syntheticDemoOnly: true`, `productionReady: false`, `writesS2: false`.

## Ranh giới ứng dụng

Bài 17 chỉ trả **đề xuất**. S2 Scheduling trong kiến trúc thực tế cần chủ động lấy snapshot hợp lệ của slot/doctor/room/service/timezone, xác thực và phân quyền, bảo vệ lịch hẹn đã xác nhận, đánh dấu bản dữ liệu, kiểm tra lại tính khả thi khi ghi, kiểm soát race conditions và audit trước khi thay đổi. Đây là việc của các bước **sau** Bài 17; chưa cấu hình mạng liên service hoặc gọi MongoDB.

Không trả lời rằng hệ thống production-ready chỉ vì Swagger đã chạy. Không tự đặt lịch, không tự nới giới hạn chờ, không dùng điểm no-show để hủy lịch bệnh nhân. Tránh tải model `joblib` từ yêu cầu HTTP; dự đoán ML Bài 13 chưa được expose vì còn dùng đặc trưng thời điểm đến/performedAt proxy.

## Checklist kiểm thử

1. Chạy toàn bộ Unit Tests `OK`.
2. `smoke_research_api.py` hiển thị `validate=true`, `fcfsStatus=FEASIBLE` và CP-SAT `OPTIMAL`/`FEASIBLE` với OR-Tools.
3. Chưa thiết lập `SHMS_AI_RESEARCH_API_ENABLED=1` thì script startup từ chối khởi động.
4. Không có trường hợp nào kết quả HTTP tự thay đổi MongoDB/S2.
5. Không gửi dữ liệu bệnh nhân thật vào Swagger hay ví dụ code.
