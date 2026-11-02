# Bài 2 — EDA chuyên sâu trên Raw Snapshot MongoDB

## Mục tiêu

Sử dụng **duy nhất** `data/raw/demo_001` và Data Dictionary SHMS v2.0 làm nguồn để:

1. Xác nhận tính toàn vẹn SHA-256/số dòng theo `manifest.json`.
2. Phân tích trạng thái lịch hẹn và tỷ lệ vắng hẹn theo giờ/nguồn đặt.
3. Phân tích thời gian chờ khám và thời gian phục vụ từ `queue_entries`.
4. Phân tích độ trễ tiếp nhận/thực hiện/công bố kết quả từ `diagnostic_tasks` và `diagnostic_results`.
5. Đánh giá **dữ liệu còn thiếu** cho bài toán tối ưu lịch trình nhiều phòng.

## Cách chạy trên Windows PowerShell

Đặt `05_eda_deep.py` vào `scripts/`, `requirements-eda.txt` vào thư mục root `ai-scheduling-service`.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-eda.txt
.\.venv\Scripts\python.exe scripts/05_eda_deep.py --snapshot demo_001
```

Không chạy lại seed/export, không ghi đè dữ liệu raw.

Kết quả ghi tại `data/reports/demo_001_deep_eda/` gồm:

- `summary.json`: thống kê chất lượng, định lượng độ trễ và giới hạn dữ liệu.
- `no_show_by_hour.csv`, `no_show_by_source.csv`: tỷ lệ vắng hẹn quan sát được.
- `queue_by_queueid.csv`: thời gian chờ và hoàn tất theo hàng đợi.
- `diagnostics_by_service.csv`: thời gian trả kết quả theo dịch vụ.
- Bốn biểu đồ PNG: trạng thái hẹn, No-Show theo giờ, histogram thời gian chờ, boxplot độ trễ kết quả.

## Diễn giải đúng

- Đầu vào là **dữ liệu mô phỏng**, không được trình bày như quan sát ở bệnh viện.
- `NO_SHOW` là nhãn dự đoán cho lịch đã diễn ra. Không nhầm `CANCELLED` hay `CONFIRMED` thành không đến khám.
- Các thống kê theo giờ/nguồn chỉ là phân tích mô tả; chưa kết luận yếu tố gây No-Show.
- `acceptedAt` và `performedAt` không đủ chứng minh tài nguyên máy bị chiếm trong khoảng này; thiếu mốc bắt đầu kết thúc phục vụ thực tế.
- Trong demo hiện tại một Visit có một queue entry, nên chưa thể kiểm chứng hiệu quả tối ưu hành trình nhiều dịch vụ. Cần dữ liệu nghiên cứu workflow đa bước và năng lực tài nguyên riêng khi xây OR-Tools.
- `clinicallyCompletedAt` thuộc trạng thái Visit lâm sàng; không mặc định đồng nghĩa bệnh nhân đã nhận đủ kết quả hay thanh toán.
- Thao tác kết nối S1/S2/S4 trong EDA là **offline join trên snapshot nghiên cứu**, không phải thao tác join/transaction xuyên database tại runtime.

## Gợi ý kiểm tra kết quả

Mở `summary.json` và xem các trường `appointments`, `queue`, `diagnostics`, `offlineReferenceChecks`, `readiness`.

Nếu `sha256AndManifest` không PASSED, script sẽ dừng và không báo cáo thống kê trên file đã thay đổi.

## Thứ tự tiếp theo sau EDA

1. Đọc báo cáo và lập quyết định xử lý dữ liệu, không sửa Raw.
2. Thiết kế nhãn và mốc dự đoán để tránh data leakage.
3. Xây đặc trưng cho No-Show và Duration/Result Delay; chia tập train/validation/test theo thời gian.
4. Lưu dataset tinh chế thành Parquet trong `data/processed/`.
5. Huấn luyện và đánh giá mô hình. Chỉ sau đó mới kết hợp với bộ tối ưu OR-Tools.
