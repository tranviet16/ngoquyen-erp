# Candidate 3 — Hộp tệp AI đối chiếu chi ngân hàng (TK 331) với thanh toán NCC

Ngày 2026-12-07. Người viết: planner độc lập số 3 (chỉ tư vấn, không viết code). Nguồn sự thật: `reports/debate-evidence-packet.md` và `research/reconcile_bank_prototype.py`. Tài liệu này không ghi tên NCC hay số tiền thật.

## 1. Tóm tắt kiến trúc và lý do

**Một câu:** tệp sổ ngân hàng được nhận diện bằng chữ ký (không tốn lượt AI), chủ bấm xác nhận một lần, rồi mở một **trang báo cáo sống** ngay trong Hộp tệp AI; báo cáo là hàm thuần của ba thứ — tệp đã lưu, dữ liệu ERP lúc mở trang, và bảng quy tắc "diễn giải → công trình" do chủ xác nhận — nên không lưu dòng sổ ngân hàng nào.

| Câu hỏi | Quyết định | Lý do chính |
|---|---|---|
| Báo cáo sống ở đâu | Trang con của Hộp tệp AI: `/hop-tep-ai/[itemId]/doi-chieu` | Sổ ngân hàng chứa toàn bộ dòng tiền của công ty (lương, vay…), nên phải nằm sau khuôn "chỉ chủ" sẵn có (`isAiOwner`, `app/(app)/hop-tep-ai/[itemId]/page.tsx:40`). Tệp gốc nằm ở đây. Trang con có `searchParams` riêng cho tab và bộ lọc công trình. |
| Vì sao không dùng adapter import | Loại | `ImportRun` là khung để **ghi** (`lib/hop-tep-ai/handoff-import.ts:80` tạo run `preview` chờ commit). Báo cáo này không ghi gì, nên run sẽ treo mãi ở `preview`, và màn preview chung không diễn giải được "khớp theo quy tắc nào". |
| Vì sao không đặt ở `cong-no-vt` | Loại ở vòng này | Phải thiết kế thêm quyền xem dữ liệu ngân hàng cho nhân viên. Nếu chủ muốn kế toán xem, đường rẻ nhất là xuất Excel (phase 6A), không phải chuyển trang. |
| Lưu dòng sổ ngân hàng | Không lưu | Tệp xuất là lũy kế từ đầu năm (03/01–05/12), nên tệp mới thay tệp cũ. Dòng "đã xử lý" tự biến mất khỏi mục chưa ghi nhận khi kế toán nhập thanh toán vào ERP. Sổ không có số chứng từ (mọi dòng là "UNC"), nên khóa định danh dòng sẽ dễ vỡ. |
| Thứ duy nhất được lưu | Bảng quy tắc diễn giải (2 bảng nhỏ) và loại bàn giao mới `bank_reconcile` | Quy tắc trỏ tới `projects.id` bằng khóa ngoại, không trỏ tới mã. Mã dự án ở production đã lệch bản dev, nên bảng từ khóa cứng trong code chắc chắn lỗi thời. |
| Suy công trình | Danh sách quy tắc **có thứ tự, quy tắc khớp đầu tiên thắng**: cụm từ bắt buộc (1–3), cụm loại trừ, công trình ứng viên (1..n), công trình "cùng họ" | Đây chính là chuỗi `if` của prototype (`reconcile_bank_prototype.py:18-42`) chuyển thành dữ liệu. Tất định, và mỗi dòng nói được "khớp quy tắc #k". |
| Hiển thị NCC | Dòng đã khớp hiện tên NCC và Chủ thể của dòng ERP đã khớp. Dòng chưa ghi nhận ghi rõ "sổ ngân hàng không ghi NCC" kèm gợi ý gần đúng | Bài học mục 3 của gói bằng chứng: người duyệt cần liếc tên NCC để bắt khớp nhầm. |
| Sổ quỹ tiền mặt | Cùng chữ ký, cùng bộ đọc; báo cáo hiện trạng thái rỗng có giải thích và **tắt chiều ngược** | Nếu để chiều ngược chạy trên sổ quỹ, mọi khoản trả của ERP sẽ hiện thành "sổ không có". |
| Vai trò AI | Không dùng AI trong phần lõi | Xem mục 1.1. |

