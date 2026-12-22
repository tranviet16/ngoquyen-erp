# Phân xử red-team

22/12/2026. Ba reviewer độc lập nêu 27 phát hiện: [bảo mật](./red-team-security-adversary.md) (SA), [giả định](./red-team-assumption-destroyer.md) (AD), [sự cố](./red-team-failure-mode-analyst.md) (FM). Gộp trùng còn 15, cộng một nhóm sửa dữ kiện. Không phát hiện nào ở mức Critical; mọi phát hiện đều có dẫn chứng `file:line`.

**Kết quả:** nhận 15 (trong đó 3 nhận một phần), bác 0 phát hiện trọn vẹn. Phần bị bác ghi trong từng mục (5, 9, 13).

| # | Phát hiện | Mức | Nguồn | Quyết định | Sửa ở |
|---|---|---|---|---|---|
| 1 | Bỏ mục B là mất lớp chống trùng đang có | High | FM1, SA3, AD2 | Nhận | plan.md, Phase 2 |
| 2 | Bảng kê có số, hoặc nằm chung ảnh với phiếu của nó, bị ghi chồng | High | AD1, SA6 | Nhận | Phase 2 |
| 3 | Nghi ngờ của AI về SL, vật tư, ĐVT, số phiếu không hiện; ngày dòng nghi ngờ vẫn được ghi | High | FM3, SA4, AD4 | Nhận | Phase 1, 3 |
| 4 | Tick cho phiếu này làm im cảnh báo của phiếu khác | High | SA1, AD7 | Nhận | Phase 2 |
| 5 | Cảnh báo sai NCC (mục A) im khi bỏ qua một phiếu; MST chỉ kiểm ở trình duyệt | High | SA2 | Nhận một phần | Phase 1, 2, 3 |
| 6 | Tệp một phiếu mà lệch số đếm thì không ghi được | High | AD5 | Nhận | Phase 3 |
| 7 | Bước thử ảnh thật cho qua đúng lỗi ban đầu; chạy có thể thiếu cách ly | High | AD3, SA9 | Nhận | Phase 1, 5 |
| 8 | So số phiếu ra "khác" cho cùng một phiếu viết hai kiểu | Medium | SA5, AD6 | Nhận | Phase 1 |
| 9 | "Ảnh cũ trước" không bảo vệ được kỳ khi một ảnh có nhiều NCC | High | FM2, AD8 | Nhận một phần | plan.md, Phase 2, 4, 5 |
| 10 | Cách sửa khi ghi nhầm NCC là sai | Medium | SA7, FM6 | Nhận | Phase 2, 4, 5 |
| 11 | Số dòng "chưa vào công nợ" bị đóng băng và thiếu; lỗi Chủ thể đến muộn | Medium | FM7, FM9 | Nhận | Phase 2, 4 |
| 12 | Mất mạng lúc bấm ghi thì mất cả bản duyệt | Medium | FM5 | Nhận | Phase 3 |
| 13 | Khóa nhiều NCC lâu hơn thời gian chờ của nhập tay | Medium | SA8 | Nhận một phần | Phase 2 |
| 14 | Lượt kiểm cuối loạt không thấy phiếu bị bỏ qua nhầm hoặc ghi vào hai NCC | Medium | FM4 | Nhận | Phase 5 |
| 15 | Hướng dẫn hoàn tác bỏ sót ảnh đang đọc dở | Medium | FM8 | Nhận | Phase 1, 5 |
| – | Danh sách test phải đổi và các nơi đọc còn thiếu | Medium | AD9, SA, FM | Nhận | Phase 2, 3 |

## Lý do và cách sửa

**1. Mục B.** Đã đọc `delivery-duplicates.ts:64-85`: khóa `row:` hôm nay gồm cả dòng do hộp tệp ghi. Kế hoạch gỡ các dòng này mà chỉ thay bằng mục B, nên câu "bỏ mục nào chỉ gỡ phần có nhãn đó" là sai. Sửa: phiếu không số (hoặc số bị nghi ngờ) trùng nội dung với phiếu đã ghi **cùng công trình** là bảo vệ hiện có, giữ lại và không hỏi chủ. Mục B chỉ còn phần mới: trùng nội dung ở **khác công trình**, và trùng nội dung giữa hai phiếu **trong cùng ảnh**.

**2. Bảng kê.** Hợp đồng nói "khác số thì không cảnh báo" cho hai phiếu giao hàng. Bảng kê nhiều ngày liệt kê những lần giao đã có phiếu riêng, nên số của nó luôn khác. Sửa: khi một trong hai bên có từ hai ngày trở lên thì so theo nội dung, bất kể số. Trong cùng ảnh, "giống hệt" đổi thành "phiếu nhỏ nằm trọn trong phiếu lớn".

**3. Nghi ngờ.** Cả ba reviewer cùng nêu. Bản đọc v2 đưa các nghi ngờ này vào `warnings` và trang có hiện (`delivery-review.tsx:190-194`); kế hoạch chuyển sang `unsure` rồi chỉ dùng ngày phiếu. Sửa: mọi nghi ngờ hiện ngay dưới ô của nó, không tick. Ngày của một dòng bị nghi ngờ thì dòng đó và các dòng đang ăn theo để trống và chặn ghi.

**4. Khóa tick.** `delivery-commit.ts:122` chỉ so khóa, và khóa `row:` / `vat:` không nêu phiếu. Hôm nay an toàn vì mọi lần sửa đều xóa hết tick. Sửa: đưa số thứ tự phiếu vào khóa.

