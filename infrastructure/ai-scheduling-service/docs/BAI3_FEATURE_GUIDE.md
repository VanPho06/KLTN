# Bài 3 — Data Processing / Feature Engineering (chưa training)

**Nguồn**: `data/raw/demo_001` (snapshot bất biến) + Data Dictionary SHMS v2.0. Không chỉnh MongoDB thật, không chỉnh dữ liệu thô.

## 1. Lệnh chạy trên Windows/PowerShell

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-features.txt
.\.venv\Scripts\python.exe scripts/06_build_features.py --snapshot demo_001
```

Mỗi output lưu trong `data/processed/demo_001/` để không ghi đè raw; file `lineage.json` ghi danh sách feature, label và hash manifest nguồn.

## 2. Dataset, thời điểm dự đoán và nhãn

| Dataset | Nguồn | Thời điểm dự đoán | Nhãn | Cảnh báo |
|---|---|---|---|---|
| no_show_features | `S2/appointments`, S2 danh mục | lúc **đặt lịch** (`createdAt`) | NO_SHOW = 1, COMPLETED = 0 | `status`, `checkedInAt`, kết quả tương lai KHÔNG dùng làm feature; CANCELLED/CONFIRMED loại khỏi tập nhãn |
| examination_duration_features | `queue_entries → visits → appointments`, `service_catalogs` | lúc **vào hàng đợi** (`checkedInAt`) | `completedAt - inServiceAt` | Đây là thời lượng *khám ban đầu*, không phải cả lộ trình đa bước |
| result_release_features | `diagnostic_tasks → diagnostic_results`, S4 orders và S2 catalog | **sau khi thủ thuật đã được ghi nhận thực hiện** (`performedAt`) | `releasedAt - performedAt` | Không suy luận được thời điểm bắt đầu thủ thuật / máy bị chiếm dụng |

Các cột `_id` nguyên bản và `patientId` không có trong processed dataset. Các cột nhận dạng nội bộ (`appointment_code`, `queue_entry_id`, `diagnostic_task_id`) chỉ dùng audit/trace và **KHÔNG đưa vào model**. `lineage.json` chỉ định rõ nhóm cột được phép dùng làm feature.

`prior_no_show_rate` chỉ lấy lịch khác của cùng bệnh nhân **đã có kết quả trước thời điểm đặt lịch hiện tại**, dựa trên `updatedAt` của lịch quá khứ; cách này tránh sử dụng nhãn tương lai. Vì dữ liệu hiện tại mô phỏng, cần đánh giá lại quy tắc này trên log lịch hẹn thật, không xem `updatedAt` là log lịch sử trạng thái đáng tin cậy nếu document có thể sửa sau thời điểm kết thúc.

## 3. Điều quan trọng về chất lượng dữ liệu

Script hoàn thiện luồng `raw → features → Parquet`, **không tạo ra kết quả huấn luyện**. `generator.py` đang dùng lựa chọn trạng thái theo xác suất giả lập (không gắn cơ chế tới feature), vì vậy dữ liệu `demo_001` không phù hợp tuyên bố độ chính xác No-Show. Cần v2 generator mô phỏng các tình huống có quy luật rõ, kèm kịch bản tranh chấp tài nguyên, và đánh giá tách biệt. Cùng với đó, nếu có dữ liệu thực được phép khai thác, phải ưu tiên quy trình bảo vệ riêng tư/phân quyền.

## 4. Cách kiểm tra

```powershell
.\.venv\Scripts\python.exe -c "import pandas as pd; d=pd.read_parquet('data/processed/demo_001/no_show_features.parquet'); print(d.shape); print(d.head(3).to_string(index=False))"
```

Đảm bảo `data/raw/demo_001` vẫn còn nguyên, `lineage.json` nêu `TRAINING_READY:false`. Sau đó mới làm dự án sinh dữ liệu giả lập nâng cao / huấn luyện.
