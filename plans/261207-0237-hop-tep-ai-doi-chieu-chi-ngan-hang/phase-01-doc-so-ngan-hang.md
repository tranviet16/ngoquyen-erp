---
title: "Phase 1: Đọc sổ ngân hàng — TCVN3, bố cục, kiểm tổng và số dư"
status: done
effort: 1d
---

# Phase 1: Đọc sổ ngân hàng — TCVN3, bố cục, kiểm tổng và số dư

## Tổng quan

Từ một workbook xuất từ phần mềm kế toán, cho ra danh sách bút toán đã giải mã, có giới hạn kích thước, đã kiểm tổng và kiểm số dư, cùng một hàm nhận diện chạy trên 61 dòng đầu. Chỉ có hàm thuần; không chạm DB, không chạm Hộp tệp AI.

Ngữ cảnh: `reports/debate-evidence-packet.md` §2 (bố cục tệp), `research/tcvn3_prototype.py` (bảng 74 ký tự ở dòng 2–3), `lib/hop-tep-ai/excel-signature.ts` (`readWorkbookHead`, `HEAD_ROWS = 61` ở :29, :43), `lib/hop-tep-ai/excel-to-csv.ts:47–57` (duyệt ô có giới hạn), `lib/import/adapters/excel-utils.ts:56` (`normHeader`).

Sự thật đã kiểm trên tệp thật (ngoài repo):
- Dòng 2 của sổ ngân hàng là "Sổ tiền gửi Ngân hàng"; của sổ quỹ là "Sổ chi tiết TK", **không có số tài khoản** trong 5 dòng đầu.
- Dòng 3 là "Số dư đầu ngày"; cột "Số dư" có số dư lũy kế trên từng dòng.
- Mọi dòng TK 331 của sổ ngân hàng có Số CT "UNC"; sổ quỹ dùng PT/PC.

## Yêu cầu

