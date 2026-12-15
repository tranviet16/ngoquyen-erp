# Khu gán sổ ngân hàng theo cặp mã × người nhận

Trạng thái: đã phát hành 21:59 15/12/2026 (`04da819`, #81), chờ chủ nghiệm thu trên tệp #10 · Chủ chốt hướng 15/12/2026

## Vì sao
Chủ nghiệm thu tính năng ghi UNC từ sổ ngân hàng (tệp #10) và trả lại khu "Gán người nhận và mã đối tượng":
- cần lọc và sắp theo cặp công trình / NCC, không phải hai bảng rời;
- ô gán phải gợi ý theo độ khớp tên (hiện chỉ chọn sẵn khi tên trùng hẳn, gần như không dòng nào);
- mã cấp NCC (vd. mã viết tắt tên NCC) bị đưa vào bảng "Mã đối tượng → công trình", tức một pháp nhân vừa bị hỏi công trình vừa chờ gán NCC.

## Quyết định
- Hướng B: một bảng cặp (mã đối tượng × người nhận) đặt trên hai loại gán có sẵn. Không migration, không đổi bộ khớp,
  `resolveParties`, khóa chống ghi trùng UNC hay `mapping-service`.
- Gợi ý chỉ điền sẵn, kèm nhãn mức khớp; không tick sẵn. Có nút tick hàng loạt cho gợi ý Trùng tên / Cao và cho mã cấp NCC.
- Không tự gợi ý "Không phải NCC". Không điền sẵn công trình khi dự án có anh em cùng tiền tố mã (vd. giai đoạn 1 / 2).
- Loại hướng C (gán theo cặp): cùng một cặp mã × người nhận đã trả cho hai công trình khác nhau trong dữ liệu thật.

## Pha
- [phase-01-pair-table-and-suggestions.md](phase-01-pair-table-and-suggestions.md): module thuần gợi ý tên và phân lớp mã,
  dữ liệu cặp ở server, bảng cặp ở trình duyệt, tài liệu, test.

## Nghiệm thu
- Trên tệp sổ thật: mã viết tắt tên NCC có lớp "Mã của NCC"; hai NCC bê tông khác nhau một cụm từ mỗi bên được gợi ý đúng
  NCC của mình; lọc một công trình chỉ còn cặp của công trình đó; không gợi ý nào có hiệu lực trước khi lưu.
- tsc, eslint, unit, `risk:verify`, `next build` qua; xem tận mắt trên bản build cục bộ.
- Hiệu chỉnh ngưỡng trên tên thật chạy ngoài repo; không commit tên hay số tiền thật.

## Kết quả
- Hiệu chỉnh trên tệp #10 (ngoài repo): bỏ được các gợi ý Vừa chỉ dựa vào cụm từ phổ biến (thương mại, xây dựng, địa danh); mọi gợi ý Cao đúng; mã của NCC viết nhiều cách tên người nhận hay có chữ "CONGTY" dính liền được nhận ra.
- Review: bậc Cao bỏ qua dấu ("Hưng" / "Hùng") và bị tick hàng loạt → giờ lệch dấu chỉ là Vừa; nút tick hàng loạt chỉ tick dòng đang hiện; lưu chia lần ≤ 100 gán; mã khớp nhiều nhóm dự án không còn thành mã của NCC; lọc / sắp theo gán đã lưu hoặc gợi ý.
- tsc, eslint, 432 unit test, 61 integration test sổ ngân hàng (Postgres tạm), `risk:verify`, `next build` qua.
- Bổ sung theo yêu cầu chủ ("cần xem nội dung chuyển khoản"): mỗi cặp có dòng diễn giải, mở ra thấy từng UNC; ô tìm tìm cả diễn giải; nút "Xem cả N người nhận của mã". Không tự đoán "nhiều công trình", không lập quy tắc từ bảng. 435 unit test, `next build` qua; xem tận mắt trên bản sao CSDL production.
- Phát hành: đợt 8 trong `plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md`.