### 1.1 AI dùng ở đâu, cấm ở đâu

- **Cấm tuyệt đối:** đọc tệp (TCVN3 là bảng ánh xạ 1:1), nhận diện loại tệp (chữ ký tiêu đề), lọc dòng TK 331, khớp số tiền và ngày, phân trạng thái "đã ghi / chưa ghi". Các bước này phải cho cùng kết quả mỗi lần chạy và phải giải thích được từng dòng; một mô hình ngôn ngữ không bảo đảm được cả hai.
- **Không gửi sổ ngân hàng cho AI:** tệp chứa toàn bộ dòng tiền. Phần lõi không gửi một byte nào ra ngoài.
- **Chỗ AI có giá trị thật (phase 5, có điều kiện):** gợi ý **quy tắc** cho các diễn giải chưa có quy tắc nào bắt. Đầu vào chỉ gồm diễn giải đã bỏ số tiền và ngày, cùng danh sách dự án ứng viên. Đầu ra là đề xuất quy tắc; hệ thống kiểm tất định (id thuộc ứng viên, cụm từ có thật trong diễn giải), rồi chủ duyệt từng quy tắc. AI đề xuất cách đọc chữ, không bao giờ quyết định tiền.
- **Nhận định thẳng:** với khoảng 15 dự án, chủ tự nhập chừng 10 quy tắc mất 10–15 phút. AI ở đây tiết kiệm ít mà tốn một loại việc mới trong spool. Tôi khuyên chỉ xây phase 5 khi có tín hiệu nêu ở phase đó.

### 1.2 Vòng đời một tệp

`uploaded` → chủ bấm "Nhận diện mẫu" → chữ ký khớp → `proposed` với `docType = bank_ledger` → chủ bấm "Mở bảng đối chiếu" → `withInboxHandoff` (loại `bank_reconcile`, không ghi dữ liệu nghiệp vụ, giống `summary_only` ở `lib/hop-tep-ai/inbox-confirm.ts:172`) → `handed_off`, `targetHref` trỏ tới trang báo cáo. Giữ nguyên bất biến "mọi tệp kết thúc ở `handed_off` hoặc `discarded`".

## 2. Các phase

Cổng chất lượng chung của mỗi phase: `tsc`, lint, unit, integration trên Postgres tạm của riêng phiên (không dùng 5433, không dùng chung 5435), `risk:verify`, `next build` ngoài OneDrive. Mỗi phase một PR.

### Phase 1 — Đọc và nhận diện sổ ngân hàng (2 ngày)

**Mục tiêu:** Hộp tệp AI nhận tệp, nhận diện đúng loại không qua AI, và đọc ra danh sách bút toán đã kiểm tổng.

**Tệp tạo:**
- `lib/text/tcvn3.ts` — `tcvn3ToUnicode(s)`, bảng 67 ký tự; hàm thuần.
- `lib/hop-tep-ai/bank-reconcile/bank-ledger-signature.ts` — nhận diện từ `WorkbookHead` (61 dòng đầu là đủ: tiêu đề ở dòng 2, cột ở dòng 5).
- `lib/hop-tep-ai/bank-reconcile/bank-ledger-parse.ts` — đọc cả workbook thành `BankLedger { kind, encoding, companyTitle, periodStart, periodEnd, rows[], declaredTotals, parsedTotals }`.
- `lib/hop-tep-ai/bank-reconcile/handoff-bank-reconcile.ts` — xác nhận qua `withInboxHandoff`.
- `prisma/migrations/<ts>_hop_tep_ai_bank_reconcile/migration.sql` — nới CHECK `handoffKind` (theo mẫu `20261203120000_hop_tep_ai_price_quotes`).
- `app/(app)/hop-tep-ai/[itemId]/doi-chieu/page.tsx` — bản đầu chỉ hiện tóm tắt đọc tệp.

**Tệp sửa:** `lib/hop-tep-ai/inbox-types.ts` (thêm `bank_ledger`, `bank_reconcile` và nhãn), `excel-detect.ts` (gọi chữ ký sổ ngân hàng trước `matchTemplates`), `excel-proposal.ts` (đề xuất `bank_ledger`; AI không được trả loại này), `inbox-confirm.ts` (nhánh xác nhận), `inbox-queries.ts` (`handoffHref`), `app/(app)/hop-tep-ai/[itemId]/confirm-card.tsx` và `page.tsx` (nút và link).

