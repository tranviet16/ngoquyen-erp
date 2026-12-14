# Tổng hợp tranh luận ba phương án — ghi thanh toán NCC từ báo cáo đối chiếu ngân hàng (09/12/2026)

Người phân xử: kongming (chỉ tư vấn, không sửa kế hoạch hay code). Đầu vào: gói bằng chứng, ba phương án ứng viên, `plan.md`, phase 1–7, biên bản phân xử phản biện. Mọi `file:line` dưới đây đã đọc lại trên repo hôm nay, trừ chỗ ghi "chưa kiểm". Không có tên, mã hay số tiền thật.

## 1. Kết luận

- **Giữ kiến trúc của kế hoạch hiện tại**: hai đợt, hai bảng gán, bộ khớp ưu tiên NCC, bảng lô + bảng liên kết riêng, kế hoạch và mã xem trước dựng ngoài transaction, ghi qua `LedgerService.create(data, tx)`, hoàn tác theo lô. Không phương án nào chỉ ra lỗi ở khung này.
- **Sửa hai chỗ sai của phase 6**: bỏ khóa advisory toàn cục (trái `docs/code-standards.md:304`), và viết lại thiết kế audit (tiền đề "bọc `bypassAudit` thì lô lỗi không để lại audit" sai theo `lib/prisma.ts:21–35, 175–189`).
- **Lấy từ các phương án sáu điểm nhỏ**: ngày cắt bỏ dòng ghi từ ngân hàng (cả ba); mục "Trước mốc" tách riêng ở tầng view (PA3); danh sách lô hiện cả ở trang `/hop-tep-ai` (cả ba); chỉ tính dòng sổ *chưa dùng* khi chặn trùng (PA2, PA3); cảnh báo sổ nhân công (cả ba); tập kỳ ghi đè bằng đúng tập sẽ đông cứng lại và mốc null thì từ chối (PA2).
- **Không lấy**: cột trên `ledger_transactions` (PA1), sửa `lib/prisma.ts` (PA2), guard đóng đợt (PA2), gỡ kỳ tháng khi hoàn tác (PA2, PA3), bảng gán theo cặp (PA1), chỉ ghi từ tệp chủ tải (PA3), tầng khớp liên kết thứ hai (PA3).
- Công sức gần như không đổi: phase 3 thêm khoảng 0,25 ngày, phase 6 bớt phần audit tay và thêm ba kiểm nhỏ.

## 2. Đồng thuận (ba phương án và kế hoạch hiện tại)

- Hai đợt phát hành; migration chỉ thêm; sao lưu production trước mỗi migration.
- Không lọc bộ khớp theo NCC, chỉ ưu tiên dòng cùng NCC và gắn cờ "khớp dòng của NCC khác"; không nới cửa sổ nào.
- Thứ tự phạm vi: quy tắc `out_of_scope` của chủ thắng gán người nhận.
- NCC chỉ đến từ gán chủ đã lưu, so khớp chính xác, không gợi ý mờ, sửa gán là `update` tại chỗ.
- Giải mã TCVN3 ô TK đối ứng trước khi tách mã; bản đọc giữ dòng hoàn tiền / đảo; nâng phiên bản bản đọc lên 2.
- Một hàm nạp ngữ cảnh dùng chung cho báo cáo, xem trước quy tắc và kế hoạch ghi, kèm test hai màn hình cho cùng trạng thái.
- Dựng đối chiếu ngoài transaction; trong transaction chỉ khóa NCC theo id tăng dần, kiểm lại rẻ, rồi ghi; lỗi bất kỳ thì cả lô quay lui.
- UNC trước mốc không bao giờ ghi; instance ghi đè tạo cục bộ, chỉ dùng sau khi tự kiểm ngày sau mốc, vì ghi đè bỏ qua cả guard mốc (`lib/vat-tu-ncc/period-lock.ts:114`).
- Không sửa `period-lock.ts` hay `material-ledger-service.ts`; dùng `lockedKindOf` và `refreezeSignedPeriodsFrom` (`locked-delivery-edit.ts:47, 218`).
- Cổng quyền thật duy nhất là `requireAiOwner`; mọi xác nhận nằm trong mã do máy chủ tính lại.
- Khóa UNC tính từ nội dung, không theo dòng Excel; unique một phần ở DB; lô sống độc lập với tệp nguồn.
- Đo thời gian giữ khóa trước khi phát hành đợt 2; vượt ngưỡng thì hạ trần lô.

## 3. Phán quyết từng điểm bất đồng