**5. Sai NCC.** Phần nhận: tính trên mọi phiếu của ảnh, phiếu bỏ qua tính theo lựa chọn mặc định; phiếu không in tên NCC thì nêu tên trong câu; server kiểm lại MST cho từng phiếu vì NCC nay đến từ trình duyệt. Phần bác: so thêm với `proposal.counterparty.printedName`. Phiếu bỏ qua đã được tính nên kịch bản nêu ra được chặn, và tên trong đề xuất là một lần đọc khác của cùng chữ viết tay, dễ sinh tick thừa.

**6. Lệch số đếm.** Trang và server hiểu cùng một kết quả theo hai cách. Sửa: câu và ô tick gắn với tệp, dù tệp có mấy phiếu.

**7. Bước thử.** Sửa: mọi phiếu nguyên vẹn phải được chép ở mọi lần, số đếm chỉ dùng cho tờ bị cắt hoặc che; số phiếu và số lượng phải đúng hoặc được đánh dấu nghi ngờ; thêm hai ảnh chưa dùng để chỉnh prompt; chạy với `childEnv`, `useSafeMode`, `useRestricted`; ảnh và kết quả để ở một thư mục ngoài repo và xóa ở cuối Phase 5. Số lượt đọc tăng từ 15 lên 21.

**8. So số phiếu.** Đã chạy thử bản sửa trên 24 cặp số bịa, cả hai chiều: đúng hết, gồm mọi cặp hai reviewer nêu. Bỏ chữ nhãn ở mọi vị trí; khớp số mà khác chữ thì `unknown` (nội dung quyết định); hai cụm số đảo thứ tự vẫn khớp. "PX-0158" / "PN-0158" đổi từ `different` thành `unknown`.

**9. Thứ tự kỳ.** `auto-monthly-period.ts:54-55` xác nhận. Sửa: tiêu chí chỉ hứa trong một ảnh; duyệt theo cặp NCC và công trình thay vì theo ảnh; viết cách sửa lại vào trang và hướng dẫn (xóa kỳ sau chưa ký, lưu lại dòng cũ), có test integration chứng minh trước. Phần bác: báo trước khi ghi. Báo như vậy chỉ hiện ở ảnh thứ hai, khi kỳ sau đã có; cách sửa lúc đó giống hệt lúc báo sau khi ghi.

**10. Nhầm NCC.** `delivery-service.ts:119-120` không cho đổi NCC của dòng. Sửa: xóa dòng, xóa dòng thuế, xóa kỳ tự tạo còn trống, rồi nhập lại; trang sau khi ghi hiện dòng thuế của từng phiếu.

**11. Chưa vào công nợ.** Đóng kỳ sau này sẽ đưa dòng vào sổ mà bàn giao vẫn ghi con số cũ. Sửa: không lưu, đếm trực tiếp từ sổ khi mở trang: còn trong sổ, chưa có đơn giá, có giá mà chưa vào công nợ. Kiểm Chủ thể của công trình có ghi thuế ngay ở bước kiểm trước khi ghi, nêu đúng phiếu.

**12. Mất mạng.** `delivery-review.tsx:133-148` không bắt lỗi. Sửa: giữ bản đang duyệt và báo để bấm lại; thêm nút tải lại danh mục vật tư mà không mất bản sửa. Câu "Trang này đã cũ" riêng cho tab cũ bị bỏ: sau khi phát hành, tab cũ gọi một action không còn tồn tại nên không bao giờ tới được câu đó.

**13. Khóa NCC.** Nhận phần đo: ghi ảnh cỡ thường (6 phiếu, 10 dòng) phải để một lần nhập tay song song thành công. Phần bác: nới thời gian chờ của ba đường nhập tay và nạp bàn giao hai lần. Chưa có số đo cho thấy cần, và nhập tay thất bại thì không mất dữ liệu.

**14. Kiểm cuối loạt.** Sửa: so giấy trước khi bỏ qua; thêm danh sách phiếu trùng ở khác NCC, và phiếu bị bỏ qua mà không thấy ở tệp nào.

**15. Hoàn tác.** Sửa: chờ không còn ảnh đang đọc, không xác nhận hay đọc lại phiếu trong lúc dùng bản cũ, ưu tiên revert commit máy đọc. Lời khuyên "bỏ tệp rồi tải lại" chỉ hiện khi máy đọc đang dùng bản nhiều phiếu.

## Dữ kiện đã sửa

- Mọi nơi đọc bàn giao và kết quả đọc đều đã có trong bảng, trừ `getDeliveryReview` (`UI/page.tsx:83`) và lệnh làm mới trang Thanh toán khi có thuế (`inbox-service.ts:240-241`).
- Test phải đổi thêm ở Phase 2: `:215`, `:279`, `:375`, `:390`, `:433`, `:462-468`, `:473`, `:487`, `:490`. Ở Phase 3: `:175-180`, `:194-200`, `:366-370`.
- AD nêu chưa xác nhận được bản CLI 2.1.334: đúng là bản đang ghim, `docs/operations/ai-worker.md:42`.

## Khác với phân xử của kongming

Ba điểm đổi vì có bằng chứng mới: không lưu `notPosted` (#11), "PX" / "PN" thành `unknown` (#8), khóa `row:` có số thứ tự phiếu (#4).