**Các bước:**
1. Chữ ký: dòng tiêu đề cột phải đúng 11 cột `ngay | so ct | dien giai | tai khoan | thu nt | chi nt | ty gia | thu | chi | so du | so du nt` sau khi chuẩn hóa. So **hai lần**: nguyên văn và sau `tcvn3ToUnicode`. Lần nào khớp thì ghi `encoding = unicode | tcvn3`. Không bao giờ đổi mã một tệp đã là Unicode (đổi mã hai lần làm hỏng chữ).
2. Dòng 2 quyết định `kind`: chứa "so tien gui ngan hang" → `bank`; chứa "so chi tiet tk" → `account_detail` (sổ quỹ). Tiêu đề khác với cùng cột → vẫn nhận, `kind = account_detail`, kèm cảnh báo.
3. Bộ đọc: kiểm `checkXlsxZip` lại trước khi đọc cả workbook (như `handoff-import.ts:71`). Đọc giá trị thô cho `Thu`/`Chi` (số nguyên VND). Ngày nhận cả chuỗi `dd/mm/yyyy` có khoảng trắng lẫn ô ngày thật. Bỏ dòng ngày rỗng `"   /  /  "` và 3 dòng ký tên.
4. **Kiểm tổng tất định:** tổng `Thu` và `Chi` đọc được phải bằng dòng "tổng phát sinh" ở đầu tệp. Lệch thì trang báo cáo hiện băng đỏ và không cho kết luận.
5. `bank_ledger` chỉ sinh ra từ chữ ký: thêm vào danh sách loại AI không được trả, và `inbox-confirm` từ chối `bank_ledger` khi đề xuất không mang dấu chữ ký (giống điều kiện `import_excel` ở `inbox-confirm.ts:138`).
6. Kiểm ở đầu phase: `docType` chỉ nằm trong JSON `proposal` hay cũng có CHECK. Nếu có CHECK thì nới trong cùng migration.

**Test:**
- Unit `tcvn3`: test dựng bộ mã hóa ngược từ chính bảng ánh xạ, mã hóa câu Unicode giả rồi giải lại; ký tự ngoài bảng giữ nguyên.
- Unit chữ ký và bộ đọc: workbook dựng trong bộ nhớ bằng `XLSX.utils.aoa_to_sheet` với chữ TCVN3 sinh từ chữ giả; các ca: sổ ngân hàng, sổ quỹ, bản Unicode, thiếu một cột, dòng tổng lệch, ngày là ô ngày.
- Unit loại trừ: tệp sổ ngân hàng không khớp mẫu import nào; mọi fixture mẫu import hiện có không khớp chữ ký sổ ngân hàng (mở rộng test "không hai mẫu cùng khớp").
- Integration: migration nhận `bank_reconcile`; hai xác nhận song song (`Promise.all`) chỉ một lần thành công; người không phải chủ nhận 404 ở trang báo cáo.

**Tiêu chí nghiệm thu:** tệp thật (kiểm ngoài repo) đọc ra đúng 1.146 dòng, 154 dòng chi TK 331, tổng khớp dòng tổng phát sinh; sổ quỹ đọc ra 580 dòng, 0 dòng 331; không lượt AI nào bị dùng.

**Rủi ro:**
- *Phần mềm kế toán đổi cột hoặc tiêu đề.* Tín hiệu: tệp rơi vào `EXCEL_NO_TEMPLATE`. Phản ứng: không nới chữ ký bằng so khớp mờ; thêm một biến thể tiêu đề cụ thể kèm fixture.
- *Bảng 67 ký tự thiếu chữ hoa có dấu.* Tín hiệu: diễn giải sau đổi mã còn ký tự Latin-1 lạ (đếm và hiện số dòng). Phản ứng: bổ sung ký tự vào bảng kèm test; so khớp quy tắc vốn đã bỏ dấu và thường hóa nên ít bị ảnh hưởng.

### Phase 2 — Quy tắc diễn giải → công trình (1,5 ngày)

**Mục tiêu:** chủ dạy hệ thống cách đọc diễn giải bằng quy tắc lưu trong DB, trỏ tới id dự án.

