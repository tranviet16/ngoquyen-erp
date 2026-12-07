---
title: "Phase 2: Phân loại, quy tắc công trình, bộ khớp thuần"
status: done
effort: 1.75d
---

# Phase 2: Phân loại, quy tắc công trình, bộ khớp thuần

## Tổng quan

Port bộ khớp đã chứng minh của prototype sang TypeScript thuần, tất định, giải thích được từng dòng. Quy tắc suy công trình, ngày cắt và kỳ đối chiếu đều được truyền vào như tham số (phase 3 nạp từ DB), nên phase này không chạm DB và kiểm song song được với prototype trên cùng đầu vào.

Ngữ cảnh: `research/reconcile_bank_prototype.py` (`classify` dòng 18–42, gộp TT/HĐ 67–84, `cross_ok` 95–101, 1:1 dòng 141 và nhánh nhóm 122–131, N:1 153–172, 1:N 174–194, Chi tiền Dự án 196–212, gợi ý 223–254, cờ lệch ngày 256–259, kỳ chiều ngược 262–263), `reports/debate-evidence-packet.md` §3, `lib/ledger/business-date.ts:37` (`toBusinessDateUtc`).

Sự thật đã kiểm trên tệp thật: 45 trong 154 dòng TK 331 khớp nhiều nhánh của prototype, tất cả là "trường mn trại chuối" + "trại chuối" (2 dòng có thêm "hiệu bộ"); 1 dòng ngoài cách viết trả NCC có tên công trình.

## Yêu cầu