| # | Phán quyết | Bằng chứng | Thắng |
|---|---|---|---|
| 1 | **Giữ bảng `bank_payment_links` riêng.** Cột trên dòng sổ buộc sửa đường ghi P0 dùng chung với sổ nhân công, vì `createRow` chỉ ghi các trường nêu tên. Lý do chính của PA1 ("bộ khớp là nguồn sự thật, không cần liên kết") không đứng: UNC số tròn chưa rõ công trình không được khớp, nên dòng vừa ghi với công trình chủ chọn ở dòng có thể mở lại thành "Chưa ghi nhận". Bước `bank_link` tất định và ảnh chụp vẫn cần; dòng có kiểu, FK, CHECK là chỗ chứa tốt hơn JSON trong lô | `lib/ledger/ledger-service.ts:213–245`; `reconcile-match.ts:59`; tiền lệ cột nguồn gốc `schema.prisma:1243–1259` (PA1 có lý, nhưng chưa đủ để đổi) | Hiện tại, PA2, PA3 |
| 2 | **Khóa gồm người nhận và mã** (như hiện tại). Khóa của PA2 đánh số trong nhóm cùng (ngày, tiền, diễn giải): một dòng mới cùng phần đầu làm lệch số thứ tự của dòng đã ghi. Với khóa hiện tại, số thứ tự chỉ phân biệt các dòng giống hệt mọi trường, vốn hoán đổi được. **Không thêm tầng khớp thứ hai** của PA3: khi khóa trôi, dòng sổ ở lại bể khớp và lượt 1:1 nhận nó; còn sót thì chặn "cùng NCC, cùng số tiền, ±10 ngày" bắt. Thêm: mô-đun khóa tự chuẩn hóa (không dùng chung `payeeKeyOf` / `normalizeDesc`), có test giá trị cố định | Gói §3 (154/154 khớp diễn giải; 14 cặp lặp); `bank-ledger-parse.ts:6` (thứ tự trong ngày không cố định). Độ ổn định của cột "Ông bà" giữa hai lần xuất chưa đo | Hiện tại, PA1, PA3 |
| 3 | **`loadCutoff` bỏ dòng có liên kết** (làm vô điều kiện ở phase 5). "Sau ngày dữ liệu ERP" sau mốc: thiết kế là **ghi được, có một ô xác nhận theo nhóm**, không cần cờ lô. Bật hay không tùy câu hỏi 1; nếu chủ chọn "đội vẫn nhập tay" thì giữ chặn với lý do "chờ đội nhập". Chỉ là một điều kiện ở phần thuần | `reconcile-erp-source.ts:61–73` (ngày cắt = ngày `thanh_toan` vật tư lớn nhất); gói §3: 9 dòng nhập tay sau mốc so với 27 UNC sau mốc | PA1, PA3 (cách xác nhận của PA3) |
| 4 | **Chấp nhận giới hạn audit chung của dự án, cộng một dòng audit bù.** Không bọc `bypassAudit`, không tự ghi `tx.auditLog.create`: dòng sổ, liên kết, lô đều tạo bằng `create` một dòng, audit tự động lo. Lô lỗi: sau rollback ghi một dòng `writeAuditLog` (action `write_rolled_back`) nêu người, tệp, khoảng thời gian, id đã tạo rồi quay lui. Kiểm hết mọi dòng trước lần ghi đầu để lô lỗi hiếm. Sửa `lib/prisma.ts` (PA2) chạm client của mọi module và lỗi ở đó làm mất audit im lặng: là việc hạ tầng riêng, ngoài phạm vi | `lib/prisma.ts:21–35, 100–114, 175–189`; `ledger-service.ts:222, 339`; `auto-monthly-period.ts:101`; `lib/audit.ts:14`; `code-standards.md:215` | PA1, PA3 (một dòng bù như PA3) |
| 5 | **Giữ kỳ tháng và phiếu đã vào sổ khi hoàn tác.** Đây là hành vi chuẩn của mọi phát sinh sau mốc, xóa tay một dòng nhập tay cũng để lại y như vậy, và lần ghi kế tiếp trong tháng tạo lại đúng trạng thái đó. Gỡ kỳ cần đường xóa mới trong máy kỳ P0. Thêm: lô lưu `sideEffects` để màn hoàn tác nói rõ kỳ nào được giữ | `auto-monthly-period.ts:2–5, 81–128`; `ledger-service.ts:318–344` | Hiện tại, PA1 |
| 6 | **Trần 25, CHECK DB tới 50, nâng sau khi đo.** Không có số đo nào ủng hộ 40 hay 50; khối lượng thật khoảng 14 UNC mỗi tháng, hiện có 27 UNC sau mốc. Trong transaction: `lockSuppliers` mọi NCC → kiểm lại theo dòng → nhả liên kết chết → tạo lô → từng dòng `create` sổ + liên kết → đông cứng lại theo cặp. **Bỏ khóa advisory toàn cục**: cùng UNC thì cùng NCC nên khóa NCC đã tuần tự hóa, unique một phần là chốt cuối. Hoàn tác khóa dòng lô `FOR UPDATE` trước, rồi khóa NCC | `code-standards.md:299–306`; `period-lock.ts:48–54`; `material-ledger-service.ts:26` | Hiện tại (trần), PA2 (không khóa toàn cục) |
| 7 | **Giữ ô tick thêm khi người tải khác chủ**, lô lưu người tải và băm tệp. Chỉ ghi từ tệp chủ tải không tăng an toàn thật: tệp vẫn do kế toán xuất, chủ tải hộ không chứng minh tệp nguyên vẹn. Chốt thật là gán của chủ, bản xem trước và các chặn trùng | `inbox-store.ts:112–117` (người tải và chủ là hai vai); chủ đã nhận tệp từ kế toán (gói §1) | Hiện tại |
| 8 | **Tách mục "Trước mốc chuyển đổi — chỉ xem" ở tầng view**, không thêm trạng thái bộ khớp. 129/156 UNC có ngày ≤ mốc; để chung thì các dòng ghi được bị chìm. Tách ở `reconcile-view.ts` giữ nguyên mốc đối chứng của bộ khớp; lý do chặn `before_cutover` ở phase 6 vẫn giữ | Gói §3; `reconcile-match.ts:5–9` (trạng thái hiện có) | PA3 (ý), làm nhỏ hơn |
| 9 | **Giữ hai bảng gán.** Đúng mô hình của quyết định 08/12 (người nhận → NCC); mỗi tháng chỉ phải gán tên mới hoặc mã mới, còn khóa cặp bắt gán lại mỗi tổ hợp mới của tên và mã đã biết | Gói §2, §3 (61 tên, 26 mã, 77 cặp) | Hiện tại, PA3 |
| 10 | **Chỉ chặn ở phía ghi; không thêm guard đóng đợt.** Production chưa có đợt nào; guard chèn vào đường P0 của module khác, và khi chặn nhầm thì lối ra duy nhất là hoàn tác lô (đợt đã duyệt không bỏ dòng được). Phát hiện sau qua chiều ngược và hướng dẫn | `payment-ledger-sync.ts:30–33, 46, 50–88`; biên bản phân xử ("`payment_rounds` rỗng") | Hiện tại |
| 11 | **Không đặt `status`: dùng mặc định `pending` như nhập tay.** Schema, `transactionSchema` và `createRow` đều mặc định `pending`; Hộp tệp AI đã ghi dòng sổ với `pending`; không truy vấn tổng hợp nào đọc trường này, chỉ lưới nhập liệu hiện nó. `approved` là dấu của dòng tự sinh | `schema.prisma:1238`; `lib/cong-no-vt/schemas.ts:42`; `ledger-service.ts:242`; `lib/hop-tep-ai/delivery-commit.ts:178`; `payment-ledger-sync.ts:75`; `app/(app)/cong-no-vt/nhap-lieu/page.tsx:60` | Không cần hỏi chủ |