**Tệp tạo:**
- `prisma/migrations/<ts>_bank_description_rules/migration.sql` và model trong `prisma/schema.prisma` (mục 3).
- `lib/hop-tep-ai/bank-reconcile/description-rules.ts` — hàm thuần `inferProject(desc, rules)` trả `{ ruleId, outcome, candidateIds, relatedIds }`.
- `lib/hop-tep-ai/bank-reconcile/rule-service.ts` — đọc, tạo, sửa, đổi thứ tự, xóa mềm; kiểm chủ; ghi audit.
- `app/(app)/hop-tep-ai/[itemId]/doi-chieu/rule-panel.tsx`, `actions.ts`.

**Các bước:**
1. Chuẩn hóa một chỗ cho cả diễn giải lẫn cụm từ: bỏ dấu, thường hóa, gộp khoảng trắng và dấu câu (dùng lại `normVtName` ở `lib/text/norm-vt-name.ts` nếu hành vi tách "số–chữ" không làm hỏng cụm như "gt so 18"; nếu hỏng thì viết hàm riêng, có test).
2. Ngữ nghĩa: duyệt theo `position`; quy tắc khớp khi mọi cụm bắt buộc xuất hiện và không cụm loại trừ nào xuất hiện; quy tắc đầu tiên thắng. `outcome = project` cho công trình ứng viên và công trình cùng họ; `outcome = out_of_scope` gắn nhãn (ví dụ "Điện nước") và đưa dòng ra khỏi phần khớp.
3. Dự án đã xóa mềm bị bỏ khỏi ứng viên lúc đọc. Quy tắc không còn ứng viên nào thì hiện cảnh báo, không âm thầm khớp "mọi công trình".
4. Giao diện: từ một dòng "Chưa rõ công trình", chủ bấm "Thêm quy tắc". Hộp thoại điền sẵn diễn giải để chủ cắt lấy cụm phân biệt, chọn công trình, và **xem trước số dòng quy tắc sẽ bắt** trước khi lưu.
5. Không seed quy tắc công trình bằng migration (mã lệch giữa các môi trường). Ba quy tắc `out_of_scope` chung, không trỏ dự án (nộp tiền điện, nộp tiền nước, cọc tiền nước), được seed.
6. Khởi tạo ở production: lúc nghiệm thu, người phát hành cùng chủ nhập khoảng 10 quy tắc qua giao diện theo danh sách cụm từ trong ghi chú phát hành (cụm từ là tên công trình, không phải dữ liệu nhạy cảm).

**Test:** unit cho thứ tự, cụm loại trừ, nhiều ứng viên, cùng họ, dự án đã xóa, diễn giải không khớp gì; integration cho CRUD, đổi thứ tự trong transaction, audit, người không phải chủ bị từ chối.

**Tiêu chí nghiệm thu:** bộ quy tắc tương đương chuỗi `if` của prototype cho cùng kết quả suy công trình trên 154 dòng thật (kiểm ngoài repo); đổi mã dự án không làm hỏng quy tắc.

**Rủi ro:**
- *Quy tắc `out_of_scope` quá rộng che mất khoản trả NCC thật.* Tín hiệu: tab "Ngoài phạm vi" tăng số dòng hoặc tổng tiền bất thường sau khi thêm quy tắc. Phản ứng đã định: bước xem trước là bắt buộc, và tab này luôn hiện tổng theo từng quy tắc.
- *Chủ thấy việc nhập quy tắc nặng.* Tín hiệu: sau nghiệm thu còn hơn 10 dòng "Chưa rõ công trình". Phản ứng: kích hoạt phase 5.

### Phase 3 — Bộ khớp thuần và dữ liệu ERP (2,5 ngày)

**Mục tiêu:** chuyển 8 quy tắc đã chứng minh sang TypeScript thuần, cho kết quả trùng prototype trên dữ liệu thật.

**Tệp tạo:**
- `lib/hop-tep-ai/bank-reconcile/reconcile-match.ts` — các lượt khớp; vào là dòng UNC đã suy công trình, dòng sổ và dòng chi tiền dự án; ra là kết quả từng dòng.
- `lib/hop-tep-ai/bank-reconcile/reconcile-hints.ts` — gợi ý gần đúng và lý do cho chiều ngược.
- `lib/hop-tep-ai/bank-reconcile/reconcile-data.ts` — nạp ERP (chỉ đọc) và ráp báo cáo.

