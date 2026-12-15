# Pha 1 — Bảng cặp, gợi ý theo tên, phân lớp mã

## Đọc trước
- `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-mapping-section.tsx`, `bank-mapping-panel.tsx`, `bank-mapping-saved.tsx`
- `lib/hop-tep-ai/bank-reconcile/payee-normalize.ts`, `reconcile-data.ts` (`mappingPanelOf`), `reconcile-report-types.ts`
- `lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions.ts` (`saveBankPayeeMappings`, `saveBankObjectCodeMappings`)
- `lib/master-data/name-match.ts` (`normalizeRecordName`: bỏ dấu, đ→d)
- `docs/user-guide/hop-tep-ai.md` §4f (khoảng dòng 230–311)

## Không đụng
`mapping-service.ts`, `bank-payment-key.ts`, `payable-scope.ts`, `resolveParties`, `prisma/schema.prisma`, bộ khớp.
Gợi ý không bao giờ vào `resolveParties`, bộ khớp hay bản Excel.

## 1. `lib/hop-tep-ai/bank-reconcile/name-similarity.ts` (thuần)
- `nameTokens(name)`: `normalizeRecordName`, dấu câu và `&` thành khoảng trắng, tách token.
- Mở viết tắt (bảng nhỏ): tm→thuong mai, dv→dich vu, xd→xay dung, vlxd→vat lieu xay dung, vl→vat lieu, sx→san xuat,
  kd→kinh doanh, dt→dau tu, pt→phat trien, hp→hai phong, xl→xay lap, tv→tu van, cn→cong nghe. KHÔNG mở `vt`
  (vật tư / vận tải lẫn nhau).
- Bỏ phần pháp lý: viết tắt cty, ctcp, cp, tnhh, mtv, dntn, hkd; cụm viết đủ Đcong tyĐ, Đco phanĐ,
  Đtrach nhiem huu hanĐ, Đmot thanh vienĐ, Đchi nhanhĐ, Đcua hangĐ, Đdoanh nghiep tu nhanĐ, Đho kinh doanhĐ
  (bỏ theo CỤM, không bỏ từ đơn: ĐĐức ChiĐ phải giữ ĐchiĐ); từ nối ĐvaĐ.
- Trọng số IDF trên danh mục NCC: `ln(1 + N / df)`; token không có trong danh mục lấy `ln(1 + N)`.
- `suggestSupplier(payeeLabel, suppliers)` trả `{ tier, supplierId, alternatives }`, xét theo bậc:
  1. `exact`: `payeeKeyOf` bằng nhau và duy nhất (như `exactSupplierOf` hiện nay).
  2. `high`: tập token (sau mở viết tắt, bỏ pháp lý) bằng nhau và duy nhất.
  3. `medium`: hệ số trùng có trọng số `W(chung) / min(W(A), W(B))` ≥ 0,5, có ≥ 2 token chung, hơn ứng viên thứ hai ≥ 0,15.
  4. `tie`: có ứng viên nhưng không đủ điều kiện trên → không điền, trả tối đa 3 `alternatives`.
  5. `none`: không ứng viên nào có token chung.
  Hai NCC chỉ khác dấu cùng điểm → `tie` (không đoán).
- Ngưỡng là hằng có tên, ghi chú Đđiểm khởi đầu, hiệu chỉnh trên tệp thật ngoài repoĐ.

## 2. `lib/hop-tep-ai/bank-reconcile/object-code-classify.ts` (thuần)
- `codeCore(code)`: bỏ tiền tố số `^\d+\.`, bỏ đoạn đầu `CTY.` / `CT.`; dấu chấm là ranh giới đoạn; chữ thường.
- `abbrevMatch(core, tokens)`: đi hết các ký tự (chữ và số) của lõi theo thứ tự token; mỗi token góp một TIỀN TỐ dài ≥ 1
  hoặc bị bỏ qua; mỗi đoạn (sau dấu chấm) phải bắt đầu ở token mới. Chấp nhận khi đi hết lõi VÀ (có token góp ≥ 3 ký tự
  HOẶC ≥ 3 token liền nhau mỗi cái góp ký tự đầu — kiểu viết tắt chữ cái đầu). Lõi < 3 ký tự: không khớp.
  Thử trên cả token thô (chưa mở viết tắt) và token đã mở; khớp một trong hai là khớp.
- `classifyCodes(payables, payeeSuggest?, projects)` → mỗi mã `{ cls, projectId, siblings, payeeCount, note }`:
  - S: mã có đúng 1 người nhận, hoặc 1 người nhận chiếm ≥ 80% tiền của mã, và `abbrevMatch(lõi, token tên người nhận đó)`.
    So với tên người nhận trong tệp, không so với danh mục NCC.
  - P: `abbrevMatch(lõi, token tên dự án)` đúng với đúng một dự án còn sống. Không so chuỗi con với MÃ dự án
    (mã dự án ngắn khớp bừa).
  - S và không P → `supplier` (điền sẵn ĐKhông mang công trìnhĐ). P và không S → `project` (điền sẵn dự án, trừ khi có anh
    em). Còn lại → `unclear`; ≥ 3 người nhận và không P → ghi chú Đmã chung, nhiều người nhậnĐ.
  - Anh em: dự án còn sống có cùng phần mã trước dấu `-` (bỏ khoảng trắng, không phân biệt hoa thường). Có anh em thì
    không điền sẵn; trả `siblings` để hiện nút chọn nhanh kèm cảnh báo Đmã có thể phủ nhiều giai đoạnĐ.

