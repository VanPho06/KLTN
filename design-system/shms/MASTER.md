# SHMS — UI/UX Master v1.0 (đề xuất)

Ngày tham chiếu: 03/12/2026. Phạm vi: Web Staff và giao diện bệnh nhân của hệ thống quản lý khám ngoại trú SHMS. Đây là quy tắc thiết kế được chọn lọc, không phải đầu ra đã chạy của CLI upstream, không phải kết quả audit giao diện hiện hành và không thay đổi quy trình nghiệp vụ đã duyệt.

## 1. Nguồn và cách sử dụng

Nguồn chính: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill (nhánh main tại thời điểm đọc).
- [README](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/README.md): quy trình multi-domain search và reasoning.
- [Skill workflow](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/src/ui-ux-pro-max/templates/base/skill-content.md): design-system, master + page overrides, tokens, query contract, pre-delivery checklist.
- [Industry reasoning](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/src/ui-ux-pro-max/data/ui-reasoning.csv): Medical Clinic (58), Pharmacy/Drug Store (59), Invoice & Billing Tool (105), Analytics Dashboard (7), Healthcare App (8).
- [UX guidelines](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/src/ui-ux-pro-max/data/ux-guidelines.csv): accessibility, error feedback, reflow, loading, forms.
- [Colors](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/src/ui-ux-pro-max/data/colors.csv), [Typography](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/src/ui-ux-pro-max/data/typography.csv), [Styles](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/src/ui-ux-pro-max/data/styles.csv).
- [React](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/src/ui-ux-pro-max/data/stacks/react.csv), [HTML/Tailwind](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/src/ui-ux-pro-max/data/stacks/html-tailwind.csv): kiểm tra phiên bản dự án trước khi dùng ví dụ.

Lưu tài liệu này vào Project hoặc `design-system/shms/MASTER.md` nếu chưa có Master. Nếu đã có, đối chiếu và hợp nhất có chủ đích; không ghi đè tự động. Quy tắc từng trang có thể lưu tại `design-system/shms/pages/`. Ưu tiên quy tắc nghiệp vụ và an toàn dữ liệu trước khuyến nghị thẩm mỹ. Không đưa bệnh án hoặc dữ liệu cá nhân thật vào công cụ thiết kế bên ngoài.

## 2. Định hướng

- Web Staff: Accessible & Ethical + Minimalism & Swiss Style; Flat Design cho tác vụ nghiệp vụ; Data-Dense Dashboard cho màn hình vận hành/báo cáo thực sự cần nhiều dữ liệu. Không bê nguyên cấu trúc landing page của Medical Clinic vào ứng dụng nội bộ.
- Patient Portal: nội dung dễ hiểu, thao tác đặt lịch dễ tìm, chữ dễ đọc; không thêm BHYT nếu ngoài phạm vi khóa luận.
- Ưu tiên light mode cho workspace hiện tại; không bắt buộc dark mode. Tránh gradient trang trí, hiệu ứng 3D, animation kéo dài, bóng dày, card lồng nhau vô ích.
- Giữ ngôn ngữ, khoảng cách, điều hướng, semantic tokens và thành phần dùng chung thống nhất; không tạo design system riêng cho mỗi service.

## 3. Token khởi điểm (đề xuất SHMS, chưa chốt thương hiệu)

| Token | Hex | Mục đích |
|---|---|---|
| primary | #0E7490 | Hành động chính, chữ trắng |
| primary-hover | #155E75 | Hover hành động chính |
| background | #F8FAFC | Nền workspace |
| surface | #FFFFFF | Panel, bảng, dialog |
| text | #0F172A | Chữ chính |
| text-muted | #475569 | Chữ phụ |
| border | #E2E8F0 | Đường phân cách; control cần biên tương phản phù hợp |
| success | #15803D | Thành công, đã hoàn tất |
| warning | #92400E | Cảnh báo, cần xử lý |
| danger | #B91C1C | Lỗi, hủy, thao tác nguy hiểm |
| info | #1D4ED8 | Thông tin, liên kết |