- Cùng đầu vào luôn cho cùng đầu ra, kể cả khi đổi thứ tự đầu vào.
- Mỗi dòng ERP chỉ được dùng một lần.
- Kiểu dữ liệu dùng id (dự án, NCC, Chủ thể, dòng sổ); tên do tầng dữ liệu gắn sau.
- Mỗi kết quả mang mã lý do để phase 4 dựng câu giải thích.
- Không dòng TK 331 nào bị gộp âm thầm vào một tổng thu gọn. [RT#7]

## Tệp

**Tạo mới** (thư mục `lib/hop-tep-ai/bank-reconcile/`)
- `scope-classify.ts`: `classifyScope(desc)` theo cách viết của kế toán, cố định trong code.
- `description-rules.ts`: `normalizeDesc(s)`, `ruleMatches(rule, desc)`, `inferProject(desc, rules, liveProjectIds)`.
- `reconcile-match.ts`: điều phối các lượt khớp; mỗi lượt là một hàm riêng nếu tệp vượt 200 dòng.
- `reconcile-hints.ts`: gợi ý cho dòng còn treo; danh sách chiều ngược; tổng theo công trình.
- `reconcile-explain.ts`: mã lý do → câu tiếng Việt.
- Test: `lib/hop-tep-ai/__tests__/bank-description-rules.test.ts`, `lib/hop-tep-ai/__tests__/bank-reconcile-match.test.ts`.

## Các bước

1. **Chuẩn hóa diễn giải** (`normalizeDesc`) [RT#5]: NFC, chữ thường, gộp khoảng trắng. **Giữ dấu** — không bỏ dấu, vì bỏ dấu làm "tiên thanh" khớp cả "tiền thanh toán". Cụm từ quy tắc chuẩn hóa cùng cách lúc lưu.
2. **Phạm vi** (`classifyScope`) [RT#7], đúng cách viết của prototype (dòng 20, 23):
   - `nộp tiền (điện|nước)`, `cọc tiền nước` → `utility` (ngoài phạm vi, nhãn "Điện nước");
   - `trả tiền (vật tư|lđ|cước|thi công|lấy mẫu)` → `supplier`;
   - còn lại → `unclassified`.
   - Nhánh `tạm ứng tiền theo hđ số 2606` của prototype là một số hợp đồng cụ thể, nên chuyển thành quy tắc dữ liệu (bước 3), không để trong code.
3. **Quy tắc** [RT#5]: danh sách **có thứ tự**, quy tắc khớp đầu tiên thắng — đúng chuỗi `if` của prototype. Mỗi quy tắc `{ id, position, anyPhrases[1..5], allPhrases[0..3], excludePhrases[0..3], outcome: project | out_of_scope, label?, note?, projects[{ projectId, related }] }`.
   - `ruleMatches`: ít nhất một cụm trong `anyPhrases` có trong diễn giải, mọi cụm trong `allPhrases` có, không cụm nào trong `excludePhrases` có.
   - Dự án đã xóa mềm bị bỏ khỏi tập; dự án `completed`/`paused` **vẫn hợp lệ** [RT#6]. Quy tắc `project` không còn dự án nào thì bị bỏ qua và sinh cảnh báo, không bao giờ thành "mọi công trình".
4. **Gộp phạm vi và công trình** cho từng dòng [RT#7]:
   1. quy tắc đầu tiên khớp là `out_of_scope` → ngoài phạm vi, nhãn của quy tắc;
   2. `utility` → ngoài phạm vi "Điện nước";
   3. quy tắc đầu tiên khớp là `project` → trong phạm vi, tập ứng viên = dự án không `related`, tập "cùng họ" = dự án `related`, kèm `note` và id quy tắc (kể cả khi cách viết là `unclassified`);
   4. `supplier` không quy tắc nào khớp → trong phạm vi, "Chưa rõ công trình";
   5. còn lại → nhóm **"Chi TK 331 chưa xếp loại"**: hiện rõ ở phase 4, không vào "Ngoài phạm vi". Chủ thêm quy tắc `project` hoặc `out_of_scope` để xếp.
   - Bộ quy tắc tương đương prototype (dùng cho kiểm song song, thứ tự là thứ tự `if`): "hiệu bộ" → MNTC-GĐ2; any("nhà lớp học", "trường mn trại chuối") → MNTC-GD1; "cây xanh" + all("phá dỡ") → DCX - GT05 (note phá dỡ); "cây xanh" → DCX - GT05; any("tiên thanh", "gt số 18") + all("sông hồng") + exclude("việt úc") → TL-SH; any(…) + all("việt úc") + exclude("sông hồng") → TL-VU; any("tiên thanh", "gt số 18") → TL-VU + TL-SH (note gói 18); "ktx" → ĐHHP-KTX; "trại chuối" + all("hạ tầng") → TC (note hạ tầng); "trại chuối" → TC; "tạm ứng tiền theo hđ số 2606" → dự án mà prototype suy ra cho dòng đó. "Cùng họ" theo `FAMILIES` của prototype (dòng 95).
5. **Nạp và gộp ERP** (đầu vào đã có sẵn từ phase 3): `ErpPayment { id, date, projectId, supplierId, entityId, tt, hd }`, `CashPagePayment { id, date, projectId, bankVnd, cashVnd }`. Gộp các dòng chỉ-TT và chỉ-HĐ cùng NCC × dự án × ngày thành một khoản (TT = tổng TT, HĐ = tổng HĐ), giữ danh sách id gốc.
6. **Tham số đối chiếu** [RT#10, RT#12]: `cutoff` (ngày cắt), `period` (đầu kỳ, cuối kỳ của chiều ngược), `reverseEnabled`. Hàm thuần không tự tính các giá trị này; phase 3 tính, kiểm song song truyền đúng giá trị của prototype.
7. **Các lượt khớp**, đúng thứ tự prototype:
   1. 1:1 cùng công trình với cửa sổ 0 → 3 → 10 ngày, số tiền bằng TT hoặc HĐ; rồi khác công trình ±3 ngày, chỉ khi số tiền lẻ (không chia hết 1.000.000) hoặc dự án ERP thuộc tập "cùng họ". Cùng lượt có nhánh nhóm TT-riêng/HĐ-riêng như prototype.
   2. N:1: nhiều UNC cùng công trình cộng lại bằng một dòng sổ, ±3 ngày; tới ±35 ngày khi tổng là số lẻ; bỏ qua khi quá 16 ứng viên; tổ hợp 2–4.
   3. 1:N: một UNC bằng tổng 2–5 dòng sổ cùng NCC, cùng công trình, ±3 ngày. Trần 12 dòng mỗi NCC (prototype không có trần); chạm trần thì bỏ tổ hợp cho dòng đó, ghi gợi ý "xem tay" và đếm.
   4. Trang Chi tiền Dự án: số tiền bằng `bankVnd` khi `channel = bank`, `cashVnd` khi `channel = cash` [RT#2]; cửa sổ 0 → 3 → 10 ngày.
   5. Còn lại: "Chưa ghi nhận" nếu ngày ≤ `cutoff`, ngược lại "Sau ngày dữ liệu ERP".
8. **Khác prototype có chủ đích** (mọi dòng lệch trong kiểm song song phải thuộc một trong ba loại):
   1. dòng "Chưa rõ công trình" chỉ tự khớp khi số tiền lẻ và lệch ≤ 3 ngày (prototype cho khớp mọi công trình), vì ngày đầu ở production chưa có quy tắc, số tròn triệu sẽ khớp bừa;
   2. dòng có cách viết `unclassified` nhưng có quy tắc `project` khớp thì vào phạm vi [RT#7];
   3. trần 1:N chạm (được đếm).
9. **Kết quả mỗi dòng:** `status ∈ recorded | recorded_other_project | recorded_grouped | recorded_split | cash_page_only | missing | after_cutoff | out_of_scope | unclassified`, kèm `reason` (mã lượt và cửa sổ), `gapDays`, `erpRefs`, `ruleId`, `notes`, `hints[]` có cấu trúc, và `flags`: lệch > 3 ngày, khác công trình, gộp/tách, số tròn có ≥ 2 dòng ERP cùng số trong cửa sổ.
10. **Gợi ý** cho dòng còn treo, trong ứng viên ∪ cùng họ (mọi công trình nếu số tiền lẻ): dòng sổ chưa dùng gần bằng ±2% trong ±10 ngày; tổng UNC cùng ngày ≈ tổng dòng sổ ±3 ngày (±1%).
11. **Chiều ngược** (chỉ khi `reverseEnabled`): khoản ERP (đã gộp) chưa dùng, ngày trong `period`; lý do tất định nếu có ("có khoản cùng số ở Chi tiền Dự án #id", "dòng TT/HĐ lệch ngày với dòng kia").
12. **Tổng theo công trình:** số UNC và tổng tiền theo trạng thái. Không tính "chênh lệch thô Σ UNC − Σ ERP": đội trả tiền mặt, Chủ thể khác và UNC sau ngày cắt làm nó lệch ở gần mọi công trình. [RT#13]
13. **Tất định:** sắp UNC theo (ngày, dòng Excel) và ERP theo (ngày, id) trước mọi lượt; ngày ERP đổi qua `toBusinessDateUtc`; Decimal đổi sang VND nguyên bằng `Math.round(Number(x))`.

## Test

Dữ liệu tổng hợp, tên `NCC #1`…, số tiền giả.
- Quy tắc: thứ tự đầu tiên thắng; `anyPhrases`/`allPhrases`/`excludePhrases`; "hiệu bộ" kèm "trường mn trại chuối" ra MNTC-GĐ2; "trường mn trại chuối" ra MNTC-GD1 chứ không phải TC; gói 18 không nêu bên nào ra hai ứng viên; "tiền thanh toán" **không** khớp "tiên thanh"; dự án `completed` vẫn là ứng viên, dự án xóa mềm bị bỏ và sinh cảnh báo; không quy tắc nào → chưa rõ.
- Phạm vi: `utility` thắng quy tắc `project`; quy tắc `out_of_scope` thắng mọi thứ; dòng `unclassified` có quy tắc `project` vào phạm vi; dòng `unclassified` không quy tắc vào nhóm chưa xếp loại.
- Mỗi lượt 1–5 có ít nhất một ca dương và một ca âm. Ca âm bắt buộc: UNC số tròn triệu của một gói không khớp sang dòng của công trình khác họ; UNC số tròn của dòng chưa rõ công trình không tự khớp; N:1 ±35 ngày chỉ với tổng lẻ; hai UNC cùng số cùng ngày dùng mỗi dòng ERP một lần; vượt trần 16 ứng viên thì bỏ qua và báo.
- Kênh `cash` so với `cashVnd`; `cutoff`; chiều ngược chỉ trong `period` và tắt khi `reverseEnabled = false`.
- Xáo thứ tự đầu vào cho kết quả giống hệt; chạy hai lần giống hệt.
- Hiệu năng: 300 dòng ERP × 200 UNC xong dưới 1 giây; 2.000 UNC × 2.000 dòng ERP xong dưới 3 giây.

## Tiêu chí hoàn thành

- [x] `tsc`, lint, unit xanh.
- [x] **Kiểm song song** ngoài repo, không vào CI [RT#12]: script tạm ở scratchpad chạy prototype và bản port trên **cùng** tệp thật và **cùng** bản xuất ERP production chỉ đọc ngày 07/12 (`erp-prod/` trong scratchpad), với:
  - bộ quy tắc tương đương ở bước 4 (mã dự án production);
  - cùng `cutoff` 26/11/2026 và cùng `period` (kỳ của prototype: ngày nhỏ nhất và lớn nhất của các dòng 331);
  - ERP sắp theo (ngày, id) cho cả hai bên.
  
  So trạng thái của mọi UNC **và** danh sách chiều ngược. Dòng khác chỉ được phép thuộc ba loại ở bước 8 và phải liệt kê trong PR (không kèm số tiền hay tên NCC). Nếu bản xuất đã mất khỏi scratchpad: xin chủ cho đọc lại production chỉ đọc (lần cho phép trước chỉ dành cho lần đối chiếu ngày 07/12), không dùng bản dev 5434 vì mã dự án khác.

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Port lệch hành vi prototype | Kiểm song song còn dòng khác ngoài ba loại ở bước 8 | Sửa tới 0; không "cải tiến" thuật toán trong PR này |
| Khớp nhầm số tròn che khoản thiếu thật | Chủ thấy NCC lạ ở dòng "Đã ghi sổ" | Phase 4 đưa khớp có cờ lên đầu và hiện tên NCC của dòng ERP; không đổi thuật toán |
| Bùng tổ hợp | Test hiệu năng vượt ngưỡng | Giữ trần 16 / 12; vượt trần thì bỏ tổ hợp cho dòng đó và gợi ý xem tay |
| Cách viết mới của kế toán (ví dụ "TT tiền VT") | Nhóm "chưa xếp loại" tăng | Chủ thêm quy tắc `project`; nếu lặp lại nhiều thì bổ sung cách viết vào `classifyScope` kèm test |