## 3. Dữ liệu server
- `payee-normalize.ts`: thêm `pairsOf(payables)` → cặp phân biệt `(code | null, payeeKey | null)`, nhãn người nhận đầu
  tiên gặp, số UNC, tổng tiền.
- `reconcile-report-types.ts` / `reconcile-data.ts`: `MappingPanelData` thêm `pairs`, `payeeSuggestions` (theo payeeKey,
  chỉ cho người nhận chưa gán), `codeClasses` (theo mã, chỉ cho mã chưa gán), `projectOptions` nếu cần; bỏ
  `exactSupplierId` (thay bằng gợi ý bậc `exact`). Tính ở server từ `projects.refs` (còn sống) và `liveSuppliers()`.
  Giữ `unmappedPayees` / `unmappedCodes` nếu nơi khác còn dùng.

## 4. Giao diện (`bank-mapping-panel.tsx`, tách file khi > 200 dòng)
- Một bảng cặp. Cột: Mã đối tượng · Lớp mã (nhãn) · Công trình (ô chọn của MÃ) · Người nhận · NCC (ô chọn của NGƯỜI
  NHẬN, kèm nhãn mức khớp) · UNC · Tổng tiền. Cặp không có mã hoặc không có người nhận: ô đó Đ—Đ.
- Mã / người nhận đã lưu gán: hiện đích đã lưu dạng chữ (Đđã lưuĐ), sửa ở ĐXem các gán đã lưuĐ như cũ.
- Trạng thái chọn giữ theo `code` và theo `payeeKey`, không theo dòng: đổi ở một dòng thì mọi dòng cùng mã / cùng người
  nhận đổi theo, kèm chú Đáp cho N dòngĐ.
- Lọc: Công trình (tất cả / từng dự án / ĐTheo diễn giảiĐ / ĐChưa cóĐ), NCC (tất cả / từng NCC / ĐChưa gánĐ), ô tìm chữ
  (mã hoặc người nhận), ĐChỉ dòng còn phải gánĐ (mặc định bật: mã hoặc người nhận của cặp chưa lưu gán).
- Sắp: mặc định lớp mã → công trình → NCC → tiền giảm dần; bấm tiêu đề để sắp theo Mã, Người nhận, UNC, Tổng tiền.
  Lọc và sắp là hàm thuần trong file riêng, có test.
- Nút ĐChọn mọi gợi ý Trùng tên / CaoĐ (tick người nhận có gợi ý bậc đó) và ĐChọn mọi mã của NCCĐ (tick mã lớp `supplier`).
  Bậc Vừa phải tick từng dòng.
- Lưu: một nút ĐLưu các gán đã chọn (N người nhận · M mã)Đ, gọi lần lượt hai action có sẵn; lỗi hiện như cũ;
  thành công thì `router.refresh()`.

## 5. Tài liệu
`docs/user-guide/hop-tep-ai.md` (đoạn khu gán), `docs/project-changelog.md`.

## Test (tên bịa, không tên thật)
- Bẫy hai NCC: ĐA Bê tông và XD Hải PhòngĐ vs ĐA Bê tông và VLXD Hải PhòngĐ — mỗi người nhận về đúng NCC.
- Biến thể dấu (Huong / Hương) → `high`; hai NCC chỉ khác dấu → `tie`.
- ĐCty TNHH TM XD Đức ChiĐ kiểu tên ↔ ĐĐức Chi kính nhômĐ kiểu danh mục → `medium` (dùng tên bịa cùng dạng).
- Người nhận chỉ chung 1 token → không `medium`.
- Mã một người nhận viết tắt tên → `supplier`; mã nhiều người nhận viết tắt tên dự án → `project`; S và P cùng đúng → `unclear`.
- Mã chứa mã dự án ngắn (kiểu ĐQLCPVPĐ với dự án mã ĐCPVPĐ) → không khớp.
- Dự án có anh em → không điền sẵn, có `siblings`.
- `resolveParties` vẫn bỏ qua mọi gợi ý chưa lưu (test cũ giữ nguyên).
- Lọc / sắp: lọc theo dự án, theo NCC, Đchỉ còn phải gánĐ, sắp mặc định.

## Kiểm
`npx tsc --noEmit`, `npx eslint` các file đổi, `npx vitest run` các test liên quan, `npm run risk:verify` (nếu có script),
rồi `next build` và xem trên bản build cục bộ.

## Rủi ro
- Ngưỡng chưa đo: hiệu chỉnh trên tên thật ngoài repo trước khi phát hành.
- Bảng cặp dài (khoảng 70–90 cặp): giữ cuộn trong khung, tiêu đề dính.