Kiểm tra tỷ lệ tương phản trên màu nền và trạng thái thực tế; không coi bảng token là chứng nhận WCAG. Mục tiêu chữ thường >= 4.5:1, chữ lớn >= 3:1; focus và control theo tiêu chí thích hợp. Tăng tương phản nội dung quan trọng khi có thể. Không truyền tải trạng thái chỉ bằng màu.

Typography: ưu tiên Be Vietnam Pro hoặc Noto Sans nếu được chọn sau khi kiểm tra font hiện hữu và tiếng Việt. Body 14–16px, nội dung lâm sàng quan trọng 16px trở lên, metadata 12–13px có tương phản; tiêu đề 18–24px. Tiền và số liệu dùng tabular numerals, căn phải trong bảng. Khoảng cách gợi ý 4/8/12/16/24/32px; control chính 40–44px, đủ khoảng cách cho thao tác; test kích thước mục tiêu theo thiết bị, không đánh đồng đơn vị native với web. Dùng SVG icons đồng bộ; icon-only có accessible name.

## 4. UX nghiệp vụ SHMS

- Tổ chức theo nhiệm vụ và vai trò, không theo collection/endpoint. Người dùng biết đang xử lý ai, trạng thái hiện tại và bước tiếp theo.
- Một hành động chính rõ ràng trong ngữ cảnh; thao tác phụ tách biệt. Hiển thị hành động khi phù hợp quyền/trạng thái; nếu bị chặn, giải thích điều kiện cần đáp ứng. Backend vẫn kiểm tra quyền và trạng thái.
- Hiển thị tên/mã nghiệp vụ thay ObjectId; kỹ thuật chỉ ở chi tiết dành cho người có quyền. Mã nội bộ thanh toán, chứng từ tự sinh ở server. Không giả lập mã ngân hàng thật bằng mã nội bộ.
- Việt hóa nhãn, trạng thái và lỗi; không chỉ hiện enum/HTTP code. Thông báo lỗi phải cho biết cách khắc phục, giữ dữ liệu nhập, xóa lỗi khi sửa đúng; lỗi quan trọng không chỉ xuất hiện trong toast tự biến mất. Với form dài dùng summary có liên kết đến trường lỗi.
- Loading, empty, error, forbidden, stale, success là trạng thái khác nhau. Không coi chưa tải là rỗng hay 0. Khóa gửi lặp khi đang xử lý; dùng idempotency/optimistic concurrency của backend. Khi giao dịch không rõ kết quả, hướng dẫn tra lịch sử trước khi thử lại.
- Hủy chỉ định, ký bệnh án, trả tiền, xuất thuốc cần xác nhận có ngữ cảnh bệnh nhân, nội dung, số lượng/số tiền và hậu quả. Chỉ thông báo thành công khi backend xác nhận. Cảnh báo rời form có thay đổi chưa lưu; dialog quản lý focus, Escape và khôi phục focus.
- Bảng dữ liệu: search có dấu/không dấu phù hợp, bộ lọc có trạng thái rõ, phân trang, cột hành động nhất quán, không che dữ liệu quan trọng khi zoom. Không tải dữ liệu vượt phạm vi quyền. Responsive ưu tiên màn hình làm việc desktop; test cả 375/768/1024/1440 px và zoom. Không buộc toàn bộ bảng phức tạp thành card mobile nếu làm mất thông tin.

## 5. Quy tắc theo phân hệ (đề xuất page overrides)

