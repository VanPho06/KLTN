# Bài 4 — Data Generator v2: Tạo dữ liệu mô phỏng có tín hiệu cho AI dự báo

## Vì sao cần v2?
- `demo_001` tạo nhãn vắng hẹn chủ yếu ngẫu nhiên theo tỷ lệ cố định, không phù hợp để chứng minh khả năng dự báo.
- `demo_001` chỉ có 208 lịch có nhãn và một ít lịch sử tái khám.
- `demo_001` chỉ có một hàng đợi khám ban đầu cho mỗi lượt; **không phải** lịch trình đa dịch vụ hoàn chỉnh.

## Đảm bảo không ảnh hưởng SHMS
Patch bổ sung file mới (`generator_v2.py` và `07_...` đến `10_...`), **không ghi đè** `generator.py`, script Bài 1/2/3, raw hoặc processed `demo_001`.
- Database v2: `shms_ai_demo_v2_identity_patient`, `shms_ai_demo_v2_access`, `shms_ai_demo_v2_diagnostics`.
- Collection giữ đúng tập tên/field/BSON của Data Dictionary v2.0 đã chọn.
- Khung thời gian mô phỏng: các ngày làm việc tháng 6–11/2026; ngày sau 18/10/2026 là lịch tương lai (nhãn chưa biết).
- Dữ liệu là **hoàn toàn tổng hợp**, không phải dữ liệu bệnh viện hay xác nhận hiệu quả thực tế.

## Các thay đổi nghiên cứu
1. 400 bệnh nhân mô phỏng, 3 bác sĩ, 12 slot/bác sĩ/ngày, công suất đặt lịch biến động theo giờ/ngày; lịch có thể để trống.
2. Mỗi bệnh nhân có một *biến xác suất tiềm ẩn* sinh ngẫu nhiên; không lưu biến này vào MongoDB. Xác suất `NO_SHOW` có liên hệ giả định với nguồn đặt, số ngày đặt trước, ca chiều và xu hướng cá nhân.
3. Lịch `CANCELLED`, `CONFIRMED`, `COMPLETED`, `NO_SHOW` tách riêng; không tạo Visit cho lịch không đến.
4. Thời lượng khám có biến thiên. Lịch khám của cùng bác sĩ không chồng lấn thời gian thực tế, có thể trễ do lượt trước kết thúc muộn.
5. Khoảng xử lý kết quả khác nhau theo loại CLS (giả định). **Không** diễn giải `acceptedAt` là bắt đầu sử dụng máy: schema S4 v2.0 chưa có thời điểm thực hiện CLS bắt đầu.
6. Data generator cố định seed nên cùng mã nguồn sẽ tạo cùng dữ liệu, phục vụ kiểm chứng.

## Chạy từng bước trên Windows PowerShell
Mở Terminal ở thư mục `ai-scheduling-service` **đã tích hợp patch**:

```powershell
.\.venv\Scripts\python.exe scripts/07_preview_v2.py
.\.venv\Scripts\python.exe scripts/08_validate_v2.py
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Nếu 3 lệnh trên hoàn thành và bạn đã kiểm tra `.env` chứa URI local demo, mới thực hiện:

```powershell
.\.venv\Scripts\python.exe scripts/09_seed_mongodb_v2.py --confirm-demo-only
.\.venv\Scripts\python.exe scripts/10_export_raw_v2.py --snapshot demo_002
```

Chỉ thực hiện seed **một lần**. Script dừng nếu database demo V2 đã chứa collection. Lưu ý MongoDB Docker replica set nội bộ có thể cần `?directConnection=true` trong URI `.env`.

Sau đó chạy lại **đúng các script Bài 2 và Bài 3** dùng snapshot mới:

```powershell
.\.venv\Scripts\python.exe scripts/04_profile_raw.py --snapshot demo_002
.\.venv\Scripts\python.exe scripts/05_eda_deep.py --snapshot demo_002
.\.venv\Scripts\python.exe scripts/06_build_features.py --snapshot demo_002
```

Dữ liệu ở `data/raw/demo_001` và `data/processed/demo_001` **không thay đổi**.

## Phạm vi thật sự của v2
- **Có thể kiểm chứng**: quy trình dữ liệu dự báo, tính năng kiểm tra schema, số lượng và tính tái lập; các mối tương quan được **thiết kế giả định** vào nhãn để kiểm tra model có học đúng giả định hay không.
- **Không thể tuyên bố**: hiệu quả dự báo No-Show ngoài thực tế, độ chính xác lâm sàng hoặc chất lượng tối ưu lịch đa bước.
- Vẫn **chưa đủ** để huấn luyện / đánh giá optimizer đa phòng: cần thiết kế *research workflow scenarios* gồm nhiều công đoạn, thứ tự phụ thuộc, lịch tài nguyên máy/phòng, lịch hàng đợi và thời gian nhận kết quả. Những cấu trúc nghiên cứu đó không thuộc MongoDB v2.0 baseline và không được ghi vào database SHMS thật.
- Feature lịch sử chỉ được sử dụng khi kết quả lượt trước thực sự đã được ghi nhận trước thời điểm dự đoán; script Feature Engineering hiện ước lượng qua `updatedAt`, chưa thay thế audit event thời điểm kết thúc kết quả khi chuyển sang dữ liệu thực.
- Tập huấn luyện/đánh giá tương lai phải chia **theo thời gian**, tính feature tại từng thời điểm, không xáo ngẫu nhiên dữ liệu dựa trên sự kiện tương lai.
- Các giả định xác suất sinh dữ liệu không được dùng làm bằng chứng về hành vi bệnh nhân thực tế hoặc để tước quyền đặt lịch của họ.
