---
title: "Phase 1: Đọc «Sổ chi tiết tài khoản» có người nhận"
status: completed
effort: 1d
---

# Phase 1: Đọc «Sổ chi tiết tài khoản» có người nhận

## Tổng quan

Bộ nhận diện hiện chỉ nhận tiêu đề "Sổ tiền gửi Ngân hàng" và "Sổ chi tiết TK…" với cột Tài khoản / Thu / Chi. Mẫu kế toán mới có tiêu đề "Sổ chi tiết tài khoản", cột "TK đối ứng", "PS nợ", "PS có" và thêm "Ông bà" (người nhận); TK đối ứng mang mã đối tượng ("33105:<MÃ>" hoặc "33105.<MÃ>"). Phase này cho bộ đọc nhận mẫu đó, giữ người nhận, mã đối tượng và các dòng hoàn tiền / bút toán đảo TK 331 trong bản đọc, đánh dấu sổ phủ toàn bộ tài khoản ngân hàng, nâng phiên bản bản đọc. Code thuần, không chạm DB.

Ngữ cảnh:
- `lib/hop-tep-ai/bank-reconcile/bank-ledger-layout.ts`: `COLUMN_NAMES` :24, `REQUIRED_COLUMNS` :34, `COLUMN_LABELS` :37, `BankLedgerLayout.columns` :50, `bookKindOf` :102, khớp tên cột bằng `===` :136.
- `lib/hop-tep-ai/bank-reconcile/bank-ledger-parse.ts`: `collectCells` :31, `cellText` :101 (TK đối ứng đọc thô, **chưa** giải mã — :196), diễn giải giải mã :160, `isPayableAccount` :112, `labelOf` :115 (đã nhận "Dư nợ đầu ngày", "Tổng ps", "Dư nợ cuối ngày"), hoàn tiền / đảo chỉ đếm rồi bỏ :203–207, tạo dòng chi :210, `ledgerCheckFailures` :278.
- `lib/hop-tep-ai/bank-reconcile/bank-reconcile-types.ts`: `BANK_LEDGER_PARSER_VERSION` :12, `bankPayableSchema` :43 (strict), `refundCount` / `reversalCount` :78–81.
- Chiều ngược hiện chỉ bật khi `bookKind === "bank_all"` (`reconcile-erp-source.ts:110`, `reconcile-data.ts:83`); Excel và trang đọc `reverseEnabled` (`reconcile-export-sheets.ts:102`, `bank-reconcile-report.tsx:141`); chỉ xét kỳ của tệp (`reconcile-hints.ts:68`).
- `lib/hop-tep-ai/bank-reconcile/handoff-bank-ledger.ts` (`readStoredBankLedger`, `isStaleRead` :120), `reconcile-data.ts:23` (`storedRead` → "Đọc lại tệp").
- Test và fixture hiện có của bộ đọc: `lib/hop-tep-ai/__tests__/` (tìm theo `bank-ledger`, `bank-reconcile-fixture.ts`).

Dữ kiện tệp thật (kiểm ngoài repo): dòng cột thứ 5; dòng 6–8 ở đầu bảng là đầu kỳ / tổng / cuối kỳ với ô ngày "   /  /    "; ngày dạng chuỗi " dd/mm/yyyy"; cuối tệp có dòng chữ ký; không có cột số dư; đầu + PS nợ − PS có = cuối. Chủ xác nhận (09/12) tệp là toàn bộ TK 112 (mọi tài khoản ngân hàng). Ở 156 dòng 331, «Mã khoản mục» trống, «Mã CT» có ở mọi dòng nhưng chỉ một giá trị (kiểm 09/12): bộ đọc bỏ qua hai cột này.

## Yêu cầu