| Phân hệ | Trọng tâm |
|---|---|
| S1 IAM/Patient | Form rõ, hỗ trợ dán OTP, lỗi cụ thể, thông tin nhạy cảm chỉ theo quyền; phân biệt chức danh và vai trò. |
| S2 Access | Tiếp nhận và hàng đợi theo công việc; tên/mã bệnh nhân, phòng, bác sĩ, trạng thái, hành động kế tiếp; tránh làm người dùng mất lượt đã chọn khi tải lại. |
| S3 Clinical | Patient/visit context dễ thấy; bố cục khám theo chuyên môn; phân biệt nháp/đã ký; cảnh báo dữ liệu chưa lưu; CLS đã hủy tách khỏi CLS cần thực hiện; không thay đổi điều kiện ký. |
| S4 Diagnostics | Hàng đợi tác vụ theo trạng thái; phân biệt xác minh thanh toán với đã thực hiện; cảnh báo kết quả bất thường bằng chữ và biểu tượng; không cho bắt đầu tác vụ bị hủy. |
| S5 Pharmacy | Đơn thuốc, tồn khả dụng, lô, hạn dùng, số lượng, đơn vị, cảnh báo đủ/thiếu và cấp một phần rõ ràng; không trộn giá vốn với giá bán. |
| S6 Billing | Thu ngân, hóa đơn, hoàn tiền, phê duyệt, giao dịch, bảng giá, đối soát; số tiền gốc/điều chỉnh/đã thu/đã hoàn/thực thu/còn phải thu rõ; phân biệt duyệt và chi trả; mã nội bộ tự sinh; không tự duyệt yêu cầu. |
| AI Journey | Gắn nhãn đề xuất AI; trình bày tuyến khám, thời gian dự kiến, ràng buộc và lý do; tách dự kiến khỏi kết quả thực tế; giữ quyền xác nhận của nhân viên. |

## 6. Quy trình cải tiến mỗi màn hình

1. Đọc commit mới nhất và source UI liên quan; đọc Master + page override hiện có. Xác định actor, permission, trạng thái nghiệp vụ, API contract và điểm khó trong thao tác.
2. Chọn hướng thiết kế phù hợp. Nếu dùng upstream CLI: hướng tổng thể dùng `--design-system`; lỗi cụ thể dùng `--domain ux` hoặc domain thích hợp; tìm hướng triển khai React/Tailwind bằng `--stack` riêng. Không tự ý nâng phiên bản React/Tailwind chỉ để theo hướng dẫn mới.
3. Thiết kế task flow trước, visual sau. Tái sử dụng component, token, API/query cache và guard hiện có. Nêu rõ mọi thay đổi nghiệp vụ cần duyệt.
4. Triển khai theo component, kiểm tra trạng thái lỗi/đang tải/quyền/đồng thời và các màn hình liên quan; dùng dữ liệu giả lập khi tạo prototype.
5. Nghiệm thu: typecheck/build, test UI/keyboard/zoom/contrast, happy path và negative path, regression liên service. Ghi rõ test nào chạy thật, test nào chưa chạy. Không tuyên bố tuân thủ WCAG hoặc kiểm thử thành công chỉ từ checklist.

## 7. Checklist nghiệm thu

- [ ] Hành động chính rõ, giảm nhập lặp và thao tác kỹ thuật.
- [ ] Đúng patient/visit/facility; đúng quyền và trạng thái; không thay đổi BR đã chốt.
- [ ] Label tiếng Việt dễ hiểu; validation hướng dẫn sửa; giữ form khi lỗi; focus hợp lý.
- [ ] Loading/empty/error/forbidden/stale/success phân biệt; chặn gửi lặp và khôi phục yêu cầu chưa rõ kết quả.
- [ ] Có semantic HTML, accessible name, keyboard, visible focus, contrast và reduced motion; badge có nhãn chữ.
- [ ] Responsive/zoom; tiếng Việt dài và mã dài không bị cắt mất thông tin; bảng không làm mất ngữ cảnh.
- [ ] Tiền/số lượng/thời gian đúng định dạng, múi giờ và ngữ nghĩa nghiệp vụ.
- [ ] Kiểm thử API, UI, liên service, hồi quy V9 khi có tác động; ghi kết quả thực tế.

## 8. Giới hạn

Đây là bản tổng hợp dựa trên các tài liệu đã đọc và các quyết định thiết kế đề xuất cho SHMS; chưa chạy search.py, chưa cài skill, chưa audit hoặc thay đổi repo SHMS. Palette, kích thước và page overrides cần xác minh trên source, ảnh giao diện và quy trình thật trước khi chốt. Không áp dụng nguyên xi quy tắc landing page, khuyến nghị theo phiên bản framework khác, hay quy tắc mâu thuẫn với nghiệp vụ phòng khám.
