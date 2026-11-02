# Bài 6 — Threshold Analysis & Error Analysis (SHMS AI)

## Mục tiêu

Đọc `model.joblib` và `metrics.json` đã tạo ở Bài 5; **không train lại**, **không chỉnh sửa model**, **không seed MongoDB**.

- So sánh ma trận nhầm lẫn giữa ngưỡng mặc định 0.50 và ngưỡng có F2 cao nhất trên Validation.
- Xuất bảng Precision/Recall/F1/F2 cho các ngưỡng từ 0.01 đến 0.99.
- Phân tích top 10% lịch có xác suất vắng hẹn cao nhất (mô tả năng lực xếp hạng, **không** dùng để tự động hủy lịch).
- Vẽ Precision-Recall và reliability diagram (chỉ **đánh giá calibration**, chưa huấn luyện calibrator).

## Chạy bằng PowerShell tại `ai-scheduling-service`

```powershell
.\.venv\Scripts\python.exe scripts/13_analyze_thresholds.py --snapshot demo_002
```

Nếu `ModuleNotFoundError: No module named 'shms_ai_training'`, xác nhận rằng `src/shms_ai_training/noshow.py` có tồn tại. Script 13 đã tự thêm `src` vào `sys.path`.

## Kết quả

```
data/reports/demo_002_threshold_analysis/
├── summary.json
├── threshold_table.csv
├── calibration_bins.csv
├── 01_threshold_metrics.png
├── 02_validation_pr_curve.png
└── 03_validation_calibration.png
```

`data/reports/` đã được bỏ qua bởi `.gitignore` Bài 1. Script không ghi đè thư mục báo cáo đã tồn tại.

## Cách đọc

- **Precision:** TP / (TP + FP). Có thể bằng 1.0 khi mô hình chỉ dự đoán 1 ca vắng hẹn và đoán đúng.
- **Recall:** TP / (TP + FN). Quan trọng khi muốn bắt được nhiều ca thực sự vắng hẹn.
- **F2:** Ưu tiên Recall hơn Precision; chỉ là mục tiêu thử nghiệm, chưa phải tiêu chí triển khai bệnh viện.
- **Average Precision:** Tóm tắt hiệu suất xếp hạng các trường hợp No-Show trên PR curve.
- **Top 10%:** Cho thấy khả năng tập trung ca No-Show trong nhóm có điểm cao, không phải tỷ lệ người bệnh chắc chắn vắng hẹn.
- **Calibration:** So sánh xác suất dự đoán trung bình và tỷ lệ vắng hẹn quan sát trong từng khoảng xác suất.

## Cảnh báo học thuật

- Bài 5 **đã xem** Test. Bài 6 này **chỉ dùng Validation**, không thử nhiều ngưỡng trên Test rồi chọn ngưỡng tốt nhất.
- Ngưỡng F2 được chọn trên chính Validation dùng chọn mô hình ở Bài 5; kết quả này là **phân tích thăm dò** và có thể bị lạc quan. Để triển khai quy trình nghiên cứu chặt chẽ hơn, tạo thêm Validation riêng cho threshold/calibration và **Test của một kỳ dữ liệu mới chưa từng được xem**.
- Tập dữ liệu tổng hợp (synthetic) và quy tắc tạo nhãn giả định không cung cấp bằng chứng đủ để vận hành trên bệnh nhân thật.
- Chưa giải quyết tính point-in-time của `updatedAt` dùng làm proxy nhãn lịch sử.
- Không giải phóng, hủy hoặc tự động chồng chỗ lên lịch đặt đã xác nhận dựa trên xác suất No-Show.
- `joblib.load` có thể thực thi mã: chỉ nạp artifact do chính project tạo ra và có nguồn gốc tin cậy.