**Các bước:**
1. Tiền là số nguyên VND; ngày là ngày nghiệp vụ (`toBusinessDateUtc`). Mọi vòng lặp duyệt theo thứ tự cố định (ngày, số dòng Excel; id ERP) để cùng đầu vào luôn cho cùng đầu ra.
2. Nạp ERP: `ledger_transactions` loại `material` + `thanh_toan`, chưa xóa, ngày trong `[đầu kỳ − 35 ngày, cuối kỳ + 35 ngày]`; `project_cash_payments` có `bankVnd > 0` hoặc `cashVnd > 0`, chưa xóa.
3. Thứ tự lượt giữ nguyên prototype: gộp dòng chỉ-TT và chỉ-HĐ cùng NCC × công trình × ngày → 1:1 cùng công trình (0, 3, 10 ngày) → 1:1 khác công trình (chỉ khi cùng họ theo `relatedIds` hoặc số tiền lẻ) → nhiều UNC = một dòng sổ (±3 ngày; ±35 ngày khi tổng lẻ; tối đa 16 ứng viên, tổ hợp 2–4) → một UNC = nhiều dòng sổ cùng NCC (±3 ngày) → trang Chi tiền Dự án → gợi ý.
4. Khác prototype một điểm, có chủ đích: dòng **chưa có quy tắc nào bắt** chỉ được khớp khi số tiền lẻ và lệch ≤ 3 ngày (prototype cho khớp mọi công trình). Lý do: ở production ngày đầu chưa có quy tắc, số tròn triệu sẽ khớp bừa.
5. Mỗi kết quả mang `matchRule` (mã lượt), `gapDays`, id dòng ERP, và `strength`: *mạnh* (cùng ngày hoặc số lẻ, cùng công trình, chỉ một ứng viên) hay *yếu* (số tròn có từ hai ứng viên, lệch hơn 3 ngày, khác công trình, khớp gộp).
6. Trạng thái: đã ghi sổ / đã ghi khác công trình / chỉ có ở Chi tiền Dự án / chưa ghi nhận / sau khoản trả mới nhất của ERP / ngoài phạm vi / chưa rõ công trình.
7. Chiều ngược: dòng thanh toán ERP trong kỳ của tệp chưa được dùng, kèm lý do tất định nếu có: "có khoản tiền mặt cùng số ở Chi tiền Dự án #id" hoặc "dòng TT/HĐ lệch ngày với dòng kia".
8. Bất biến để chống khớp nhầm: với mỗi công trình, `Σ UNC − Σ thanh toán ERP trong kỳ` được tính độc lập với việc ghép cặp và hiện cạnh kết quả ghép. Ghép sai không đổi được con số này.

**Test:** unit, mỗi quy tắc 2–8 của gói bằng chứng một ca dương và một ca âm; ca âm bắt buộc: UNC số tròn triệu không được khớp sang công trình khác họ; hai UNC cùng số cùng ngày chỉ dùng mỗi dòng ERP một lần; tổ hợp vượt 16 ứng viên bị bỏ qua và báo; chạy hai lần cho kết quả giống hệt. Fixture hoàn toàn tổng hợp.

**Tiêu chí nghiệm thu (kiểm ngoài repo, dữ liệu không commit):** trên cùng tệp và cùng bản xuất ERP mà prototype đã chạy, bộ khớp TypeScript cho 94 đã ghi / 25 chưa ghi / 5 sau ngày ERP / 9 dòng chiều ngược; mọi dòng lệch với prototype được giải thích bằng bước 4.

**Rủi ro:**
- *Lệch kết quả với prototype.* Tín hiệu: bảng so từng dòng khác nhau. Phản ứng: không phát hành phase 4 khi còn dòng lệch chưa giải thích; prototype là chuẩn.
- *Khớp nhầm số tròn che khoản thiếu.* Tín hiệu: cột chênh lệch theo công trình (bước 8) khác tổng dòng "chưa ghi nhận". Phản ứng: trang hiện cảnh báo ở công trình đó và liệt kê các khớp *yếu* lên đầu.

### Phase 4 — Trang báo cáo và phát hành (2 ngày)

**Mục tiêu:** chủ mở tệp và thấy ngay khoản chi ngân hàng nào chưa ghi nhận, theo công trình, cùng chiều ngược.