- Tệp mẫu mới nhận diện là `account_detail`, mã hóa TCVN3; cột tìm theo tên như cũ, thêm bí danh, không theo vị trí.
- Tệp `bank_all` và "Sổ chi tiết TK…" cũ đọc ra đúng như trước, chỉ thêm các trường mới (null / rỗng khi không có).
- Kiểm tổng và số dư hiện có áp được cho mẫu mới. Không có cột số dư thì không kiểm liền mạch (hành vi hiện tại khi `balance = null`).
- Bản đọc cũ (phiên bản 1) bị coi là cũ và đi qua nút "Đọc lại tệp" có sẵn.
- Ô TK đối ứng được giải mã theo mã hóa của tệp **trước** khi tách mã (mã công trình có "Đ", TCVN3 lưu là "§"). [RT#15]
- Dòng hoàn tiền (PS nợ TK 331) và bút toán đảo (PS có âm TK 331) được giữ từng dòng trong bản đọc, không chỉ đếm, để bản xem trước ghi chặn được UNC đã bị trả lại / đảo. [RT#13]
- Bản đọc mang cờ `wholeBook`: sổ phủ mọi tài khoản ngân hàng (`bank_all`, và "Sổ chi tiết tài khoản" không ghi số tài khoản ở tiêu đề — chủ xác nhận). Chiều ngược "ERP có, sổ ngân hàng không" bật theo cờ này thay cho `bookKind === "bank_all"`. "Sổ chi tiết TK <số>" giữ `wholeBook = false`. [RT#3]

## Tệp

**Sửa**

| Tệp | Thay đổi |
|---|---|
| `bank-reconcile-types.ts` | `BANK_LEDGER_PARSER_VERSION = 2`. `bankPayableSchema` thêm `payee: z.string().max(120).nullable()` (tên người nhận đã giải mã, gộp khoảng trắng, giữ dấu và chữ hoa như tệp) và `objectCode: z.string().max(60).nullable()` (phần sau dấu `:` hoặc `.` đầu tiên của TK đối ứng **đã giải mã**, bỏ khoảng trắng hai đầu). `tk` chỉ còn phần số đứng đầu. Thêm `BANK_LEDGER_LIMITS.payeeChars = 120`, `objectCodeChars = 60`, `counterEntries = 500`. Bản đọc thêm `hasPayee: boolean`, `wholeBook: boolean`, `counterEntries: { row; date; amount /* > 0 */; kind: "refund" \| "reversal"; payee; objectCode }[]` (giữ `refundCount` / `reversalCount` để trang cũ dùng) |
| `bank-ledger-layout.ts` | `COLUMN_NAMES` thành danh sách bí danh: `account: ["tai khoan", "tk doi ung"]`, `thu: ["thu", "ps no"]`, `chi: ["chi", "ps co"]`, thêm cột tùy chọn `payee: ["ong ba"]`; khóa khác giữ một tên; khớp tên đổi từ `===` sang tra bí danh. `columns` đổi kiểu thành `Record<Exclude<LedgerColumn, "balance" \| "payee">, number> & { balance: number \| null; payee: number \| null }`. `bookKindOf`: thêm `startsWith("so chi tiet tai khoan")` → `account_detail`. Layout thêm `wholeBook` (đúng với `bank_all` và tiêu đề "so chi tiet tai khoan"). `COLUMN_LABELS` thêm "Ông bà"; nhãn thiếu cột hiện cả hai cách gọi ("Tài khoản / TK đối ứng", "Thu / PS nợ", "Chi / PS có"). Cập nhật comment đầu tệp |
| `bank-ledger-parse.ts` | `collectCells` thêm cột `payee`. TK đối ứng: `text(cellText(cells.account))` rồi tách bằng hàm thuần xuất ra `splitCounterAccount(text) → { tk, objectCode }` (regex `^(\d+)\s*(?:[:.]\s*(.*))?$`; không khớp thì `tk` = chuỗi gốc cắt 20 ký tự, `objectCode = null`). `isPayableAccount` dùng `tk` đã tách. Dòng chi thêm `payee`, `objectCode`. Dòng hoàn tiền / đảo TK 331 ghi vào `counterEntries` (vượt trần thì ném `LEDGER_TOO_LARGE`) trước khi `continue`. Bản đọc thêm `hasPayee`, `wholeBook` |
| `reconcile-erp-source.ts:110`, `reconcile-data.ts:83` | `reverseEnabled: read.wholeBook` thay cho `read.bookKind === "bank_all"` [RT#3] |
| `bank-reconcile-report.tsx:147`, `bank-reconcile-types.ts:32` | Câu "Tệp là sổ một tài khoản — chiều ngược … chỉ có nghĩa với sổ tiền gửi gộp mọi tài khoản" đổi thành "… chỉ có với sổ phủ mọi tài khoản ngân hàng"; nhãn hiện loại sổ lấy theo `wholeBook` ("Sổ chi tiết tài khoản (mọi tài khoản ngân hàng)" / "Sổ chi tiết một tài khoản") |

Không sửa `handoff-bank-ledger.ts`: phiên bản mới tự làm bản đọc cũ thành "cũ" (`isStaleRead`). Tệp #9 đã bị bỏ nên production không còn bản đọc phiên bản 1 đang mở.

**Tạo mới**
- Fixture tổng hợp (dựng workbook trong test bằng SheetJS, như `bank-reconcile-fixture.ts`): mẫu "Sổ chi tiết tài khoản" mã TCVN3, dòng cột ở dòng 5, ba dòng nhãn ở đầu với ô ngày "   /  /    ", ngày chuỗi có khoảng trắng đầu, 8–10 dòng dữ liệu gồm: chi TK `33105:CT.A`; chi TK `33105.NCC1`; chi TK có mã chứa "§" (TCVN3 của "Đ"); chi TK `3311` không mã; thu TK 331 (hoàn tiền); chi âm TK 331 (đảo); chi TK 642 (ngoài phạm vi); hai dòng giống hệt (cùng ngày, số tiền, diễn giải) khác người nhận; dòng chữ ký cuối tệp. Tên người nhận và mã là chữ giả (`Nguoi nhan A`, `CT.A`), số tiền giả.

## Các bước

1. Đổi kiểu và hằng số (`bank-reconcile-types.ts`), sửa theo `tsc`.
2. Bí danh cột, cột `payee` tùy chọn, `bookKindOf`, `wholeBook` (`bank-ledger-layout.ts`).
3. Giải mã + `splitCounterAccount`, `payee`, `objectCode`, `counterEntries` (`bank-ledger-parse.ts`).
4. Đổi điều kiện chiều ngược sang `wholeBook` và câu / nhãn theo bảng trên.
5. Test với fixture tổng hợp; chạy lại toàn bộ test bộ đọc và báo cáo cũ.
6. Kiểm trên tệp thật **ngoài repo**: script trong scratchpad của phiên gọi `readBankLedgerBuffer`; in số đếm: dòng có ngày, dòng chi 331, số dòng có `payee`, số mã khác nhau, **số mã còn ký tự TCVN3 sót**, số `counterEntries`, `ledgerCheckFailures` (phải rỗng), `residueRows`. Không in tên hay số tiền vào repo.

## Test

`lib/hop-tep-ai/__tests__/bank-ledger-account-detail.test.ts`:
- Nhận diện: tiêu đề "Sổ chi tiết tài khoản" → `account_detail`, `wholeBook = true`, TCVN3, `columns.payee` có giá trị; "Sổ chi tiết TK 1121" → `wholeBook = false`; thiếu cột "PS có" → `missing_columns` nêu "Chi / PS có".
- Đọc: đúng số dòng chi TK 331; `tk` = phần số; `objectCode` tách đúng với cả `:` và `.`, mã có dấu chấm bên trong (`CTY.DU.AN`) giữ phần sau dấu đầu; mã chứa "§" ra "Đ" sau giải mã; TK không mã → `objectCode = null`; `payee` giải mã đúng, ô trống → null.
- `counterEntries`: hoàn tiền và đảo có mặt với số tiền dương, đúng `kind`, người nhận, mã; `refundCount` / `reversalCount` không đổi so với cách đếm cũ.
- Kiểm tệp: `ledgerCheckFailures` rỗng với fixture đúng; sửa một số tiền → báo lệch tổng; sửa dòng cuối kỳ → báo lệch số dư; `balanceBreaks = 0` khi không có cột số dư.
- Dòng chữ ký và dòng "   /  /    " không bị đếm vào `skipped`.
- Hồi quy: fixture `bank_all` hiện có cho cùng `payables` (bỏ qua trường mới), `payee = null`, `hasPayee = false`, `wholeBook = true`; bản đọc phiên bản 1 bị `isStaleRead`; chiều ngược của báo cáo `bank_all` không đổi.

## Tiêu chí hoàn thành

- [x] `tsc`, lint, unit xanh; test bộ đọc và báo cáo cũ không đổi kỳ vọng ngoài trường mới.
- [x] Tệp thật (kiểm ngoài repo): `account_detail`, `wholeBook`, TCVN3, 1.150 dòng có ngày, 156 dòng chi TK 331, 156 dòng có người nhận, 26 mã đối tượng, 0 mã còn ký tự sót, `ledgerCheckFailures` rỗng, `residueRows = 0`. (09/12: đúng hết; 59 cách viết người nhận sau khi bộ đọc gọn khoảng trắng, 57 khóa sau chuẩn hóa.)

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Bí danh "PS nợ / PS có" đọc sai chiều với sổ của tài khoản nợ phải trả | Sổ chi tiết TK 331 mở ra gần như 0 dòng chi | Chấp nhận: bộ đọc chỉ lấy dòng TK đối ứng 331 ở cột chi; sổ 331 cho 0 dòng, không ghi sai. Hướng dẫn: chỉ dùng sổ TK 112 |
| Mã đối tượng có dạng khác (`331-…`, có khoảng trắng) | Tệp thật ra ít mã hơn 26 | Nới regex theo dạng thật, thêm ca vào fixture |
| Kế toán xuất "Sổ chi tiết tài khoản" cho một tài khoản con mà tiêu đề vẫn không có số | Chiều ngược liệt kê cả khoản trả qua tài khoản khác | Chủ đã xác nhận tệp là toàn bộ TK 112; hướng dẫn ghi rõ phải xuất toàn bộ TK 112 |
