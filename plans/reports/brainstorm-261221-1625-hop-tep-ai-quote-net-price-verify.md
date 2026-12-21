# Brainstorm — Hộp tệp AI: tính giá sau chiết khấu, đối chiếu với phiếu, khớp thì điền giá

Ngày: 2026-12-21 · Trạng thái: đã chốt hướng, chờ lập plan · Tư vấn: kongming

## Yêu cầu

Phiếu báo giá chỉ in đơn giá và %CK, không in giá cuối, nên giá cuối không được nhập. Cần hộp tệp AI tự tính giá cuối từ các dữ kiện đó, đối chiếu với giá trị trên phiếu, khớp thì ghi vào phần giá.

## Bằng chứng (đã kiểm)

- Ba tệp production #11, #12, #13 (`báo giá ngô quyền 15/16/17.12.xlsx`, NCC #102 Ngôi Sao Việt) cùng một mẫu: STT, Tên, ĐVT, SL, Đơn giá, Thành tiền, %CK, Tiền CK, Tổng tiền SCK. Ô tiền là công thức Excel (`K = G − G×I%`), hiển thị `#,##0`, nên số in đã làm tròn từ số lẻ (70 × 59.292 × 0,82 = 3.403.360,8, in ra 3.403.361). Cuối phiếu ghi "Giá trên đã bao gồm VAT" và **không in thuế suất**.
- Tệp #11 được AI đọc đúng 18 dòng: `vatIncluded = yes`, `vatRate = null`. Hai tệp còn lại đang đọc.
- Công thức đã có sẵn: `computedQuotePrice` = ĐG × (100 − CK) ÷ (100 + VAT), trong `lib/hop-tep-ai/price-quote-draft.ts`. Hàm trả về `null` khi chưa có thuế suất. Trang duyệt khi đó chọn sẵn "đã gồm VAT" nhưng để trống ô thuế suất, nên **Giá ghi trống trên mọi dòng**. Đây chính là điều người dùng thấy.
- Tệp #4 (phiếu 23.11, cùng NCC) được người dùng chọn tay VAT 8% và đã ghi đúng 52 giá, ví dụ 95.148 × 0,82 ÷ 1,08 = 72.242.
- Phép kiểm số học hiện có chỉ là cảnh báo không chặn, ngưỡng 1 đồng. Trang không báo khi dòng khớp, và vẫn điền giá dù dòng lệch.

## Contract

**Kết quả.** Trên trang duyệt báo giá, mỗi dòng hiện giá sau chiết khấu (ĐG × (1 − CK), như in) và trạng thái đối chiếu với thành tiền sau CK in. Dòng khớp được điền Giá ghi (giá trước VAT) ngay khi có thuế suất. Dòng lệch để trống cho người duyệt chọn.

**Ràng buộc.**
- Giá lưu vẫn là giá trước VAT, sau chiết khấu. Đây là quyết định cũ, giữ nguyên, vì phiếu ngày lưu giá trước VAT và tự điền giá từ báo giá.
- Mọi số đều do code tính từ chữ AI chép như in. Không bao giờ dùng số AI tự tính.
- Không migration. Không đổi payload ghi: `priceQuoteCommitSchema` là `.strict()`, nên client và server lệch phiên bản sẽ bị từ chối.
- Không đổi định dạng ghi chú `quoteNote`: `printedNameOfQuoteNote` và script bù chứng từ đang đọc nó.
- Dùng được cho mọi NCC, không riêng mẫu Ngôi Sao Việt.

**Không làm.**
- Không sửa phần trích xuất AI: không thêm cột Tiền CK, không đọc lại tệp.
- Không tính thuế suất riêng theo từng loại hàng.
- Không xử lý dòng trùng "Đai ốc 48" của tệp #11. `repeatedItemProblems` vẫn chặn dòng đó như cũ.
- Không thêm cổng kiểm ở server. Server vốn nhận `unitPrice` người duyệt gõ, nên cổng này không bảo vệ thêm gì.

**Tiêu chí nghiệm thu.**
- Tệp #11/#12/#13: sau một lần bấm gợi ý thuế suất, mọi dòng Khớp có Giá ghi, không phải gõ tay.
- Dòng 70 × 59.292, CK 18%, thành tiền sau CK in 3.403.361 được tính là Khớp.
- 95.148 × 0,82 ÷ 1,08 vẫn ra 72.242 (không lệch với giá đã ghi).
- Dòng cố ý sửa cho lệch thì Giá ghi trống, hiện đủ hai số và hai nút chọn. Chọn xong rồi đổi thuế suất thì giá đổi theo.
- Có test thuần cho hàm đối chiếu và bộ đọc ghi chú VAT. Test cũ của cảnh báo net được cập nhật. Typecheck và lint sạch.

## Hướng đã chốt