**Tệp tạo hoặc sửa:** `app/(app)/hop-tep-ai/[itemId]/doi-chieu/page.tsx` (hoàn chỉnh), `report-tabs.tsx`, `unrecorded-by-project.tsx`, `erp-only-table.tsx`, `match-explain.tsx`; `docs/` mục Hộp tệp AI.

**Các bước:**
1. Đọc `node_modules/next/dist/docs/` phần `searchParams` và server component trước khi viết (AGENTS.md).
2. Đầu trang: kỳ của tệp, số dòng, kết quả kiểm tổng, "ERP tính đến lúc mở trang", ngày khoản trả mới nhất trong ERP; cảnh báo nếu đã có tệp sổ ngân hàng mới hơn trong hộp.
3. Tab mặc định **"Chưa ghi nhận"**: nhóm theo công trình, mỗi nhóm có số UNC, tổng tiền, chênh lệch độc lập (phase 3 bước 8); từng dòng có ngày, số tiền, diễn giải, quy tắc đã bắt, gợi ý. Nhóm "Sau khoản trả mới nhất của ERP" tách riêng để không báo động giả. Nhóm "Chưa rõ công trình" có nút thêm quy tắc.
4. Tab "Đã ghi sổ": hiện NCC, Chủ thể, công trình, ngày, số TT/HĐ của dòng ERP, link sang trang NCC; khớp *yếu* xếp trên cùng.
5. Tab **"ERP có, sổ ngân hàng không có"**: theo công trình, có NCC và lý do. Lọc mặc định theo Chủ thể có tên trùng dòng 1 của tệp nếu đúng một Chủ thể trùng; không thì hiện tất cả kèm ghi chú.
6. Tab "Ngoài phạm vi" (tổng theo quy tắc) và tab "Quy tắc".
7. Sổ quỹ (`kind = account_detail`) hoặc tệp không có dòng chi 331: hiện "Tệp này không có khoản chi TK 331; sổ quỹ tiền mặt chi cho đội nội bộ nên không thuộc đối chiếu NCC", kèm 5 tài khoản đối ứng nhiều dòng nhất để chủ thấy tệp đã được đọc; tắt tab chiều ngược.
8. Mục "Cách đọc" cố định, chuyển từ sheet cùng tên của prototype.
9. Phát hành: sao lưu trước migration, image Docker, nghiệm thu với chủ trên tệp thật, nhập quy tắc ban đầu.

**Test:** unit cho hàm gộp theo công trình và lọc Chủ thể; integration cho trang: chủ thấy báo cáo, người tải lên chỉ thấy trạng thái, tệp sổ quỹ ra trạng thái rỗng, tệp lệch tổng ra băng đỏ.

**Tiêu chí nghiệm thu:** trên production, sau khi nhập quy tắc, số dòng "chưa ghi nhận" theo công trình trùng kết quả đối chiếu một lần (trừ các khoản đã nhập thêm từ 07/12); mở trang dưới 2 giây; không lượt AI nào bị dùng.

**Rủi ro:**
- *Chủ đọc "đã ghi sổ" là chắc chắn đúng NCC.* Tín hiệu: câu hỏi của chủ lúc nghiệm thu. Phản ứng: câu giải thích cố định ở đầu tab và nhãn *yếu*; không đổi thuật toán.
- *Chiều ngược nhiều dòng giả do khác Chủ thể.* Tín hiệu: hơn một nửa dòng chiều ngược thuộc Chủ thể khác. Phản ứng: hỏi chủ câu 3 (mục 6) và cố định bộ lọc.

### Phase 5 — AI gợi ý quy tắc (có điều kiện, 2,5 ngày)

**Điều kiện kích hoạt:** sau hai lần dùng thật, mỗi lần tải vẫn còn từ 10 dòng "Chưa rõ công trình" trở lên, hoặc chủ nói việc nhập quy tắc là gánh nặng. Không có tín hiệu thì không xây.