**Điểm 12 — chỗ khác cần sửa trong kế hoạch hiện tại:**

| # | Vấn đề | Bằng chứng | Sửa |
|---|---|---|---|
| 12a | Danh sách lô chỉ hiện "trên mọi báo cáo sổ ngân hàng": khi không còn tệp sổ ngân hàng nào mở (đúng tình trạng production sau khi bỏ tệp #9) thì không có chỗ hoàn tác | `inbox-store.ts:126–130`; có `app/(app)/hop-tep-ai/page.tsx` | Một component, hiện ở trang báo cáo và trang `/hop-tep-ai` (nhánh chủ) |
| 12b | Chặn 2 tính mọi dòng `thanh_toan` cùng NCC, cùng số tiền, ±10 ngày, kể cả dòng đã thuộc về UNC khác trong tệp: hai lần trả bằng nhau cách dưới 10 ngày thì lần hai bị chặn vĩnh viễn | Phase 6 dòng 32; cờ `used` ở `reconcile-work.ts:22` | Chỉ tính dòng chưa được UNC nào trong tệp dùng (khớp hoặc liên kết) |
| 12c | Kiểu hỏng 2 nêu cả sổ nhân công, nhưng phase 6 không đọc sổ nhân công | Gói §5.2; `lib/cong-no-nc/labor-ledger-service.ts` | Cảnh báo cần tick (không chặn cứng: id bên nhận ở sổ nhân công thuộc không gian khác, chỉ so được số tiền) |
| 12d | Danh sách ghi đè chỉ gồm kỳ *phủ* ngày, nhưng đông cứng lại đụng mọi kỳ đã ký có ngày cuối ≥ ngày ghi | `locked-delivery-edit.ts:225–232` | Danh sách ghi đè của một cặp = đúng tập mà `refreezeSignedPeriodsFrom` sẽ đông cứng |
| 12e | "`cutover` không xảy ra vì đã chặn ở kế hoạch" là kiểm ngoài khóa; mốc null được coi là "không có mốc" | `locked-delivery-edit.ts:48–49`; `pair-scope.ts:113–121` | Dưới khóa: mốc null → từ chối cả lô; mỗi dòng ghi đè phải ra `"signed"`, ra `"cutover"` → hủy lô |
| 12f | Revalidate chỉ nêu `REVALIDATE_PATHS`, thiếu `/vat-tu-ncc/<NCC>` | `material-ledger-service.ts:44–48` | Revalidate thêm layout của từng NCC trong lô |
| 12g | `transactionSchema` bắt buộc `entityId` dương; kế hoạch chỉ nói "Chủ thể do service suy" | `schemas.ts:31`; `delivery-commit.ts:165–179` | Truyền Chủ thể của công trình (kế hoạch đã nạp để hiện) rồi mới parse |
| 12h | Cảnh báo "sẽ tạo kỳ tháng" tả chung chung | `auto-monthly-period.ts:45` (`monthsToCreate`, thuần, đã xuất) | Dùng `monthsToCreate` + `loadPeriodBoundsContext`, không chép điều kiện |

## 4. Danh sách sửa kế hoạch

### `plan.md`

1. Tổng quan, gạch đầu dòng Đợt 2: sau "chủ tick các UNC «Chưa ghi nhận» sau mốc" thêm "(và «Sau ngày dữ liệu ERP» sau mốc nếu chủ chọn ở nghiệm thu đợt 1)".
2. Bảng Quyết định kiến trúc, sửa các hàng:
   - **Dòng ghi được**: bỏ "(không gồm «Sau ngày dữ liệu ERP»)"; thay bằng "«Sau ngày dữ liệu ERP» sau mốc: theo câu trả lời của chủ ở phase 4; mặc định đề xuất là ghi được với một ô xác nhận nhóm".
   - **Chặn khoản đã ghi theo đường khác**: thêm "chỉ tính dòng sổ chưa được UNC nào trong tệp dùng".
   - **Cảnh báo cần tick**: thêm "sổ nhân công có `thanh_toan` cùng số tiền ±10 ngày" và "nhóm «Sau ngày dữ liệu ERP»" (nếu bật).
   - **Ghi sổ**: xóa "advisory lock →"; chuỗi còn "`lockSuppliers` → kiểm lại theo dòng → `LedgerService.create` từng dòng → liên kết → đông cứng lại". Thêm "không thêm khóa toàn cục (`docs/code-standards.md:304`)".
   - **Audit**: thay cả ô bằng "`withUserContext(ownerId)`; mọi ghi dùng `create` / `update` một dòng nên audit tự động ghi đủ, không bọc `bypassAudit`. Audit tự động không quay lui theo transaction (giới hạn chung, `lib/prisma.ts:25–35`): lô lỗi được đánh dấu bằng một dòng audit bù ghi sau rollback".
   - **Kỳ đã ký sau mốc**: thêm "danh sách ghi đè của một cặp = mọi kỳ đã ký có ngày cuối ≥ ngày ghi sớm nhất (đúng tập sẽ đông cứng lại); mốc null → từ chối".
   - **Chống ghi trùng**: thêm "mô-đun khóa tự chuẩn hóa, có test giá trị cố định".
   - **Lô**: sửa thành "danh sách lô chung trên mọi báo cáo sổ ngân hàng **và trang `/hop-tep-ai`**"; thêm "lô lưu `sideEffects` (kỳ tháng đã tạo, số phiếu chờ đã vào sổ)".
   - **Hoàn tác**: thêm "khóa dòng lô `FOR UPDATE` rồi khóa NCC".
3. Bảng Quyết định kiến trúc, thêm hai hàng:
   - **Ngày cắt**: "`loadCutoff` bỏ dòng sổ có liên kết ngân hàng, nên ghi từ báo cáo không dời «ngày dữ liệu ERP»".
   - **Trạng thái dòng sổ**: "không đặt `status`; mặc định `pending` như nhập tay".
4. Tiêu chí thành công:
   - Dòng "lô lỗi giữa chừng không để lại dòng sổ, liên kết, lô hay audit" sửa thành "… không để lại dòng sổ, liên kết hay lô; có đúng một dòng audit bù nêu lần ghi lỗi".
   - Thêm: "Ghi một lô không làm UNC nào khác đổi trạng thái (ngày cắt không dời)".
   - Thêm: "UNC trước mốc nằm ở mục riêng, không lẫn với các dòng ghi được".
5. Bảng Red Team Review, cột "Xử lý":
   - #3: "ngày cắt bỏ dòng ghi từ ngân hàng; «Sau ngày» theo lựa chọn của chủ; chiều ngược theo `wholeBook`".
   - #6: bỏ ngụ ý khóa toàn cục, giữ "kế hoạch ngoài transaction, kiểm lại theo dòng, trần 25, đo".
   - #11: "audit tự động + một dòng audit bù khi lô lỗi; test lỗi giữa lô".
   - #12: thêm "lô lưu `sideEffects`".
6. Validation Log: thêm phiên "2026-12-09 (tổng hợp tranh luận)" ghi các phán quyết ở mục 3 và hai câu hỏi ở mục 5 (trạng thái: chờ chủ), kèm liên kết tới báo cáo này.
7. Bảng Phases: phase 3 thành 2d; các phase khác giữ. Câu "Phụ thuộc": thêm `app/(app)/hop-tep-ai/page.tsx` vào danh sách tệp phase 6 sửa.

### `phase-01-doc-so-chi-tiet-tai-khoan.md`

Không sửa. Giữ `account_detail` + cờ `wholeBook`; loại sổ mới `account_detail_all` của PA2 / PA3 tương đương, không đáng đổi.

### `phase-02-gan-nguoi-nhan-va-ma-doi-tuong.md`

1. Mục `payee-normalize.ts`: thêm câu "Khóa UNC (phase 5) không gọi các hàm này; đổi cách chuẩn hóa ở đây không được làm đổi khóa".
2. Còn lại giữ nguyên, kể cả xóa mềm (cần để đưa một người nhận về "chưa gán"; đánh dấu "không phải NCC" sẽ đẩy UNC ra ngoài phạm vi).

### `phase-03-khop-theo-ncc-va-bao-cao.md`

1. Công: 1,75d → 2d.
2. Yêu cầu, thêm mục **Trước mốc chuyển đổi**: "View tách UNC chưa khớp có ngày ≤ mốc thành mục riêng «Trước mốc chuyển đổi — chỉ xem, đối chiếu tay», thu gọn sẵn. Trạng thái của bộ khớp không đổi. Mốc lấy bằng `getMaterialCutoverDate`; mốc null hoặc lỗi `cutover_invalid` thì không tách và hiện một dòng chú thích."
3. Tệp:
   - `reconcile-context.ts`: trả thêm `cutover: string | null`.
   - `reconcile-view.ts`, `reconcile-report-types.ts`: thêm mục và hai số đếm "Chưa ghi nhận sau mốc", "Sau ngày dữ liệu ERP".
   - `bank-reconcile-tables.tsx`, `bank-reconcile-summary.tsx`, `reconcile-export-sheets.ts`: mục mới; Excel thêm cột "Trước mốc".
   - Nên làm cùng cơ chế: chiều ngược chia hai nhóm trước / sau mốc, nhóm trước mốc thu gọn.
4. Test: thêm unit view (UNC ngày = mốc vào mục trước mốc; ngày mốc + 1 ở lại; mốc null không tách). Test đối chứng bộ khớp không đổi.

### `phase-04-phat-hanh-dot-1.md`

1. Bước 5: thêm mục 5 "chủ trả lời hai câu hỏi ở mục 5 của báo cáo tổng hợp, đọc trên số thật; ghi câu trả lời vào Validation Log **trước khi bắt đầu phase 6**".
2. Bước 6: thay "(đợt 2 không ghi các dòng này — xem rủi ro phase 6)" bằng "(quyết định ghi hay không: câu hỏi 1)"; thêm số đếm "UNC ở mục Trước mốc".

### `phase-05-khoa-unc-va-bang-lo.md`

1. Ngữ cảnh, dòng Audit: sửa thành "`create` / `update` một dòng luôn được audit tự động, kể cả trong `bypassAudit`; dòng audit ghi bằng kết nối riêng, không quay lui theo transaction (`lib/prisma.ts:21–35, 175–210`)".
2. Yêu cầu, thêm: "`loadCutoff` và `latestByProject` bỏ dòng sổ có liên kết ngân hàng (mọi trạng thái liên kết), để ghi từ báo cáo không dời ngày cắt."
3. Migration, bảng `bank_payment_batches`: thêm `sideEffects jsonb NOT NULL DEFAULT '{}'`.
4. Model: thêm quan hệ ngược `bankPaymentLink BankPaymentLink?` trên `LedgerTransaction` (chỉ trong schema Prisma, không thêm cột vào `ledger_transactions`).
5. `bank-payment-key.ts`: thêm "tự chuẩn hóa diễn giải, người nhận và mã bằng hàm riêng trong tệp này; test giá trị cố định cho ít nhất ba khóa mẫu (dữ liệu giả)".
6. `bank-payment-links.ts`:
   - `loadLiveLinks(keys, ledgerIds)`: nạp liên kết sống theo khóa của tệp **và** theo id dòng sổ trong lát ERP.
   - "Liên kết sống" khi đọc luôn nghĩa là `releasedAt IS NULL` và dòng sổ chưa xóa mềm.
   - `releaseDeadLinks` nhả từng liên kết bằng `update` một dòng (audit tự động).
7. Sửa `reconcile-erp-source.ts`: `loadCutoff` thêm điều kiện `bankPaymentLink: { is: null }`.
8. `reconcile-view.ts` / `reconcile-explain.ts`, thêm hai nhãn:
   - UNC khớp qua lượt thường với dòng sổ có liên kết sống mà khóa không có trong tệp: "khớp dòng ghi từ sổ ngân hàng, lô #N (diễn giải hoặc người nhận trong tệp đã đổi)".
   - Chiều ngược gặp dòng như vậy không có UNC: "ghi từ sổ ngân hàng, lô #N — tệp này không có UNC đó".
9. Test, thêm: ghi một dòng có ngày sau ngày cắt rồi nạp lại → ngày cắt không đổi (integration); UNC cùng ngày, tiền, người nhận nhưng diễn giải khác → khớp thường và mang nhãn lô.

### `phase-06-xem-truoc-ghi-va-hoan-tac.md`

1. Ngữ cảnh: xóa dòng "Audit trong transaction: `bypassAudit` + `tx.auditLog.create` …". Thay bằng "Audit: tự động cho mọi `create` / `update` một dòng, không quay lui theo transaction (`lib/prisma.ts:21–35, 175–210`); dòng audit bù bằng `writeAuditLog` (`lib/audit.ts:14`)".
2. **Dòng ghi được**:
   - Gạch đầu dòng 1: bỏ "**không** gồm «Sau ngày dữ liệu ERP» (nên ngày cắt không dời vì ghi)". Thay bằng "`missing`; thêm `after_cutoff` khi chủ chọn phương án A ở câu hỏi 1 (một hằng ở phần thuần). Ngày cắt không dời vì `loadCutoff` bỏ dòng có liên kết."
   - Gạch đầu dòng 2: thêm "Mốc null → không dòng nào ghi được".
   - Chặn 2: sau "cùng số tiền ở TT hoặc HĐ trong ±10 ngày" thêm "và chưa được UNC nào khác trong tệp dùng (khớp hoặc liên kết)"; áp tương tự cho vế NCC khác cùng công trình.
3. **Cảnh báo cần xác nhận**, thêm:
   - 4. Sổ nhân công có `thanh_toan` cùng số tiền (TT hoặc HĐ) trong ±10 ngày: nêu dòng.
   - 5. (Nếu bật) nhóm «Sau ngày dữ liệu ERP»: "đội chưa nhập tới ngày này; ghi từ đây thì đội không nhập tay các khoản này".
   - Cảnh báo 2: ghi rõ "dự đoán bằng `monthsToCreate` + `loadPeriodBoundsContext`".
   - Giao diện gom ô tick theo nhóm cảnh báo; dữ liệu gửi lên vẫn là `{ bankKey, warningCode }[]`.
4. **Kỳ đã ký**: thay "được liệt kê kèm kỳ (`findSignedPeriodCovering`)" bằng "được liệt kê kèm **mọi kỳ đã ký của cặp có ngày cuối ≥ ngày ghi sớm nhất** (cùng truy vấn với `refreezeSignedPeriodsFrom`)". Thay câu "`cutover` không xảy ra …" bằng "Dưới khóa, mỗi dòng ghi đè gọi lại `lockedKindOf`: phải ra `signed`; ra `cutover` thì hủy cả lô".
5. **Dòng sổ được ghi**: thêm "`entityId` = Chủ thể của công trình (kế hoạch đã nạp), truyền trước khi parse; không đặt `status` (mặc định `pending`)".
6. **Toàn vẹn → Trong transaction**, viết lại:
   - Xóa "advisory lock `hashtext('hop-tep-ai:bank-payment-write')` →".
   - Xóa toàn bộ đoạn từ "Mọi ghi trong khung chạy dưới `bypassAudit` …" đến "… đọc trước / sau trong transaction để biết."
   - Thay bằng: "Kiểm hết mọi dòng trước lần ghi đầu tiên. Lô, liên kết và dòng sổ tạo bằng `create` một dòng; audit tự động ghi mỗi bản ghi một dòng, các ghi phụ (kỳ tháng, phiếu chờ) giữ audit tự động, đông cứng lại tự ghi audit của nó. Đọc tập kỳ của các cặp trước và sau để lưu `sideEffects`. Nếu transaction ném lỗi: sau rollback ghi một dòng `writeAuditLog` (`tableName: "bank_payment_batches"`, `action: "write_rolled_back"`) gồm id tệp, số dòng, giờ bắt đầu và kết thúc, id các dòng sổ đã tạo rồi quay lui, thông báo lỗi."
   - Câu "Hai lần ghi đồng thời …": sửa thành "khóa NCC (cùng UNC thì cùng NCC) + unique một phần; lỗi P2002 trên khóa đổi thành «UNC vừa được ghi ở lô khác — xem trước lại»".
   - Kiểm lại chặn 2 dưới khóa: truy vấn lại rồi loại các id mà kế hoạch đã ghi nhận là đã dùng; phần còn lại phải rỗng.
7. **Danh sách lô và hoàn tác**:
   - Câu đầu: thêm "và ở trang `/hop-tep-ai` (chỉ nhánh chủ), kể cả khi không còn tệp sổ ngân hàng nào".
   - Xác nhận hoàn tác: thay "cùng khuôn mã + khóa" bằng "cùng khuôn mã; trong transaction `SELECT … FOR UPDATE` dòng lô (phải chưa hoàn tác), rồi `lockSuppliers` theo NCC trong ảnh chụp ∪ NCC hiện tại của dòng".
   - Thêm: "xem trước hoàn tác liệt kê kỳ tháng trong `sideEffects` của lô và nói rõ chúng được giữ".
8. **Tệp**:
   - `bank-payment-write-service.ts`: revalidate thêm `revalidatePath("/vat-tu-ncc/<NCC>", "layout")` cho từng NCC của lô.
   - `bank-payment-batches.tsx`: dùng ở `bank-reconcile-report.tsx` và `app/(app)/hop-tep-ai/page.tsx`.
9. **Các bước**, thêm bước trước PR: "Chạy `buildWritePlan` (chỉ đọc) trên tệp thật với bản dev copy, ngoài repo; ghi số dòng ghi được và số dòng theo từng lý do chặn / cảnh báo vào phase này. Nếu ≥ 1/3 dòng sau mốc bị chặn vì trùng số tiền thì dừng, xem lại với chủ."
10. **Test**:
    - "mỗi dòng sổ, liên kết, lô có đúng một dòng audit": giữ nguyên (audit tự động).
    - Ca lỗi giữa lô: tiêm lỗi bằng spy cho `LedgerService.prototype.create` ném ở lần gọi thứ ba. Kỳ vọng: không còn dòng sổ, liên kết, lô; có đúng một dòng audit `write_rolled_back`. Bỏ kỳ vọng "không dòng audit nào".
    - Thêm: client gửi `overrideLocked` cho UNC trước mốc → từ chối; mốc null → từ chối; hai UNC cùng NCC cùng số tiền cách 5 ngày, lô trước đã ghi một → UNC còn lại vẫn ghi được; sổ nhân công cùng số tiền → thiếu xác nhận thì từ chối; danh sách ghi đè thiếu một kỳ đã ký sau ngày ghi → từ chối; hai lệnh hoàn tác song song → đúng một lệnh thành công.
    - Nếu bật «Sau ngày»: ghi được khi có xác nhận nhóm, thiếu thì từ chối.
11. **Rủi ro**: xóa hàng cuối ("Nhiều UNC sau mốc nằm ở «Sau ngày dữ liệu ERP» …"), vì đã thành câu hỏi 1. Thêm hàng: "Lô lỗi để lại audit tự động của bản ghi đã quay lui | Nhật ký có `create` không có bản ghi | Dòng audit bù nêu khoảng thời gian và id; giới hạn chung của dự án".

### `phase-07-phat-hanh-dot-2.md`

1. Bước 4, sửa hai dòng kiểm:
   - "số audit mới khớp số dòng sổ + liên kết + lô": thêm "cộng audit của ghi phụ (kỳ tháng, phiếu chờ, đông cứng lại); không có dòng `write_rolled_back` nào chưa giải thích".
   - "chiều ngược không liệt kê dòng ghi từ ngân hàng": sửa thành "… của các UNC có trong tệp; dòng của UNC không có trong tệp mang nhãn lô".
2. Bước 4, thêm: "ngày cắt («ngày dữ liệu ERP») trước và sau các lô không đổi".
3. Rollback, mục Code: thêm "bản đợt 1 không bỏ dòng ghi từ ngân hàng khỏi ngày cắt, nên ngày cắt có thể nhảy tới ngày dòng đã ghi mới nhất (chỉ ảnh hưởng hiển thị)".

## 5. Câu hỏi cho chủ

**Câu 1 — Từ nay ai ghi thanh toán chuyển khoản trả NCC?** Hỏi lúc nghiệm thu đợt 1, kèm số thật "X trong 27 UNC sau mốc đang ở «Sau ngày dữ liệu ERP»" (các UNC mới hơn khoản thanh toán mới nhất đội đã nhập).
- **A. Chủ ghi từ báo cáo, đội ngừng nhập tay UNC trả NCC.** UNC «Sau ngày dữ liệu ERP» sau mốc ghi được, sau một ô xác nhận "đội chưa nhập các khoản này". Nếu sau đó đội vẫn nhập trùng, khoản trùng hiện ở chiều ngược của tệp xuất kế tiếp.
- **B. Đội vẫn nhập tay.** Chỉ «Chưa ghi nhận» ghi được; các UNC mới nhất chờ đội nhập, báo cáo ghi lý do "chờ đội nhập".
- Khuyến nghị: **A**. Sau mốc đội mới nhập 9 khoản trong khi sổ ngân hàng có 27 UNC; theo B, phần lớn UNC mới nhất (đúng phần chủ cần ghi) sẽ không ghi được. Nếu X gần 0 thì hai phương án như nhau và giữ B.

**Câu 2 — Nhật ký khi một lô ghi bị lỗi giữa chừng.** Khi lô lỗi, sổ công nợ quay lui sạch (không dòng nào được ghi), nhưng nhật ký thao tác vẫn giữ các dòng "đã tạo" của những bản ghi đã quay lui. Đây là giới hạn chung của cả hệ thống hiện nay, không riêng tính năng này.
- **A. Chấp nhận, thêm một dòng nhật ký "lô ghi lỗi, đã quay lui"** nêu rõ thời điểm và các bản ghi liên quan. Không sửa hạ tầng.
- **B. Sửa hạ tầng nhật ký để quay lui theo giao dịch.** Là một việc riêng (khoảng 1 ngày, chạm phần dùng chung của mọi module, cần duyệt riêng), làm trước đợt 2.
- Khuyến nghị: **A**. Bản xem trước kiểm hết trước khi ghi nên lô lỗi hiếm; B đổi phần lõi của mọi module để giải quyết một trường hợp hiếm.

Không cần hỏi chủ: trạng thái dòng sổ (`pending`, như nhập tay), trần lô (25), tệp do người khác tải (giữ ô tick), kỳ tháng khi hoàn tác (giữ, đã chốt ở phản biện #12).

## 6. Rủi ro còn lại / câu hỏi chưa giải

**Rủi ro:**
- **Thời gian giữ khóa chưa đo.** Phần nặng nhất là tự tạo kỳ tháng kèm đưa phiếu chờ vào sổ, đông cứng lại, và mỗi `create` thêm một lượt ghi audit trên kết nối riêng. Phép đo ở phase 6 phải gồm một lô có cả ba.
- **Khe tranh chấp còn lại.** Giữa lúc kiểm lại và commit, người khác vẫn ghi được khoản trùng dưới một NCC không bị khóa, ở sổ nhân công, hoặc thêm dòng đợt thanh toán. Không có khóa toàn cục (theo chuẩn) nên chỉ phát hiện sau, qua chiều ngược.
- **Đợt thanh toán lập và đóng sau khi đã ghi từ ngân hàng** tạo dòng trùng; chỉ hướng dẫn và chiều ngược đỡ. Khi module đợt thanh toán bắt đầu được dùng trên production, xem lại guard ở bước đóng đợt (điểm 10).
- **Khóa UNC trôi khi kế toán sửa "Ông bà" hoặc diễn giải giữa hai lần xuất.** Độ ổn định của cột "Ông bà" chưa đo (tệp cũ không có cột này). Hai lớp sau (lượt 1:1, chặn ±10 ngày) đỡ; UNC số tròn chưa rõ công trình chỉ còn lớp chặn.
- **Ghi vào kỳ chưa ký nằm trước một kỳ đã ký** không qua đường ghi đè và không đông cứng lại kỳ sau. Đây là hành vi sẵn có của đường nhập tay (`period-lock.ts:116` chỉ xét kỳ phủ ngày); kế hoạch không đổi nó. Production hiện chưa có kỳ đã ký nào sau mốc.
- **Phương án A của câu 1 làm ngày cắt đứng yên** khi đội ngừng nhập: mọi UNC mới đều là «Sau ngày» và cần ô xác nhận nhóm mỗi lần. Chấp nhận được; xem lại nhãn sau vài tháng dùng.
- **Phán quyết điểm 1 có thể lật** nếu `releaseDeadLinks` và phép nối "liên kết sống" tỏ ra rối khi viết code, hoặc nếu màn hình khác (lưới sổ công nợ) cần biết dòng nào ghi từ ngân hàng. Khi đó hai cột trên dòng sổ của PA1 là lựa chọn thay thế, có tiền lệ ở `schema.prisma:1243–1259`.

**Chưa giải:**
1. UNC "chỉ có ở Chi tiền Dự án" có nên ghi vào sổ NCC không? Kế hoạch giữ là không ghi. PA3 nêu nguy cơ đếm hai lần nếu có báo cáo cộng cả hai nguồn; chưa kiểm.
2. Cột "Mã CT" của mẫu mới có dữ liệu ở dòng 331 không (PA1, PA3 nêu)? Gói bằng chứng không nói; kiểm ở bước kiểm tệp thật của phase 1.
3. Ngày lớn nhất của 9 dòng `thanh_toan` nhập tay sau mốc (ngày cắt thật) chưa đo; đợt 1 sẽ hiện.
4. Sổ nhân công trên production có dòng `thanh_toan` nào trong kỳ của tệp không? Nếu không, cảnh báo 4 không bao giờ bật, vẫn giữ vì rẻ.
5. Chưa kiểm lại các trích dẫn `payment-service.ts:515, 583, 732` và `module-release-entrypoints.test.ts:152–179, 274–292` của phase 6; phán quyết ở trên không dựa vào chúng.