- Giải mã TCVN3 (ABC, .VnTime) bằng bảng **74 ký tự** 1:1 (67 chữ thường + `ĂÂĐÊÔƠƯ`); ký tự ngoài bảng giữ nguyên. [RT#1]
- Chọn mã hóa **một lần cho cả tệp**, theo mẫu mà phép giải mã thực sự làm đổi, không theo tiêu đề. [RT#2]
- Tìm cột theo **tên** sau khi giải mã và bỏ dấu, không theo vị trí A..K.
- Không bao giờ duyệt theo vùng khai báo của sheet: chi phí đọc tỷ lệ với số ô thật, có trần trước khi đọc. [RT#4]
- Kiểm tổng với dòng "Tổng phát sinh" **và** kiểm số dư: đầu kỳ + Thu − Chi = cuối kỳ, số dư lũy kế từng dòng liền mạch. [RT#14]
- Kênh chi của từng dòng lấy từ Số CT (UNC → ngân hàng, PC → tiền mặt), không suy từ tiêu đề. [RT#2]

## Tệp

**Tạo mới**
- `lib/text/tcvn3.ts`: `TCVN3_TO_UNICODE` (74 cặp, port từ prototype, gồm `U+00AD → ư`), `decodeTcvn3(s)`, `TCVN3_RESIDUE` (ký tự chỉ TCVN3 mới sinh ra: mọi ký tự U+0080–U+00FF **trừ** các chữ tiếng Việt Latin-1 `àáâãèéêìíòóôõùúýÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝ`; gồm cả U+00AD và ký tự điều khiển C1), `countResidue(s)`.
- `lib/hop-tep-ai/bank-reconcile/bank-ledger-layout.ts`: `detectBankLedger(head: WorkbookHead)` trả `{ bookKind: "bank_all" | "account_detail", encoding: "tcvn3" | "unicode", title, headerRow, columns }` hoặc `null`.
- `lib/hop-tep-ai/bank-reconcile/bank-ledger-parse.ts`: `parseBankLedger(workbook, layout)` trả `BankLedgerRead`.
- `lib/hop-tep-ai/bank-reconcile/bank-reconcile-types.ts`: kiểu dùng chung và zod `bankLedgerExtractionSchema` có trần cho mọi chuỗi và mảng: `version`, `bookKind`, `encoding`, `title` (≤ 120), `periodFrom`, `periodTo`, `rowCount`, `totals { declaredThu, declaredChi, parsedThu, parsedChi, openingBalance, closingBalance, balanceBreaks }`, `accountSummary[]` (≤ 10), `payables[{ row, date, voucher, channel: "bank" | "cash" | "other", tk, amount, desc (≤ 300) }]` (≤ 2.000), `refundCount`, `residueRows`, `skipped[{ row, reason }]` (≤ 50). [RT#4]
- Test: `lib/hop-tep-ai/__tests__/tcvn3.test.ts`, `lib/hop-tep-ai/__tests__/bank-ledger-parse.test.ts`.

**Sửa**
- `lib/hop-tep-ai/__tests__/excel-signature.test.ts`: thêm ca loại trừ hai chiều (xem Test).
- `docs/operations/deploy.md:58`: câu "SheetJS chỉ đọc 61 dòng đầu" không còn đúng với sổ ngân hàng; ghi rõ trần của bộ đọc mới. [RT#4]

## Các bước

1. **Mã hóa theo tệp** [RT#2]. Gom chữ thô của ô tiêu đề sổ, dòng tiêu đề cột và tối đa 50 ô diễn giải đầu. Có ký tự thuộc `TCVN3_RESIDUE` → `tcvn3`; không có → `unicode`. Lý do: "Sổ chi tiết TK" và các tên cột không có chữ nào bị phép giải mã làm đổi, nên thử giải mã rồi so tiêu đề sẽ gắn nhầm tệp Unicode là TCVN3 và làm hỏng diễn giải.
2. **Loại sổ** [RT#2]. Sau khi giải mã theo bước 1 và `normHeader`: tiêu đề chứa `so tien gui ngan hang` → `bank_all` (sổ gộp mọi tài khoản ngân hàng); bắt đầu bằng `so chi tiet tk` → `account_detail` (sổ của **một** tài khoản bất kỳ: 111x, 1121x…). Khác → `null`.
3. **Dòng tiêu đề cột.** Tìm trong 15 dòng đầu dòng có đủ các tên `ngay`, `so ct`, `dien giai`, `tai khoan`, `thu`, `chi`, `so du`. Lưu chỉ số cột theo tên. Thiếu tên bắt buộc (trừ `so du`) thì `null`.
4. **Trần trước khi đọc** [RT#4]. Chỉ đọc sheet đầu tiên. Đọc `!ref`: vượt 20.000 dòng hoặc 40 cột thì từ chối với lỗi "Sổ quá dài — xuất từng năm" **trước** khi duyệt ô. Duyệt ô thật theo mẫu `excel-to-csv.ts:47–57`, chỉ ở các cột đã tìm ở bước 3.
5. **Dòng dữ liệu.** Chỉ nhận dòng có ngày hợp lệ: chuỗi `dd/mm/yyyy` (cắt khoảng trắng đầu) hoặc ô kiểu ngày. Bỏ dòng `"   /  /  "`, dòng dư đầu/cuối và 3 dòng ký tên.
   - Dòng có số mà ngày không hợp lệ (31/02) vào `skipped` kèm lý do, không bị bỏ âm thầm.
   - `Thu`/`Chi`: nhận số (kể cả số âm của bút toán ghi âm) hoặc chuỗi chỉ có chữ số, dấu chấm và dấu trừ; làm tròn ra VND nguyên.
   - `Tài khoản` ép sang chuỗi (`33105` có thể là số). `voucher` = Số CT đã cắt khoảng trắng.
   - `desc` cắt còn 300 ký tự.
6. **Kiểm tổng và số dư** [RT#14]. Đọc dòng "Tổng phát sinh" (`declaredThu`, `declaredChi`) và số dư đầu/cuối kỳ. Ghi vào `totals`: tổng đọc được, `openingBalance + Σ Thu − Σ Chi` so với `closingBalance`, và số chỗ số dư lũy kế từng dòng không liền mạch (`balanceBreaks`, chỉ xét khi cột `so du` có giá trị). Phase 3 từ chối bàn giao khi một trong các phép kiểm lệch.
7. **Lọc khoản trả NCC.** `payables` = dòng `Chi > 0` có TK bắt đầu `331` và không bắt đầu `3331`. `channel`: Số CT bắt đầu `UNC`/`BN` → `bank`; `PC` → `cash`; khác → `other`. Dòng `Thu` có TK 331 (NCC hoàn tiền) chỉ đếm vào `refundCount`. Vượt 2.000 payables thì từ chối như bước 4.
8. **Tóm tắt TK đối ứng.** `accountSummary`: 10 TK có nhiều dòng chi nhất (TK, số dòng, tổng chi), để chủ thấy tệp đã được đọc và nhận ra nếu trả NCC chuyển sang TK khác.
9. **Ký tự sót** [RT#1]. `residueRows` = số dòng có diễn giải **sau giải mã** còn ký tự thuộc `TCVN3_RESIDUE`. Chữ đúng như á, ô, ê không bao giờ bị đếm.

## Test

Fixture hoàn toàn tổng hợp: test có `encodeTcvn3` (đảo bảng) để sinh chuỗi TCVN3 từ chữ Unicode giả; workbook dựng bằng `XLSX.utils.aoa_to_sheet` như `excel-signature.test.ts`. Tên NCC là `NCC #1`, số tiền giả.

- `tcvn3`: khứ hồi đủ 74 ký tự; ký tự ngoài bảng giữ nguyên; "Thanh toán tiền vật tư công trình", "nhà lớp học", "HĐ số 1" giải mã đúng cho `countResidue = 0`; một mã .VnTimeH không có trong bảng cho `countResidue > 0`. [RT#1]
- Mã hóa và loại sổ [RT#2]: sổ ngân hàng TCVN3 → `tcvn3`/`bank_all`; sổ ngân hàng Unicode → `unicode`; "Sổ chi tiết TK" Unicode có diễn giải "Thanh toán…" → `unicode`/`account_detail` và diễn giải không bị đổi; "Sổ chi tiết TK" TCVN3 → `tcvn3`; workbook lạ → `null`; thiếu cột `chi` → `null`; dòng tiêu đề lệch xuống 1 dòng vẫn nhận.
- Đọc: ngày có khoảng trắng đầu, ô ngày thật, `"   /  /  "`, dòng ký tên gộp ô, ngày 31/02 vào `skipped`, `Chi` dạng chuỗi, `Chi` âm, TK dạng số, loại `33311`, dòng Thu 331 vào `refundCount`, kênh theo Số CT.
- Kiểm tổng và số dư: tổng lệch, số dư cuối lệch, một dòng xóa giữa sổ làm `balanceBreaks > 0`.
- Trần [RT#4]: tệp 16 KB khai báo `A1:XFD20000` bị từ chối trước khi duyệt và chạy dưới 100 ms; diễn giải 32 KB bị cắt còn 300.
- Loại trừ hai chiều: fixture sổ ngân hàng cho `matchTemplates(...)` rỗng; mọi fixture mẫu import hiện có cho `detectBankLedger` = `null`.

## Tiêu chí hoàn thành

- [x] `tsc`, lint, unit xanh.
- [x] Kiểm trên tệp thật ngoài repo (script tạm trong scratchpad gọi `parseBankLedger`): sổ ngân hàng ra `tcvn3`/`bank_all`, 154 dòng chi TK 331, tổng và số dư khớp, kỳ 03/01–05/12/2026, `residueRows = 0`; sổ quỹ ra `account_detail` và 0 dòng 331.

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Bảng 74 ký tự thiếu mã chữ hoa .VnTimeH | `residueRows > 0` trên tệp thật | Bổ sung ký tự vào bảng kèm test; tệp đã bàn giao dùng "Đọc lại tệp" (phase 3) |
| SheetJS làm mất `U+00AD` (soft hyphen = `ư`) | Test `ư` đỏ | Đọc giá trị thô của ô (`v`) thay cho chuỗi định dạng (`w`); vẫn mất thì dừng và báo |
| Phần mềm kế toán đổi bố cục | Tệp thật rơi vào `EXCEL_NO_TEMPLATE` | Thêm đúng biến thể tên cột kèm fixture; không nới chữ ký bằng so khớp mờ |
| Dòng "Tổng phát sinh" hoặc số dư có định dạng khác | Kiểm tổng lệch trên tệp thật dù đọc đủ | Lỗi bàn giao liệt kê số khai báo, số đọc được và `skipped`; sửa bộ đọc theo fixture |
