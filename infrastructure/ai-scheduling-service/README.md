# SHMS AI Scheduling — Bài 1 làm lại theo MongoDB schema v2.0

Bài này tập trung vào **Data Contract → dữ liệu BSON/Extended JSON mô phỏng → validation → ghi MongoDB demo → xuất raw snapshot → EDA đơn giản**. **Chưa train AI**, chưa thực hiện tối ưu OR-Tools, chưa có Parquet ở bài này.

**An toàn:** Script chỉ cho phép ghi MongoDB **local** vào 3 database có tiền tố `shms_ai_demo_`. KHÔNG kết nối tài khoản/URI production. `--confirm-demo-only` được yêu cầu khi seed. Không bao giờ chạy script này trên môi trường có dữ liệu bệnh nhân thật. Không seed vào `shms_access`, `shms_identity_patient` hoặc `shms_diagnostics`.

## 1. Chuẩn bị Windows / VSCode

Yêu cầu Python **3.12.x**, MongoDB local running (chỉ từ bước 4). Có thể dùng `python` khi máy không có `py` launcher.

Mở Terminal PowerShell ngay tại thư mục này:

```powershell
python --version
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

## 2. Kiểm tra cấu trúc và xem dữ liệu — KHÔNG CẦN MONGODB

```powershell
python scripts/00_preview.py
python scripts/01_validate.py
python -m unittest discover -s tests -v
```

`00_preview.py` liệt kê số document các collection và ví dụ document Extended JSON. `01_validate.py` đối chiếu các field/type (trích trong `docs/schema_v2_selected_fields.json`) và cross-references. `unittest` kiểm tra thêm các trường hợp lỗi.

## 3. Xem tài liệu Data Contract

- `docs/AI_DATA_CONTRACT_v1.md`: nguồn chuẩn/owner/schema, feature và label dự kiến, hạn chế dữ liệu.
- `docs/schema_v2_selected_fields.json`: trích chuẩn 17 collection S1/S2/S4 từ Data Dictionary do nhóm cung cấp.
- `docs/SCHEMA_GAPS.md`: đề xuất bổ sung **chưa chốt**.
- `docs/research_workflow_example.json`: workflow nghiên cứu, không có trong DB SHMS.

## 4. Ghi vào 3 database MongoDB local DEMO (TÙY CHỌN)

Chạy MongoDB Server local trước. MongoDB Compass **không phải** MongoDB Server.

```powershell
Copy-Item .env.example .env
# Mở .env, kiểm tra địa chỉ local 127.0.0.1:27017
python scripts/02_seed_mongodb.py --confirm-demo-only
```

Script **kiểm tra cả ba database demo phải chưa có collection**, rồi mới insert. Không xóa hay ghi đè dữ liệu cũ; không tự dọn nếu seed bị gián đoạn. Nếu gặp lỗi, không chạy lặp lại một cách mù quáng.

## 5. Xuất Raw JSONL từ MongoDB

```powershell
python scripts/03_export_raw.py --snapshot demo_001
```

Kết quả nằm trong `data/raw/demo_001/S1|S2|S4/*.jsonl` kèm `manifest.json` với count và SHA256. Dùng MongoDB Extended JSON canonical để bảo toàn BSON types. **Không chỉnh sửa raw.** Xuất lại phải dùng snapshot khác như `demo_002`.

## 6. Khám phá Raw (EDA nhẹ)

```powershell
python scripts/04_profile_raw.py --snapshot demo_001
```

Kết quả nằm ở `data/reports/demo_001_eda.json`, gồm số record/collection, kiểm tra hash, phân bố trạng thái lịch và tỷ lệ vắng hẹn trong lịch có nhãn. `CANCELLED` không tính là NO_SHOW; `CONFIRMED` tương lai chưa gắn nhãn.

## 7. Giải thích nguồn và giới hạn

- `src/shms_ai_demo/generator.py`: tạo **dữ liệu giả** cố định bằng random seed và deterministic ObjectId; số liệu giả định để kiểm thử pipeline chứ không phản ánh thực tế.
- `src/shms_ai_demo/validation.py`: schema shape kiểm tra phần được chọn; không thay thế validator Mongoose thực tế. Kiểm tra các foreign logical IDs **chỉ trong tập giả lập offline**; production không cross-DB join.
- `02_seed_mongodb.py` dùng `bson.json_util.loads` để chuyển Extended JSON thành BSON document.
- `03_export_raw.py` dùng `bson.json_util.dumps(CANONICAL_JSON_OPTIONS)` rồi ghi JSONL bất biến.
- `04_profile_raw.py` báo cáo EDA; không thực hiện cleaning, feature engineering hoặc train.

Mục tiêu của Bài 1: cả 3 lệnh không cần DB (preview/validate/tests) chạy thành công trước khi kết nối MongoDB. Bài kế tiếp mới đi sâu EDA, mapping feature và làm sạch dữ liệu → Parquet.