**Thiết kế:** nút "Cho AI gợi ý quy tắc" ở tab Quy tắc, chủ bấm, một việc trong spool (trần 1 USD / 300 giây). Đầu vào: tối đa 60 diễn giải khác nhau chưa có quy tắc (đã bỏ số tiền, ngày, số tài khoản) và danh sách dự án đang hoạt động (id, mã, tên). Đầu ra: danh sách `{ cụm từ, id dự án, trích dẫn }`. Kiểm tất định trước khi hiện: id ngoài ứng viên bị loại (như `keepCandidate` ở `proposal-resolve.ts:90`); mỗi cụm từ phải xuất hiện nguyên văn (sau chuẩn hóa) trong ít nhất một diễn giải đầu vào; gợi ý trùng quy tắc đang có bị bỏ. Chủ duyệt từng gợi ý qua cùng hộp thoại xem trước của phase 2. AI không bao giờ tự lưu quy tắc.

**Việc phải thiết kế thêm khi kích hoạt:** tệp đã ở `handed_off` nên việc này không dùng được cột `stage` của `ai_inbox_files`; cần chỗ giữ trạng thái việc riêng (một bảng nhỏ) và một loại việc mới ở worker. **Test:** unit cho bộ kiểm gợi ý (id lạ, cụm bịa, trùng lặp); integration cho nhận kết quả bằng compare-and-set. **Rủi ro:** gợi ý sai nhưng nghe hợp lý — tín hiệu là số dòng xem trước bằng 0 hoặc quá lớn; phản ứng là chủ từ chối, hệ thống không lưu gì.

### Phase 6 — Tùy chọn, NGOÀI YÊU CẦU (chờ chủ quyết)

- **6A. Xuất Excel báo cáo (0,5 ngày):** `app/api/hop-tep-ai/[itemId]/doi-chieu/route.ts`, chỉ chủ tải, 4 sheet như prototype. Đáng làm nếu kế toán là người nhập bù, vì kế toán không xem được trang của chủ.
- **6B. Ghi dòng thanh toán từ dòng "chưa ghi nhận" (3 ngày, có ghi sổ):** chủ chọn NCC và công trình, hệ thống gọi `createMaterialTransaction` (`lib/cong-no-vt/material-ledger-service.ts:91`). Ba điều phải giải trước khi nhận: (1) `withInboxHandoff` chỉ bàn giao một lần cho mỗi tệp, trong khi báo cáo sinh nhiều lần ghi theo thời gian, nên cần bảng chống ghi trùng theo dấu vân tay dòng (ngày, số tiền, diễn giải, thứ tự trong các dòng giống hệt) — đây cũng là lúc phải lưu dòng sổ ngân hàng; (2) kỳ đã ký cần admin và `overrideLocked` rồi đông cứng lại; (3) TT và HĐ ghi bằng nhau hay để chủ nhập. Khuyến nghị: chưa làm; để kế toán nhập bù theo danh sách trong một hai tháng rồi mới quyết.

## 3. Mô hình dữ liệu và migration

1. **Phase 1:** nới CHECK `handoffKind` của `ai_inbox_files`, thêm `'bank_reconcile'`. Chỉ nới, không đổi dữ liệu. Rollback: dựng lại CHECK cũ khi chưa có dòng nào mang giá trị mới.
2. **Phase 2:** hai bảng mới.
   - `bank_description_rules`: `id`, `position` (int), `phrases` (text[], đã chuẩn hóa, 1–3), `excludePhrases` (text[]), `outcome` (CHECK `project | out_of_scope`), `label` (nhãn nhóm ngoài phạm vi), `createdById` (nullable cho dòng seed), `createdAt`, `updatedAt`, `deletedAt`.
   - `bank_description_rule_projects`: `ruleId` (FK, cascade), `projectId` (FK tới `projects`, restrict), `related` (boolean), khóa chính `(ruleId, projectId)`.
   - Rollback: xóa hai bảng; không bảng nghiệp vụ nào phụ thuộc.
3. Không thêm cột vào `ledger_transactions` hay `project_cash_payments`. Không lưu dòng sổ ngân hàng.
4. **Sao lưu:** trước mỗi migration ở production, sao lưu `ngoquyen-bansao-pg` theo quy trình phát hành hiện có; cả hai migration chỉ thêm, chạy lại an toàn.

## 4. Giả định chịu lực và lúc thiết kế ngừng đúng

