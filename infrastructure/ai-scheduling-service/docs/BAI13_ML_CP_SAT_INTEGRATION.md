# Bài 13 — Regression Models → CP-SAT (research-only bridge)

## Phạm vi

Bài 13 sử dụng hai artifact đã tạo ở Bài 7:

- `artifacts/regression/demo_002_experiment_v1/examination_duration/{model.joblib,metrics.json}`;
- `artifacts/regression/demo_002_experiment_v1/result_release/{model.joblib,metrics.json}`.

Không huấn luyện lại model. Không thay đổi file trong Bài 9–12; thêm `src/shms_ai_integration/` và hai script mới. Không kết nối MongoDB, không đặt/hủy/sửa lịch S2. Kết quả chỉ phục vụ nghiên cứu trên dữ liệu **synthetic**.

**Giới hạn thời điểm dự đoán:** model examination_duration học từ mốc `arrival_at_utc`, model result_release học từ `performed_at_utc`. Không có bằng chứng rằng chúng dự đoán được chính xác ngay lúc tạo lịch hẹn. Demo dùng *planned arrival* làm proxy, có đánh dấu rõ trong audit; với CLS, chỉ cho phép dùng thời điểm kết thúc CLS trong lịch FCFS làm proxy `performedAt` khi bật cờ riêng. Không nên dùng proxy này cho quyết định vận hành.

## 1. Ghép patch

Giải nén vào gốc `ai-scheduling-service`, giữ nguyên `journey.py`, `benchmark.py`, `fcfs.py`, `regression.py` và mọi artifact hiện có.

## 2. Kiểm tra danh mục thật của model

```powershell
.\.venv\Scripts\python.exe scripts/21_inspect_regression_artifacts.py --snapshot demo_002
```

Quan sát `fittedCategories.priority_class` và `fittedCategories.service_code`: code Bài 9/11 dùng `ENT_EXAM`, `BLOOD_TEST`, nhưng nhãn ở bộ train có tiền tố `DEMO_`. **Không tự động đổi tên:** cung cấp ánh xạ *chủ động* trong `docs/B13_SERVICE_MAP.example.json`. Ví dụ đã kiểm chứng từ dữ liệu trước đó: `ENT_EXAM` → `DEMO_ENT_EXAM`. Nếu danh mục không trùng, chương trình fallback và nêu lý do.

## 3. Chạy Unit Tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

## 4. Demo cơ bản (không giả định ưu tiên nếu chưa được cho phép)

```powershell
.\.venv\Scripts\python.exe scripts/22_run_ml_cpsat_demo.py --snapshot demo_002 --patients 6 --repetition 1 --max-seconds 5 --output-tag no_priority
```

Thiếu `priority_class` trong kịch bản nên model Examination Duration sẽ fallback. Đó là hành vi **đúng**, không phải lỗi. Mục đích là kiểm tra gắn model theo schema và provenance.

## 5. Demo với giả định ưu tiên rõ ràng (research-only)

Chọn một giá trị priority quan sát được trong output script 21, truyền vào ví dụ:

```powershell
.\.venv\Scripts\python.exe scripts/22_run_ml_cpsat_demo.py --snapshot demo_002 --patients 6 --repetition 1 --max-seconds 5 --research-use-first-priority --duration-buffer 5 --fair-slack 15 --output-tag exam_proxy
```

`--research-use-first-priority` **không chứng minh bệnh nhân có mức ưu tiên đó**. Nó chọn một category đã được model học để kiểm tra đường ống kỹ thuật. Dùng `--priority-proxy` nếu đã biết rõ giá trị quan sát từ `21_inspect...`.

Đối với CLS, cần đọc `fittedCategories.service_code` của `result_release` và tự thêm ánh xạ có cùng ngữ nghĩa vào `docs/B13_SERVICE_MAP.example.json`, chẳng hạn chỉ thêm `BLOOD_TEST` khi category tương ứng **thực sự tồn tại**. Sau đó mới thử `--enable-cls-proxy --result-buffer 20 --output-tag cls_proxy`. Cờ này dùng thời điểm *FCFS step end* làm thay thế cho `performedAt`, có thể không đúng về mặt lâm sàng; chưa được dùng để đặt lịch thực.

## 6. Đọc báo cáo

Đầu ra được ghi tại:

`data/reports/ml_cpsat/demo_002_B11_L06_R01_<output-tag>.json`

- `selectedRegressors`: model thật từ Bài 7, không tái train.
- `sourceCoverage`: số trường dùng model và fallback.
- `provenance.changes`: mỗi giá trị thay đổi, feature, lý do fallback.
- `cpSatOriginalInput`, `cpSatMlAssistedInput`: trạng thái và metrics **trên hai tập thời lượng khác nhau**.
- `fixedStartAgainstOriginalSyntheticDurations`: kiểm tra what-if nếu thực hiện theo lịch bắt đầu cố định nhưng thời lượng thực là thời lượng kịch bản gốc. `anyViolation=true` chứng tỏ kế hoạch ước lượng có nguy cơ xung đột; `false` **không chứng minh an toàn thực tế**.

**Không trừ trực tiếp hai giá trị objective và gọi là phần trăm tối ưu của ML**, vì dữ liệu về duration/lag đã thay đổi. Thí nghiệm đúng sau này cần cùng actual duration, cùng dispatch/reschedule policy và nhiều seed khác nhau.

## 7. Những việc còn thiếu trước khi tích hợp FastAPI/S2

1. Ánh xạ dịch vụ và loại tài nguyên từ S2 với model đã huấn luyện, có version và kiểm tra quyền truy cập.
2. Feature tại mốc dự đoán thực tế: arrival_at và performed_at đã được ghi nhận, không thay bằng giá trị tương lai; hỗ trợ re-optimization khi trạng thái thay đổi.
3. Hiệu chỉnh độ không chắc chắn và policy về giới hạn chờ/tài nguyên do cơ sở chấp thuận; chỉ dự báo có thể dùng để xếp thứ tự đề xuất, không override lịch đã xác nhận.
4. Đánh giá out-of-sample bằng dữ liệu và khối lượng công việc chưa dùng để chọn model, so sánh dynamic actual execution thay vì objective của dữ liệu đã thay đổi.
5. Mọi `joblib.load()` chỉ đọc artifact do chính project tạo trong môi trường tin cậy (định dạng pickle có thể thực thi mã khi load).

`syntheticDemoOnly: true`, `productionReady: false` phải duy trì.