1. **Trạng thái đối chiếu từng dòng.** Viết hàm thuần mới trong `price-quote-draft.ts`. Không sửa `arithmetic`, vì `scoreLines` dùng hàm này để chọn kiểu số. Hàm mới tính được cả khi chưa có thuế suất.
   - Cách so: C = SL × ĐG × (1 − CK); A = thành tiền sau CK in.
   - **Khớp** khi |C − A| ≤ max(1, SL ÷ 2), tức hai bên suy ra cùng một đơn giá sau CK tới từng đồng. Ngưỡng này cho qua số Excel làm tròn và trường hợp NCC làm tròn đơn giá trước khi nhân, nhưng vẫn bắt được trường hợp đọc sai 1 đồng ở ĐG. NCC làm tròn tới trăm hoặc nghìn sẽ ra Lệch, và đó là kết quả đúng.
   - Không in thành tiền sau CK và CK = 0: so với thành tiền in.
   - Không in thành tiền sau CK, CK > 0, có thành tiền in: trạng thái "khớp ĐG, %CK chưa đối chiếu", vẫn điền giá kèm nhãn.
   - Thiếu SL (hoặc SL = 0) hay thiếu cả hai thành tiền: trạng thái "không đối chiếu được", vẫn điền giá kèm nhãn.
   - Gỡ cảnh báo net cũ trong `quoteLineWarnings`. Nếu giữ, một dòng có thể vừa Khớp vừa bị báo lệch.
2. **Cột "Giá sau CK (như in)"** luôn hiện, kể cả khi chưa có thuế suất.
3. **Dòng Lệch.** Giá ghi trống, kèm lỗi chặn "số in lệch — chọn giá" và hai nút: "Theo ĐG × CK: X" và "Theo thành tiền in ÷ SL: Y". Lựa chọn lưu dưới dạng `priceBasis: "list" | "amount" | null`, chỉ ở state phía client, không ghi thành chữ vào `priceEdit`, để giá đổi theo khi người duyệt đổi thuế suất. Giá theo thành tiền in vẫn phải quy về trước VAT qua `preVatUnitPrice(A ÷ SL, 0, vat)`; quên bước này là tính thuế hai lần khi tự điền phiếu ngày. Ô gõ tay (`priceEdit`) giữ nguyên.
4. **Dòng trạng thái tổng.** Báo tổng các dòng có khớp TỔNG CỘNG in hay không. Không dùng tổng để nâng trạng thái từng dòng.
5. **Thuế suất — gợi ý một chạm (người dùng đã chọn).** Không điền sẵn. Khi phiếu ghi đã gồm VAT mà không in thuế suất, hiện băng nổi bật "Báo giá không in thuế suất — chọn để ra giá ghi" và nút "Lần trước với NCC này: N% (tệp #id, ngày)". Nguồn gợi ý là ghi chú của dòng `supplier_price_quotes` mới nhất của NCC có tiền tố Hộp tệp AI, phân tích đuôi "đã gồm VAT N%" hoặc "chưa gồm VAT". Đặt bộ đọc cạnh `quoteNote`, kèm test khứ hồi. Không đọc được thì không hiện gợi ý. Cách này phủ được tệp #4 mà không đụng tới handoff.

## Trade-offs

- **Gợi ý một chạm (đã chọn).** Dựa vào giả định người dùng chấp nhận một lần bấm cho mỗi phiếu. Hỏng đầu tiên khi người dùng muốn không phải bấm gì.
- **Tự điền theo lịch sử.** Không phải bấm, nhưng dựa vào giả định thuế suất của NCC không đổi. Hỏng đầu tiên khi thuế suất đổi: mức giảm còn 8% theo NQ 204/2025/QH15 hết hiệu lực 31/12/2026 (nguồn báo chí, chưa kiểm văn bản gốc), hoặc NCC bán hàng chịu 10%. Khi đó mọi dòng sai khoảng 1,85% mà không ai thấy, rồi lan sang phiếu ngày.
- **Lệch vẫn điền, kèm tick xác nhận.** Ít bấm hơn, nhưng trái với yêu cầu "khớp thì mới ghi" và cần thêm trường vào payload. Không chọn.

## Better approaches

Người dùng đề xuất phát triển phần tự tính giá cuối. Công thức đó đã có, và đã ghi đúng 52 giá của phiếu 23.11. Chỗ kẹt nằm ở thuế suất không in trên phiếu. Vì vậy không xây bộ tính mới; chỉ thêm phần đối chiếu, quy tắc "khớp thì mới điền", và gợi ý thuế suất. Chuyển hướng không tốn thêm chi phí.

## Rủi ro với luồng hiện có

- Tự điền phiếu ngày (`delivery-quote-prefill.ts`): an toàn khi giá lưu vẫn là giá trước VAT. Điểm duy nhất có thể vỡ là nút "theo thành tiền in", nếu quên quy về trước VAT.
- Chứng từ báo giá (`quote-document-lines.ts`): không bị ảnh hưởng, vì chỉ dùng SL, ĐVT và tên in.
- Test: `lib/hop-tep-ai/__tests__/price-quote-draft.test.ts` đang kiểm chữ của cảnh báo net, cần cập nhật.
- Tài liệu: `docs/user-guide/hop-tep-ai.md` (mục báo giá) và changelog cần cập nhật theo hành vi mới.

## Câu hỏi còn mở

- Mức 8% có được gia hạn sang năm 2027 không: chưa kiểm văn bản gốc. Câu trả lời không đổi hướng đã chọn, vì thuế suất vẫn do người duyệt chốt.