| Giả định | Độ tin | Thiết kế ngừng đúng khi |
|---|---|---|
| Tệp xuất là lũy kế từ đầu năm, tệp mới thay tệp cũ | Trung bình | Kế toán xuất theo tháng: báo cáo vẫn đúng trong kỳ của tệp, nhưng khớp gộp ±35 ngày ở mép kỳ yếu đi. Khi đó cho chọn nhiều tệp ghép kỳ, hoặc mới cần lưu dòng. |
| Tệp gốc còn trong kho sau `handed_off` (trang tệp luôn có link "Mở tệp") | Cao, chưa kiểm chính sách dọn kho | Nếu có dọn tệp cũ: lưu ảnh chụp các dòng đã đọc vào `handoff` lúc xác nhận. |
| Khoản trả NCC luôn là dòng Chi có TK đối ứng bắt đầu `331`, không phải `3331` | Cao (đã kiểm trên tệp thật) | Kế toán hạch toán trả NCC qua tài khoản khác: các dòng đó không bao giờ hiện. Tóm tắt theo tài khoản đối ứng ở đầu trang giúp chủ nhận ra. |
| Số tiền UNC bằng TT hoặc HĐ của dòng sổ | Cao (79% tự khớp) | NCC bị trừ phí hoặc trả gộp nhiều công trình: dòng rơi vào gợi ý gần đúng, không tự khớp. Chấp nhận. |
| Sổ không ghi tên NCC, nên "đã ghi" chỉ là công trình + số tiền + ngày | Chắc chắn | Hai NCC cùng công trình cùng số tròn trong 10 ngày: có thể ghép chéo. Chênh lệch theo công trình (phase 3 bước 8) vẫn đúng. |
| Chủ duy trì khoảng 10–20 quy tắc | Trung bình | Quy tắc vượt khoảng 50 hoặc chồng chéo khó hiểu: thứ tự "đầu tiên thắng" hết dễ đọc; cần công cụ kiểm xung đột. |
| Còn ít dòng "không bao giờ cần ghi" nằm ngoài quy tắc `out_of_scope` | Trung bình | Hơn khoảng 15 dòng lẻ treo mãi: thêm đánh dấu theo từng dòng (cần dấu vân tay dòng, cùng nền với 6B). |
| Quy mô: khoảng 1.000 dòng sổ, vài trăm thanh toán | Cao | Trên khoảng 20.000 dòng hoặc 5.000 thanh toán: tính lại mỗi lần mở trang chậm; khi đó mới cần cache theo `fileSha256`. |

## 5. Ước lượng công

| Phase | Công | Ghi chú |
|---|---|---|
| 1. Đọc và nhận diện | 2 ngày | có migration CHECK |
| 2. Quy tắc diễn giải | 1,5 ngày | có migration 2 bảng |
| 3. Bộ khớp thuần | 2,5 ngày | gồm so khớp với prototype |
| 4. Trang báo cáo, phát hành | 2 ngày | gồm nghiệm thu với chủ |
| **Lõi (đủ yêu cầu)** | **8 ngày** | không dùng AI |
| 5. AI gợi ý quy tắc | 2,5 ngày | chỉ khi có tín hiệu |
| 6A. Xuất Excel | 0,5 ngày | ngoài yêu cầu |
| 6B. Ghi sổ từ báo cáo | 3 ngày | ngoài yêu cầu, có ghi sổ |

Phase 2 và phase 3 độc lập về tệp, làm song song được; phase 4 cần cả hai.

## 6. Câu hỏi cho chủ (tối đa 5)

1. Tiền điện, nước tại công trình và các dịch vụ hạch toán qua 331 (pháp lý, phần mềm, bàn ghế): mặc định xếp "ngoài phạm vi", hay chủ muốn thấy chúng trong mục chưa ghi nhận của công trình?
2. Ai nhập bù các khoản còn thiếu? Nếu là kế toán, chủ muốn gửi danh sách bằng Excel (6A) hay cho kế toán một quyền xem riêng?
3. Sổ ngân hàng này thuộc Chủ thể nào trong ERP? Các khoản trả do Chủ thể khác hoặc cá nhân chi có nên ẩn khỏi mục "ERP có, sổ ngân hàng không có" không?
4. Kế toán sẽ luôn xuất sổ từ đầu năm đến hiện tại, hay xuất theo từng tháng?
5. Chủ có muốn tạo dòng thanh toán ngay từ báo cáo (6B) không, hay giữ báo cáo ở mức chỉ xem như yêu cầu ban đầu?
