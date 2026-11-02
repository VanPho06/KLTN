# Bài 8 — Dự báo nhu cầu đến khám theo chuyên khoa / giờ hẹn

## Bối cảnh / bài toán
- Nguồn chỉ là **dữ liệu giả lập** `data/raw/demo_002`. Không dùng MongoDB thật.
- **Thời điểm dự đoán:** 18:00 ngày địa phương liền trước ngày khám (`Asia/Ho_Chi_Minh`).
- **Đơn vị dự đoán:** `(ngày khám, chuyên khoa, giờ bắt đầu lịch hẹn)`; ví dụ `2026-06-03 / GENERAL / 09:00`.
- **Nhãn:** số cuộc hẹn ngoại trú **có visit / check-in** được xếp trong giờ dự kiến đó; **không** phải số bệnh nhân vật lý đi qua quầy trong chính khung giờ đó. **Không** bao gồm walk-in, không bao gồm telehealth, không bao gồm thời gian chiếm dụng máy CLS.
- **Known bookings:** số lịch được tạo **không muộn hơn 18:00 ngày trước đó** (`appointment.createdAt <= cutoff`); không dùng status sau thời điểm cutoff để làm feature.
- Các dòng 0 vẫn được tạo từ **lịch công suất `appointment_slots`**. `appointment_slots.status` và `reservedCount` không được dùng làm feature vì có thể phản ánh tương lai.
- `historical_avg_last5`, `last_observed_same_hour`: chỉ được tính từ **ngày kết thúc trước ngày dự đoán**. Đối với dữ liệu thực, cần có log mốc kết thúc và tính khả dụng tại thời điểm dự đoán thay vì giả định tất cả ngày trước đã kết thúc.
- Ngày có cuộc hẹn `CONFIRMED` hoặc chưa có kết quả không được gắn nhãn 0; các ngày tại/sau ngày export cũng được loại.

## Cài đặt (Windows PowerShell trong ai-scheduling-service)

Giải nén patch sao cho các thư mục `src/shms_ai_training`, `scripts`, `tests`, `docs` nằm **ngang cấp** với các file hiện tại. Không chép nhầm `src/src`.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-demand.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe scripts/15_build_hourly_demand.py --snapshot demo_002
.\.venv\Scripts\python.exe scripts/16_train_hourly_demand.py --snapshot demo_002
```

Script mới tự thêm `src` vào `sys.path`, nên không cần cài lại `PYTHONPATH`.

## Đường dẫn đầu ra (không ghi đè)

```
data/processed/demo_002/hourly_demand_features.parquet
data/processed/demo_002/demand_lineage.json
artifacts/demand/demo_002_experiment_v1/model.joblib
artifacts/demand/demo_002_experiment_v1/metrics.json
```

Nếu các tệp / thư mục đầu ra đã tồn tại, script **dừng thay vì ghi đè**. Không đổi tên snapshot raw tùy tiện. Không xóa file cũ nếu muốn giữ khả năng truy vết thí nghiệm.

## Phương pháp

- Tách Train / Validation / Test theo **ngày khám thực tế** (không xáo trộn ngẫu nhiên).
- Mô hình tham chiếu: `dummy_mean`, `known_bookings_asof`.
- Mô hình học: `ridge`, `random_forest`.
- Chọn bằng **MAE trên Validation**; Test chỉ dùng đánh giá mô hình đã chọn.
- MAE/RMSE đo **số bệnh nhân mỗi ô giờ + chuyên khoa**. WAPE được báo cáo khi tổng lượt đến >0; bias thể hiện khuynh hướng dự báo thừa/thiếu.
- Dự báo âm được **chặn về 0** trước khi tính metric; không tự động làm tròn hoặc đặt vượt công suất phòng.
- Với dữ liệu giả đơn giản, baseline có thể tốt hơn ML; ghi lại trung thực.

## Giới hạn nghiên cứu

1. Chỉ có 1 cơ sở và 2 chuyên khoa có khám, thiếu dữ liệu walk-in và tải thiết bị.
2. Không dự báo nhu cầu đặt lịch từ người dùng chưa hẹn; đây là **dự báo lượt đến theo giờ hẹn** dựa trên lịch đã biết trước cutoff.
3. Biến động sinh từ mô phỏng; độ chính xác không suy rộng được sang bệnh viện thật.
4. Feature lịch sử đòi hỏi log trạng thái/visit có timestamp khi áp dụng trên production.
5. Tập Test của phiên bản v1 không được dùng điều chỉnh tiếp; muốn nghiên cứu sâu phải có snapshot/tập đánh giá mới.
6. Dự báo chỉ là đầu vào tham khảo cho mô hình tối ưu; không được dùng tự động hủy hoặc overbook lịch đã xác nhận.
