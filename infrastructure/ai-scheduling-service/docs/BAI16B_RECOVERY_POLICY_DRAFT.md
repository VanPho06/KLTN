# Bài 16B — Recovery Advisory từ chẩn đoán Bài 16A (nghiên cứu, chỉ đọc)

## Mục tiêu

Bài 16A xác nhận kịch bản `B11_L06_R01` ở mức thời lượng `1.3`, giới hạn chờ ban đầu 40 phút, bị `REPLAN_INFEASIBLE` tại phút 61. Khi bỏ giới hạn chờ trên **chính trạng thái đóng băng**, CP-SAT tìm lịch `OPTIMAL` với mức chờ lớn nhất 42 phút; bệnh nhân P02 là người vượt giới hạn.

Bài 16B này chỉ chuyển chẩn đoán thành **thông tin hỗ trợ ra quyết định**; không cấp lịch mới, không gọi S2, không thay đổi MongoDB, không âm thầm nới giới hạn. Dữ liệu đầu vào và kết quả đều tổng hợp từ kịch bản synthetic.

## Nền tảng tính toán

- Với bệnh nhân chưa từng bắt đầu bước nào, thời điểm bắt đầu bước đầu tiên không thể trước thời điểm mô phỏng hiện tại.
- Mỗi bước không có tiền nhiệm (`dependsOn=[]`) cần một tài nguyên chính trong `allowedResourceIds` và tất cả `requiredResourceIds` tại cùng thời điểm.
- Nếu tài nguyên cần dùng còn bị giữ bởi **bước đã bắt đầu** ở trạng thái Bài 16A, bước đó phải chờ tối thiểu đến mốc kết thúc đã biết.
- Lấy **min** qua các bước gốc và tài nguyên chính khả dụng để tạo cận dưới lạc quan. Không tính các cửa sổ tài nguyên trong tương lai, công việc chưa bắt đầu hoặc điều kiện khác; do đó cận này có thể đánh giá thấp thời gian chờ thật. Không được dùng nó để tuyên bố tính khả thi khi thấp hơn deadline.
- Riêng tình huống P02: đến phút 25, deadline 65, `LAB_ROOM` bận đến 67, không có bước gốc thay thế. Cận dưới thời gian chờ = `67 - 25 = 42`, vượt `40` hai phút. Vì probe không giới hạn có witness chờ tối đa 42, trong **chính trạng thái và mô hình mô phỏng đó**, mức bổ sung 2 phút vừa là cận dưới bắt buộc vừa có witness đủ (không phải đề xuất tự động áp dụng).

## Cài đặt

Giải nén nội dung ZIP vào `ai-scheduling-service`. **Không ghi đè file cũ**. Các file được bổ sung:

```
src/shms_ai_optimization/recovery_advice.py
scripts/25_recovery_advice.py
tests/test_recovery_advice.py
docs/BAI16B_RECOVERY_POLICY_DRAFT.md
```

Chạy kiểm thử:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Chạy phân tích chỉ đọc trên báo cáo Bài 16A đã có:

```powershell
.\.venv\Scripts\python.exe scripts/25_recovery_advice.py --report data/reports/dynamic_rescheduling/demo_002_B11_L06_R01_b16_diagnose_fair40.json --output-tag b16b_p02
```

File sinh ra:

```
data/reports/recovery_options/demo_002_B11_L06_R01_b16_diagnose_fair40_b16b_p02.json
```

Nếu file tồn tại, script từ chối ghi đè: chọn `--output-tag` khác.

## Chuyển sang ứng dụng thực tế (chưa thực hiện)

- Xem xét liệu P02 có thể đổi thời điểm hoặc chuyển sang tài nguyên khác **thực sự tồn tại, tương thích dịch vụ và đã xác thực còn trống ở S2**.
- Nếu có đề xuất ngoại lệ về giới hạn chờ, cần chính sách được phê duyệt, xác nhận của nhân viên và ghi nhận đầy đủ. Một witness mô phỏng không tự biến thành cam kết lịch.
- Lịch đã xác nhận nhưng chưa bắt đầu vẫn chưa được bảo vệ trong mô phỏng hiện tại, nên chưa được phép dùng đầu ra trực tiếp để đổi lịch thật.
- Probe `UNKNOWN` không chứng minh infeasibility. Cận dưới tài nguyên chỉ chứng minh trễ tối thiểu, không bảo đảm lịch hoàn chỉnh có thể tồn tại.
- Không dùng model synthetic hoặc proxy để ra quyết định y khoa.
