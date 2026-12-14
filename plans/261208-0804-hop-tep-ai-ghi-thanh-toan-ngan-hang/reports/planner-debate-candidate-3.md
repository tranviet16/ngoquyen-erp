# Phương án 3 — Vận hành và người dùng: ghi thanh toán NCC thẳng từ báo cáo đối chiếu ngân hàng

09/12/2026 · ứng viên số 3 · góc nhìn: quy trình đối chiếu hằng tháng của chủ (không phải lập trình viên), số lần bấm và số quyết định, lý do chặn rõ ràng, rủi ro phát hành trên một máy production Windows/Docker Desktop. Đầu vào: `reports/debate-evidence-packet.md`; mọi trích dẫn file:line đã kiểm lại trên repo hôm nay.

## 1. Cách tiếp cận

Ý cốt lõi: **mỗi quyết định của chủ chỉ phải làm một lần (lưu lại cho các tháng sau), mỗi chỗ bị chặn nói rõ lý do kèm việc cần làm, và mỗi lần ghi là một lô hoàn tác được thật** (gỡ cả những gì lô sinh ra kèm, nếu chưa ai đụng vào). Báo cáo vẫn dựng lại mỗi lần mở như đợt 6. Chỉ lưu thêm hai loại dữ liệu: gán người nhận / mã đối tượng (quyết định của chủ), và lô ghi cùng liên kết UNC ↔ dòng sổ (sự thật đã ghi).

Quy trình của chủ mỗi tháng (mục tiêu ≤ 10 phút từ tháng thứ hai):
1. Nhận tệp "Sổ chi tiết tài khoản" TK 112 (từ đầu năm) từ kế toán, **tự tải lên** Hộp tệp AI, bấm Nhận diện mẫu Excel rồi Mở bảng đối chiếu. Đây là luồng cũ, chỉ thêm mẫu mới.
2. Thẻ **Việc cần làm** ở đầu trang đếm sẵn: tên người nhận chưa gán, mã chưa gán, UNC ghi được, UNC cần chọn công trình, UNC trước mốc (chỉ để biết), lô hoàn tác được.
3. **Gán người nhận và mã** trong một bảng, lưu một lần. Nút "Nhận mọi gợi ý trùng tên" chỉ áp cho tên trùng chính xác. Lần đầu khoảng 61 tên và 26 mã; các tháng sau chỉ còn tên / mã mới.
4. **Chọn UNC**: mỗi mục có nút "Chọn tất cả n dòng ghi được". Dòng ghi được có ô chọn, TT / HĐ / Cả hai (mặc định Cả hai) và ô công trình (chỉ hiện khi công trình còn mơ hồ). Dòng không ghi được mang đúng một nhãn lý do.
5. **Xem trước** (máy chủ tính lại toàn bộ): tổng theo cặp NCC × công trình, kỳ tháng sẽ tự tạo và phiếu chờ sẽ vào sổ, kỳ đã ký phải ghi đè, dòng nghi trùng. Chủ tick xác nhận theo nhóm rồi bấm **Ghi n dòng**.
6. **Kiểm**: trang tải lại, các UNC vừa ghi nằm ở "Đã ghi sổ — lô #n", kèm link sang sổ công nợ của từng NCC.
7. **Hoàn tác** từ danh sách "Lô đã ghi từ sổ ngân hàng". Danh sách này ở cuối mọi báo cáo sổ ngân hàng và ở trang Hộp tệp AI, nên vẫn còn khi tệp đã bị bỏ. Chủ xem trước những gì sẽ gỡ / giữ, rồi bấm Hoàn tác.

Lần ghi đầu tiên trên production là một **lô thử 2 dòng**: ghi, kiểm sổ công nợ, hoàn tác, kiểm sổ đã trở về như cũ, rồi mới ghi lô thật. Bước này nằm trong nghiệm thu đợt 2.

## 2. Quyết định chính

| Vấn đề | Quyết định | Bằng chứng | Giả định chịu lực nhất | Hỏng đầu tiên thế nào |
|---|---|---|---|---|
| Nhận mẫu mới | Thêm loại sổ `account_detail_all` ("Sổ chi tiết tài khoản (toàn bộ TK 112, có người nhận)"). Mỗi cột nhận nhiều tên: account ← "tai khoan" / "tk doi ung"; thu ← "thu" / "ps no"; chi ← "chi" / "ps co"; thêm payee ← "ong ba" (không bắt buộc). Tăng `BANK_LEDGER_PARSER_VERSION` 1 → 2 | Tên cột so khớp chính xác `bank-ledger-layout.ts:24,136`; "so chi tiet tai khoan" không qua `startsWith("so chi tiet tk")` :104; dòng đầu / tổng / cuối ở đầu bảng đã có nhãn `bank-ledger-parse.ts:115–121` | Với sổ TK 112: PS nợ = thu, PS có = chi (đã kiểm: đầu + nợ − có = cuối) | Kế toán xuất nhầm sổ chi tiết của TK khác có cùng tiêu đề: tổng vẫn khớp nhưng chiều ngược sai. Đầu trang ghi "chủ xác nhận 09/12: mẫu này là toàn bộ TK 112" |
| Mã đối tượng | Tách phần sau ":" hoặc "." đầu tiên của TK đối ứng, **giải mã TCVN3 trước**, viết hoa, gộp khoảng trắng. `tk` chỉ giữ phần số | `cellText` đọc thô `bank-ledger-parse.ts:101,196`; `isPayableAccount` :112 dùng tiền tố ASCII nên không đổi | Mã luôn đứng sau dấu phân cách đầu tiên | Mã có "§" chưa giải mã thì gán không khớp. Fixture test có chữ "Đ" |
| Khóa UNC | `sha256("v1"│ngày│số tiền│diễn giải chuẩn hóa│người nhận chuẩn hóa│mã│thứ tự trong nhóm giống hệt)`. Khóa không gắn với tệp. Hàm thuần, có test giá trị cố định | 14 cặp (ngày, tiền) lặp; thứ tự trong ngày không cố định; Số CT chỉ là "UNC" (gói §3) | Kế toán không sửa diễn giải giữa hai lần xuất | Diễn giải đổi thì khóa đổi. Tầng khớp liên kết thứ hai (ngày + tiền + người nhận) đỡ trường hợp này |
| Liên kết UNC ↔ dòng sổ | Liên kết chụp lại dòng sổ lúc ghi. Khi dựng báo cáo (chỉ với tệp có người nhận), dòng sổ đã liên kết được gán thẳng cho UNC **trước** bộ khớp và rút khỏi bể khớp (không vào `mergeLedger`). Dòng sổ khác ảnh chụp thì UNC hiện "Đã ghi — dòng sổ đã sửa"; dòng bị xóa tay thì liên kết chết và UNC khớp lại như thường | `mergeLedger` `reconcile-work.ts:53–76`; gọi ở `reconcile-match.ts:111` | Liên kết đáng tin hơn khớp theo số | Dòng sổ bị sửa tay: UNC không mở lại để ghi, chủ thấy cờ vàng |
| Bộ khớp biết NCC | **Không lọc theo NCC.** NCC chỉ dùng để ưu tiên trong cùng lượt cửa sổ (cùng NCC trước, rồi lệch ngày nhỏ nhất) và gắn cờ "khớp dưới NCC khác" | `eligible` `reconcile-match.ts:23–28`; `tryMatchLedger` :31–52 | Gán người nhận đúng | Gán sai NCC: dòng vẫn "Đã ghi sổ" (không ghi trùng) nhưng mang cờ khác NCC |
| Phạm vi và công trình | Thứ tự: quy tắc ngoài phạm vi của chủ → người nhận "không phải NCC" → điện nước → quy tắc công trình → mã đã gán công trình → cách viết trả NCC hoặc người nhận là NCC → chưa xếp loại. Quy tắc và mã chỉ hai công trình khác nhau: ứng viên là hợp của hai bên, kèm cờ, và phải chọn tay khi ghi | `inferProject` `description-rules.ts:77–94` | Mã cấp công trình ứng 1–1 với dự án ERP | Mã cấp NCC bị gán nhầm thành công trình. Xem trước hiện nguồn công trình (quy tắc / mã / chọn tay) |
| UNC trước mốc | Trạng thái mới `pre_cutover` (chưa khớp và ngày ≤ mốc): mục riêng, thu gọn, không tô đỏ, không bao giờ ghi được | Quyết định 09/12; 129/156 ≤ 26/10; `getMaterialCutoverDate` `pair-scope.ts:113` | Mốc lấy từ cấu hình lúc dựng báo cáo | Mốc bị đổi thì số trong mục đổi theo; lúc ghi vẫn kiểm mốc dưới khóa |
| Ngày cắt | `loadCutoff` bỏ các dòng có liên kết lô còn sống, để dòng ghi từ sổ ngân hàng không dời "ngày dữ liệu ERP" | `reconcile-erp-source.ts:61–73` | "Ngày dữ liệu ERP" nghĩa là đội đã nhập tới đâu | Không còn dòng nhập tay nào sau mốc: ngày cắt lùi về trước mốc (xem mục 6) |
| Chiều ngược | Bật cho mẫu mới qua một hàm `reverseEnabledFor(bookKind)`, thay hai chỗ đang lặp. Chiều ngược chia hai nhóm: "sau mốc" (mở sẵn) và "trước mốc / chuyển đổi" (thu gọn) | `reconcile-data.ts:83`; `reconcile-erp-source.ts:110`; 180 dòng chuyển đổi | Quyết định 09/12 | Không chia nhóm thì dòng lũy kế chuyển đổi làm ngập mục |
| Đường ghi | Mỗi lô một transaction: khóa NCC (id tăng dần) → kiểm lại vân tay ERP → **kiểm hết mọi dòng rồi mới ghi** → `LedgerService.create(data, tx)`. Dòng ở kỳ đã ký: instance `adminOverride` cục bộ, chỉ dùng **sau khi tự kiểm ngày > mốc**, rồi `refreezeSignedPeriodsFrom` | `ledger-service.ts:197–211`; override bỏ mọi kiểm kể cả mốc `period-lock.ts:114`; `lockedKindOf` `locked-delivery-edit.ts:47`; instance cục bộ :167; đông cứng lại :218; tiền lệ `material-ledger-service.ts:99–104` | Lô ≤ 50 dòng giữ khóa < 2 s trên VIETPC (chưa đo) | Lô lớn có nhiều kỳ đã ký phải đông cứng lại: người khác ghi phiếu cùng NCC hết giờ 5 s |
| Xem trước và token | Xem trước và ghi dùng chung một hàm dựng kế hoạch. Token = sha256(kế hoạch + tập xác nhận bắt buộc + vân tay ERP). Tập xác nhận client gửi phải **bằng đúng** tập máy chủ tính | Tiền lệ `rule-service.ts:117–160` | Vân tay (đếm, id lớn nhất, `updatedAt` lớn nhất) bắt được mọi thay đổi liên quan | Có người nhập thanh toán đúng lúc ghi: báo "Số liệu đã đổi (có thanh toán mới) — xem trước lại" |
| Nguồn ghi | Chỉ ghi từ tệp **chủ tự tải lên**. Gán người nhận do chủ làm; gợi ý chỉ khi tên trùng chính xác và không bao giờ tự áp | `uploaderId` `schema.prisma:873`; nhân viên có quyền `create` tải được `inbox-service.ts:67,78` | Chủ tự tải tệp mỗi tháng | Kế toán tự tải: khu ghi báo "Tệp do X tải lên — tự tải lại tệp gốc để ghi" |
| Audit | Dòng sổ qua `LedgerService` giữ audit tự động. Lô và liên kết ghi hàng loạt trong `bypassAudit`, kèm một dòng `tx.auditLog.create` trong cùng transaction. Kiểm hết rồi mới ghi, nên lỗi giữa chừng gần như chỉ còn lỗi DB / hết giờ. Nếu vẫn lỗi: một dòng audit bù, ghi ngoài transaction, liệt kê id đã quay lui | `prisma.ts:21–35,175–189`; `alias-service.ts:268–276` | Sau dòng ghi đầu tiên chỉ còn lỗi hạ tầng | Hết giờ giữa lô để lại audit "create" mồ côi, có dòng bù giải thích |
| Hoàn tác | Hoàn tác theo lô, tất cả hoặc không, trên các dòng còn nguyên. Dòng đã sửa tay chặn hoàn tác kèm hướng dẫn gỡ. Kỳ tháng và phiếu chờ do lô sinh ra được gỡ khi "sạch"; không sạch thì giữ và nói lý do | `softDelete` `ledger-service.ts:318–344`; xóa kỳ chưa ký `reconciliation-service.ts:146–170`; kỳ tự tạo `auto-monthly-period.ts:81–128` | Hiệu trước / sau trong transaction là chính xác, vì đang giữ khóa NCC | Phiếu bị sửa giá sau lô: kỳ không sạch, giữ lại và báo rõ |
| Nơi ở của lô | Lô không đọc lại bản đọc: liên kết chép đủ ngày, tiền, diễn giải, người nhận, mã. Danh sách lô dùng một component, hiện ở hai nơi | Bỏ tệp thì xóa `extraction` (`inbox-store.ts:130`) | — | — |

## 3. Mô hình dữ liệu (migration chỉ thêm)

**Đợt 1** — migration `bank_payee_and_code_mappings`:
- `bank_payee_mappings`: `id`, `payeeKey text` (dạng `normalizeDesc`: NFC, chữ thường, gộp khoảng trắng, giữ dấu; 1–120 ký tự), `payeeLabel text` (tên hiển thị, ≤ 120), `outcome text` CHECK ∈ {`supplier`, `not_supplier`}, `supplierId int` FK `suppliers` ON DELETE RESTRICT, `createdById`, `updatedById`, `createdAt`, `updatedAt`.
  - CHECK `(outcome = 'supplier') = (supplierId IS NOT NULL)`.
  - UNIQUE (`payeeKey`), INDEX (`supplierId`).
  - Lý do: một tên người nhận chỉ ứng với một quyết định. Sửa gán là cập nhật tại chỗ (có audit), không xóa mềm rồi tạo lại.
- `bank_object_code_mappings`: `id`, `code text` (đã giải mã, viết hoa, 1–40), `outcome` CHECK ∈ {`project`, `none`}, `projectId int` FK `projects` RESTRICT, cùng các cột người tạo / thời gian.
  - CHECK `(outcome = 'project') = (projectId IS NOT NULL)`, UNIQUE (`code`).
  - Lý do: mã chỉ cho biết công trình. Mã cấp NCC và mã "khách hàng khác" gán `none`.
- Bản đọc (JSON, không cần migration):
  - `bankPayableSchema` thêm `payee: string|null` (≤ 120) và `objectCode: string|null` (≤ 40);
  - bản đọc thêm `counterEntries[]` (≤ 500, gồm dòng, ngày, |tiền|, tk, mã, người nhận, diễn giải): các dòng hoàn tiền / đảo TK 331 mà hiện chỉ được đếm (`bank-ledger-parse.ts:203–207`).

**Đợt 2** — migration `bank_payment_batches`:
- `bank_payment_batches`:
  - cột: `id` (để hiện "lô #n"), `sourceItemId` FK `ai_inbox_files` ON DELETE SET NULL, `sourceFilename`, `sourceSha256 char(64)`, `rowCount int` CHECK > 0, `totalAmount numeric(18,2)`, `effects jsonb NOT NULL` (`createdPeriodIds`, `postedSlipEventIds`, `refrozenPeriodIds`), `createdById`, `createdAt`, `undoneAt`, `undoneById`, `undoEffects jsonb`;
  - CHECK `(undoneAt IS NULL) = (undoneById IS NULL)`.
- `bank_payment_links`:
  - UNC và tệp: `id`, `batchId` FK RESTRICT, `uncKey char(64)`, `uncDate date`, `uncAmount numeric(18,2)` CHECK > 0, `uncDesc` (≤ 300), `payeeLabel`, `objectCode`, `excelRow`;
  - dòng sổ: `ledgerTransactionId` FK `ledger_transactions` RESTRICT, cùng ảnh chụp `supplierId`, `projectId`, `amountTt`, `amountHd`, `sides` CHECK ∈ {`tt`, `hd`, `both`};
  - nguồn gốc: `payeeMappingId` FK SET NULL, `projectSource` CHECK ∈ {`rule`, `code`, `manual`}, `ruleId` / `codeMappingId` nullable, `lockKind` CHECK ∈ {`open`, `signed`};
  - hoàn tác: `undoneAt`, `undoneReason` CHECK ∈ {`batch_undo`, `ledger_row_deleted`}.
- Chỉ mục và ràng buộc của `bank_payment_links`:
  - UNIQUE (`uncKey`) WHERE `"undoneAt" IS NULL`: chặn ghi trùng ở tầng DB, kể cả hai tab hay hai tệp;
  - UNIQUE (`ledgerTransactionId`);
  - INDEX (`batchId`), INDEX (`uncDate`, `uncAmount`) cho tầng khớp thứ hai và nghi trùng.
- `LedgerTransaction`: thêm quan hệ ngược `bankPaymentLink` (chỉ trong schema Prisma, không thêm cột) để `loadCutoff` và loader lọc được.

## 4. Phases

Thứ tự phụ thuộc: P1 song song P2 (không chung tệp) → P3 → P4 (phát hành đợt 1, nghiệm thu, chủ chốt câu hỏi) → P5 → P6 → P7 → P8 (phát hành đợt 2). P5–P7 chạy nối tiếp vì cùng sửa `bank-reconcile-tables.tsx` và loader. Tổng: đợt 1 khoảng 6,5 ngày, đợt 2 khoảng 8 ngày. Mỗi đợt một PR. Mỗi lần phát hành: sao lưu DB production → chạy script build + migrate + đổi container ngoài giờ làm việc → mở một báo cáo sổ ngân hàng và một trang công nợ để kiểm nhanh. Quy ước code: tên tệp kebab-case; không đưa mã kế hoạch, số phase hay mã phát hiện vào comment, tên test hay commit.

### Đợt 1 — chỉ xem và gán (không ghi sổ công nợ)

**P1 · Đọc mẫu mới (1,5 ngày).** Mục tiêu: tệp mẫu mới mở được, đủ 156 dòng chi TK 331, có người nhận và mã đã giải mã.
- Sửa:
  - `bank-ledger-layout.ts`: tên cột dạng danh sách, cột payee, `bookKindOf`;
  - `bank-ledger-parse.ts`: payee, mã, `counterEntries`, `tk` chỉ còn phần số;
  - `bank-reconcile-types.ts`: loại sổ, nhãn, schema, phiên bản 2, trần;
  - `excel-proposal.ts` (nhãn loại sổ).
- Test: `lib/hop-tep-ai/__tests__/bank-ledger-parse.test.ts` (mở rộng), `bank-ledger-fixture.ts` dựng thêm mẫu mới bằng dữ liệu giả, mã TCVN3. Các trường hợp: ngày có khoảng trắng đầu, ô ngày "   /  /    " ở 3 dòng đầu bảng, "33105:" và "33105.", mã có "Đ", dòng chữ ký cuối tệp, fixture cũ vẫn đọc đúng.
- Quay lui: P1 chỉ đổi tầng đọc tệp, không có dữ liệu mới.

**P2 · Gán người nhận và mã (2 ngày).** Mục tiêu: chủ lưu được mọi quyết định gán trong một lần bấm.
- Tạo:
  - migration đợt 1;
  - `lib/hop-tep-ai/bank-reconcile/payee-mapping-service.ts` (nạp gán, gợi ý trùng chính xác với `Supplier.name` / `Project.code` còn sống, lưu cả bảng trong một transaction);
  - `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-payee-mapping-panel.tsx` (client: một bảng tên + một bảng mã, nút "Nhận mọi gợi ý trùng tên", nút "Lưu n gán").
- Sửa:
  - `bank-reconcile-actions.ts`: thêm `saveBankPayeeMappings`, `saveBankCodeMappings`, mỗi hàm một guard phát hành rồi `requireAiOwner`;
  - `prisma/schema.prisma`;
  - `test/risk-manifest-lib-server-actions.ts:55`: sửa mô tả, vì action giờ ghi cả bảng gán.
- Test: integration `test/integration/hop-tep-ai-bank-payee-mapping.integration.test.ts`.
  - Admin không phải chủ AI bị từ chối.
  - NCC đã xóa bị từ chối.
  - Sửa gán là cập nhật tại chỗ.
  - Xóa gán đang có liên kết bị FK chặn.
  - Gợi ý không bao giờ tự lưu.

**P3 · Bộ khớp, trạng thái, mức sẵn sàng ghi (2,5 ngày).** Mục tiêu: số "Chưa ghi nhận" là số thật, và chủ thấy trước dòng nào đợt 2 sẽ ghi được.
- Tạo:
  - `payee-scope.ts` (thuần: thứ tự phạm vi ở mục 2);
  - `unc-key.ts` (thuần);
  - `write-eligibility.ts` (thuần: mã lý do và nhãn tiếng Việt, xem P6);
  - `bank-todo-card.tsx`.
- Sửa:
  - `reconcile-erp-source.ts`: thêm `loadReconcileContext(read, now)`, **dùng chung** cho `reconcile-data.ts` và `rule-service.ts`; nạp gán, mốc, sổ nhân công, đợt thanh toán chưa đóng;
  - `reconcile-match.ts`: dùng `payee-scope`, ưu tiên cùng NCC;
  - `reconcile-hints.ts`: `pre_cutover`, cờ khác NCC, nhóm chiều ngược;
  - `reconcile-types.ts`, `reconcile-view.ts`, `reconcile-explain.ts`, `reconcile-export-sheets.ts` (cột NCC, công trình, "Ghi từ báo cáo");
  - `bank-reconcile-report.tsx`, `-tables.tsx`, `-summary.tsx`, `-how-to-read.tsx`;
  - `test/unit/module-release-entrypoints.test.ts:274–292`: thêm tệp lib mới, không "use server".
- Test:
  - `bank-reconcile-match.test.ts`: hồi quy, fixture không có người nhận cho kết quả như cũ, chỉ khác phần tách `pre_cutover`;
  - `bank-payee-scope.test.ts`: quy tắc ngoài phạm vi thắng gán NCC;
  - `bank-unc-key.test.ts`: đảo thứ tự trong ngày không đổi tập khóa; khác người nhận thì khác khóa; giá trị cố định;
  - `bank-write-eligibility.test.ts`;
  - integration: xem trước quy tắc và báo cáo cho cùng trạng thái trên cùng tệp.

**P4 · Phát hành và nghiệm thu đợt 1 (0,5 ngày + thời gian của chủ).** Sửa `docs/user-guide/hop-tep-ai.md` §4f. Ghi chú phát hành: mọi tệp sổ ngân hàng đang mở phải bấm "Đọc lại tệp" một lần (phiên bản 2).
- Chủ nghiệm thu:
  1. Tệp mẫu mới được nhận là "Sổ chi tiết tài khoản (toàn bộ TK 112, có người nhận)", đủ 156 dòng chi TK 331 và cả 156 có người nhận.
  2. Bảng gán liệt kê 61 tên và 26 mã. Gán xong thì thẻ Việc cần làm báo 0 chưa gán.
  3. Mỗi UNC trong phạm vi hiện NCC và công trình, hoặc một lý do.
  4. Mục "Trước mốc" chứa các UNC chưa khớp có ngày ≤ 26/10.
  5. Có mục chiều ngược. Trang mở lần đầu ≤ 1,5 s (mốc cũ 0,73 s).
  6. Chủ trả lời các câu hỏi ở mục 6 và mục 8, đọc trên số thật.
- Quay lui: chạy lại image cũ, bảng gán còn đó nhưng không dùng. Code cũ coi bản đọc phiên bản 2 là cũ, và không đọc lại được tệp mẫu mới; chủ bỏ tệp rồi chờ phát hành lại. Ghi điều này vào ghi chú phát hành.

### Đợt 2 — ghi theo lô và hoàn tác

**P5 · Lô, liên kết, áp liên kết khi dựng báo cáo (1,5 ngày).**
- Tạo:
  - migration đợt 2;
  - `reconcile-links.ts` (thuần): khớp ba tầng (khóa → ngày + tiền + người nhận → chỉ ngày + tiền thì thành nghi trùng); trạng thái liên kết `ok` / `changed` / `deleted`; rút dòng đã liên kết khỏi bể khớp; lý do chiều ngược "có thể trùng dòng ghi từ sổ NH lô #n" và "lô #n có UNC mà tệp này không có".
- Sửa: `reconcile-erp-source.ts` (`loadCutoff` bỏ dòng có liên kết; nạp liên kết kèm dòng sổ hiện tại), `reconcile-match.ts`, `reconcile-types.ts` (`MatchPass` thêm `bank_batch`; cờ `linkChanged`, `otherSupplier`).
- Test `bank-reconcile-links.test.ts`:
  - ghi "chỉ TT" và "chỉ HĐ" cùng cặp cùng ngày thì cả hai UNC vẫn "Đã ghi";
  - dòng sổ bị sửa / xóa;
  - diễn giải đổi giữa hai tệp;
  - ngày cắt không dời sau khi ghi.

**P6 · Xem trước và ghi (3 ngày).**
- Tạo:
  - `bank-write-preview.ts`: dựng kế hoạch qua `loadReconcileContext`; cho mỗi dòng: lý do chặn, xác nhận cần, nguồn NCC / công trình, loại khóa kỳ qua `lockedKindOf` (chỉ đọc, không ném); dự đoán kỳ sẽ tạo bằng `monthsToCreate` (`auto-monthly-period.ts:45`); số phiếu chờ và tổng tiền; vân tay; token;
  - `bank-write-commit.ts`: transaction ghi theo mục 2, khóa advisory `hop-tep-ai:bank-payment-batches` để tuần tự hóa ghi / hoàn tác, ghi hiệu kỳ / phiếu vào `effects`, audit bù khi lỗi;
  - `bank-write-actions.ts` ("use server": `previewBankWrite`, `commitBankWrite`; guard phát hành `hop-tep-ai` → `requireAiOwner` → `isModuleReleased("cong-no-vt")` như `delivery-commit.ts:163`);
  - `bank-write-bar.tsx`, `bank-write-preview-dialog.tsx`;
  - `lib/cong-no-vt/revalidate-material-ledger.ts`: chuyển `REVALIDATE_PATHS` / `revalidateAll` từ `material-ledger-service.ts:19,44–48` ra tệp không "use server" để dùng chung.
- Mã lý do chặn:
  - theo tệp: tệp không có người nhận, tệp do người khác tải, bản đọc cũ, sổ công nợ vật tư chưa mở;
  - theo dòng: `pre_cutover`, `payee_unmapped`, `supplier_gone`, `project_needed` (hết chặn khi chọn công trình), `project_no_entity`, `reversed` (có bút toán đảo / hoàn cùng |tiền| sau ngày UNC, cùng người nhận hoặc cùng mã), `round_approved` (đợt đã duyệt, chưa đóng, cùng cặp, cùng số tiền), vượt trần 50 dòng.
- Cần xác nhận (không chặn), mỗi nhóm một ô tick:
  - kỳ đã ký: một ô cho mỗi kỳ;
  - nghi trùng: một ô cho mỗi dòng, câu nêu dòng ERP cụ thể. Nghi trùng là: dòng `thanh_toan` vật tư bất kỳ NCC / công trình hoặc sổ nhân công, ±10 ngày, cùng số tiền, chưa bị khớp; dòng đợt nháp / chờ duyệt; liên kết sống cùng ngày + tiền khác người nhận; liên kết chết cùng khóa;
  - nhóm "Sau ngày dữ liệu ERP";
  - nhóm "Có ở Chi tiền Dự án".
- Dòng sổ ghi ra: `transactionType = thanh_toan`, TT / HĐ theo lựa chọn, VAT 0, đi qua `transactionSchema` (như `delivery-commit.ts:165–179`); `content` "Chi NH ngày dd/mm/yyyy — <người nhận>"; `note` "Ghi từ sổ ngân hàng — lô #n".
- Thông báo lỗi theo nguồn đổi: "có thanh toán mới", "gán vừa đổi", "kỳ đối chiếu vừa ký", "UNC đã ghi ở lô #n".
- Test integration `test/integration/hop-tep-ai-bank-write.integration.test.ts`:
  - ghi đúng trường, Chủ thể suy từ công trình;
  - ghi lại cùng khóa bị từ chối; tệp thứ hai cùng UNC hiện "Đã ghi"; hai lệnh ghi cùng lúc thì một lệnh thắng;
  - UNC trước mốc bị từ chối kể cả khi client gửi cờ ghi đè;
  - kỳ đã ký: thiếu xác nhận thì từ chối, đủ thì ghi và kỳ được đông cứng lại;
  - tập xác nhận thiếu hoặc thừa bị từ chối;
  - lỗi giữa lô (giả lập bằng CHECK DB): không còn dòng sổ nào, có audit bù;
  - admin không phải chủ AI bị từ chối; `cong-no-vt` chưa mở bị từ chối; tệp do người khác tải bị từ chối.
- Sửa thêm: `test/risk-manifest-lib-server-actions.ts` (mục mới P0 cho `bank-write-actions.ts`), `module-release-entrypoints.test.ts`.

**P7 · Hoàn tác và danh sách lô (2 ngày).**
- Tạo:
  - `bank-batch-undo.ts`: xem trước và thực hiện hoàn tác;
  - `bank-batch-list.tsx`: server component, dùng ở `bank-reconcile-report.tsx` và `app/(app)/hop-tep-ai/page.tsx`, chỉ nhánh chủ, thu gọn khi không có lô sống;
  - `bank-batch-undo-button.tsx`.
- Xem trước hoàn tác:
  - dòng còn nguyên → sẽ xóa mềm;
  - dòng đã bị xóa tay → bỏ qua;
  - dòng đã sửa tay → **chặn**, kèm câu "xóa dòng #id ở tab Thanh toán của NCC rồi hoàn tác lại";
  - kỳ đã ký → cần xác nhận ghi đè và sẽ đông cứng lại;
  - kỳ do lô tạo: gỡ khi còn chưa ký, không phải marker chuyển đổi, là kỳ mới nhất của cặp, và các dòng sổ sống trong kỳ chỉ gồm dòng của lô và phiếu lô đưa vào (phiếu không sửa sau lô). Không thỏa thì giữ, kèm lý do.
- Thực hiện:
  - `LedgerService.softDelete` (hoặc instance override cục bộ cho dòng thuộc kỳ đã ký);
  - gỡ phiếu theo mẫu `locked-delivery-edit.ts:208–211`;
  - gỡ kỳ theo mẫu `reconciliation-service.ts:163–166`, đi từ kỳ mới nhất về;
  - đánh dấu liên kết `batch_undo` và lô `undoneAt`, ghi một dòng audit trong transaction.
- Test `test/integration/hop-tep-ai-bank-undo.integration.test.ts`:
  - số dư từng cặp sau hoàn tác bằng trước khi ghi;
  - kỳ tự tạo và phiếu được gỡ khi sạch, được giữ khi không sạch;
  - tệp nguồn đã bỏ vẫn hoàn tác được;
  - UNC mở lại ghi được.

**P8 · Đo, tài liệu, phát hành đợt 2 (1,5 ngày).**
- Đo thời gian giữ khóa của lô 50 dòng trên bản khôi phục từ sao lưu production, đặt trên Postgres tạm (không dùng 5433 / 5434 / 5435). Mục tiêu < 2 s; vượt thì hạ trần lô.
- Sửa `docs/user-guide/hop-tep-ai.md` §4f (ghi, xác nhận, hoàn tác).
- Chủ nghiệm thu:
  1. Lô thử 2 dòng: ghi → kiểm sổ công nợ → hoàn tác → sổ trở về như cũ.
  2. Ghi lô thật, mở lại báo cáo: đúng các dòng đó ở "Đã ghi sổ".
  3. Tải lại cùng tệp (hoặc tệp khác cùng UNC): các dòng không chọn được nữa, không có dòng sổ mới.
  4. Nếu có dòng ở kỳ đã ký sau mốc: chỉ ghi được khi tick ghi đè, và kỳ được đông cứng lại.
- Quay lui: hoàn tác các lô cần gỡ **trước**, rồi chạy image đợt 1. Bảng lô và liên kết còn đó nhưng không dùng. Dòng sổ còn lại là dòng `thanh_toan` bình thường.

## 5. Xử lý kiểu hỏng 0–15

| # | Cách xử lý | Ở đâu |
|---|---|---|
| 0 | `pre_cutover` không bao giờ ghi được. Ghi kiểm lại `lockedKindOf` = "cutover" thì từ chối, kiểm **trước** khi dùng instance override (vì override bỏ cả kiểm mốc). Có test client gửi cờ ghi đè cho dòng trước mốc | P3 `write-eligibility.ts`; P6 `bank-write-commit.ts` |
| 1 | Chặn khi đợt đã duyệt chưa đóng có dòng cùng cặp, cùng số tiền. Đợt nháp / chờ duyệt thì thành nghi trùng. Đợt đóng sau khi ghi: chiều ngược hiện dòng của đợt với lý do "có thể trùng lô #n" | P3 loader; P5 `reconcile-links.ts`; P6 |
| 2 | Không lọc theo NCC, chỉ ưu tiên và gắn cờ. Không nới cửa sổ: thêm công trình từ mã thay vì nới. Sổ nhân công và dòng khác NCC / khác công trình cùng số tiền trong ±10 ngày thành nghi trùng, phải xác nhận | P3 `reconcile-match.ts`; P6 nghi trùng |
| 3 | Ngày cắt bỏ dòng có liên kết. Ghi được "Sau ngày dữ liệu" chỉ khi tick xác nhận nhóm (mục 6). Bật chiều ngược cho mẫu mới qua `reverseEnabledFor` | P3, P5 `reconcile-erp-source.ts` |
| 4 | Lô không đọc lại bản đọc vì liên kết chép đủ thông tin UNC. `sourceItemId` SET NULL. Danh sách lô hiện ở trang Hộp tệp AI, và hiện cả khi bản đọc cũ | P5 migration; P7 `bank-batch-list.tsx` |
| 5 | Khóa không phụ thuộc thứ tự: thứ tự chỉ phân biệt các dòng giống hệt mọi trường, kể cả người nhận. Liên kết so ảnh chụp với dòng sổ hiện tại. Dòng đã liên kết rút khỏi bể trước `mergeLedger` | P3 `unc-key.ts`; P5 `reconcile-links.ts` |
| 6 | Dựng lại đối chiếu **ngoài** transaction. Trong khóa chỉ kiểm vân tay (vài truy vấn gộp) và kiểm từng dòng. Trần 50 dòng; chỉ khóa NCC của lô; đo thời gian ở P8 | P6, P8 |
| 7 | Chỉ ghi từ tệp chủ tự tải. Gán NCC chỉ do chủ, không gợi ý mờ, không tự áp. Liên kết sống cùng ngày + tiền mà khác người nhận thì thành nghi trùng | P2, P6 |
| 8 | Một hàm `loadReconcileContext` cho cả báo cáo lẫn xem trước quy tắc. Integration test so trạng thái giữa hai đường | P3 `reconcile-erp-source.ts`, `rule-service.ts:119–137` |
| 9 | Không sửa `period-lock.ts` hay `LedgerService`. Dùng `lockedKindOf` có sẵn. Instance override là hằng nội bộ trong `bank-write-commit.ts` (như `locked-delivery-edit.ts:167`), không xuất ra ngoài | P6 |
| 10 | Test đỏ được thật: admin thứ hai bị `requireAiOwner` chặn; `cong-no-vt` chưa mở bị chặn; tệp do người khác tải bị chặn. Xác nhận client gửi là tập khóa UNC / kỳ, phải bằng đúng tập máy chủ tính lại, và token bao cả tập này | P6 test integration |
| 11 | Không bọc `LedgerService` trong `bypassAudit`, nên ghi phụ (kỳ, phiếu, đông cứng lại) giữ audit tự động. Lô và liên kết dùng audit trong transaction. Kiểm hết rồi mới ghi; còn lỗi thì có audit bù | P6 |
| 12 | `effects` ghi lại kỳ tạo và phiếu đưa vào (lấy hiệu trong khóa). Hoàn tác gỡ những gì còn sạch, giữ và nêu lý do với phần không sạch. Xem trước ghi đã báo trước các tác động này | P6, P7 |
| 13 | `counterEntries` được lưu. UNC có bút toán đảo / hoàn khớp với nó thì bị chặn `reversed`, kèm ngày của bút toán đó | P1, P3 |
| 14 | Quy tắc ngoài phạm vi của chủ luôn thắng gán người nhận. Liên kết ghi `payeeMappingId` và `projectSource`. Sửa một gán đang có liên kết thì bảng gán báo "đã dùng ở n dòng của lô #a, #b", và báo cáo gắn cờ "ghi theo gán cũ" | P3, P5, P2 |
| 15 | Mã được giải mã TCVN3 trước khi tách. Gợi ý chỉ khi trùng chính xác. Sửa gán là cập nhật tại chỗ; không có xóa mềm rồi tạo lại | P1, P2 |

## 6. Câu hỏi "Sau ngày dữ liệu ERP"

**Đề xuất:** cho ghi cả UNC "Sau ngày dữ liệu ERP", với ba điều kiện:
- các dòng này nằm ở mục riêng và không được chọn sẵn;
- xem trước có một ô xác nhận nhóm: "Tôi chắc đội chưa nhập các khoản này";
- dòng ghi từ sổ ngân hàng không làm dời ngày cắt (mục 2).

Lý do:
- Sau mốc chỉ có 9 dòng nhập tay, nên ngày cắt nhiều khả năng dừng ở giữa tháng 11. Nếu chỉ cho ghi "Chưa ghi nhận", phần lớn trong 27 UNC sau mốc (những UNC mới nhất, cũng là những UNC chủ cần ghi) sẽ không ghi được.
- Rủi ro là đội nhập tay trùng sau đó. Đã có ba lớp đỡ: nghi trùng lúc ghi; khi dựng lại báo cáo, liên kết rút dòng của lô khỏi bể khớp, nên dòng nhập tay trùng lộ ra ở chiều ngược "sau mốc"; lý do chiều ngược chỉ đúng lô bị trùng.

**Điểm hỏi chủ (lúc nghiệm thu đợt 1, trước khi bắt đầu P6):** trang đợt 1 hiện số UNC "Sau ngày dữ liệu ERP" trong 27 UNC sau mốc. Câu hỏi: «Từ tháng này, thanh toán UNC trả NCC do ai ghi: chủ ghi từ báo cáo, hay đội vẫn nhập tay?»
- Chủ ghi: làm như đề xuất. Hướng dẫn ghi thêm câu "đội không nhập UNC nữa".
- Đội vẫn nhập: chỉ "Chưa ghi nhận" ghi được. Mục "Sau ngày dữ liệu" hiện lý do "chờ đội nhập".

Hai hướng chỉ khác nhau một mã lý do trong `write-eligibility.ts`, không thêm cờ cấu hình.

## 7. Chỗ một phương án thiên kỹ thuật sẽ làm khó người dùng

- **Một dòng lỗi làm hỏng cả lô.** Xem trước dạng "ném lỗi ở dòng đầu tiên sai" buộc chủ sửa từng lỗi rồi bấm lại. Ở đây xem trước luôn trả đủ mọi dòng, mỗi dòng một lý do, và dòng bị chặn tự ra khỏi lô.
- **Bắt xác nhận từng dòng cho mọi cảnh báo.** Tick hàng chục ô thì chủ sẽ tick mù. Ở đây xác nhận đi theo nhóm (một ô cho mỗi kỳ đã ký, một ô cho mỗi nhóm "Sau ngày dữ liệu" / "Chi tiền Dự án"); chỉ nghi trùng là một ô cho mỗi dòng, kèm dòng ERP cụ thể.
- **"Số liệu đã đổi" mà không nói cái gì đổi.** Ở đây vân tay chia theo nguồn, nên thông báo nói rõ "có thanh toán mới", "gán vừa đổi" hay "kỳ vừa ký".
- **Lọc chặt theo NCC cho "chính xác".** Mục "Chưa ghi nhận" sẽ phình bởi các khoản thật ra đã ghi dưới NCC khác: vừa làm chủ hoảng, vừa mời ghi trùng.
- **Gán người nhận tự động theo độ giống tên.** Sai lặng lẽ, phát hiện muộn. Ở đây chỉ dùng gợi ý trùng chính xác, cộng một nút "Nhận mọi gợi ý" (một lần bấm, có chủ ý).
- **Lô chỉ hiện trên trang tệp nguồn, hoặc hoàn tác chỉ xóa dòng thanh toán.** Bỏ tệp là mất nút hoàn tác. Còn hoàn tác nửa vời thì để lại kỳ tháng và phiếu đã vào sổ, mà chủ không được biết.

## 8. Rủi ro còn lại và câu hỏi chưa giải

**Rủi ro còn lại:**
- Thời gian giữ khóa trên VIETPC chưa đo. Trần 50 dòng là ước lượng, sẽ chốt ở P8.
- Khe hở nhỏ: giữa lúc kiểm vân tay và lúc commit, người khác vẫn ghi được thanh toán cùng khoản cho một NCC **không bị khóa** (NCC khác). Lúc ghi không chặn được, chỉ phát hiện sau ở chiều ngược.
- Đợt thanh toán lập rồi đóng **sau** khi đã ghi từ sổ ngân hàng sẽ tạo dòng trùng. Phần đợt thanh toán ngoài phạm vi sửa, nên trường hợp này chỉ phát hiện sau ở chiều ngược, không ngăn trước được.
- Audit bù chỉ chú thích các dòng audit mồ côi, không xóa chúng.
- Không kiểm được từ tệp rằng sổ là toàn bộ TK 112 (tệp không có số tài khoản). Chỉ dựa vào xác nhận của chủ.
- Quy tắc "chỉ ghi từ tệp chủ tự tải" thêm một bước nếu hiện nay kế toán là người tải.

**Câu hỏi chưa giải (cần chủ hoặc người duyệt chốt):**
1. Ai ghi thanh toán UNC từ nay: chủ hay đội (mục 6)?
2. UNC "Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC" có ghi vào sổ công nợ không? Phương án này cho ghi, cần tick nhóm. Chưa kiểm báo cáo nào cộng cả trang Chi tiền Dự án lẫn sổ công nợ (có thể đếm hai lần) [UNVERIFIED].
3. `status` của dòng ghi ra: theo mặc định nhập tay `pending` (`schemas.ts:42`), hay `paid` vì ngân hàng đã chi?
4. Cột "Mã CT" của mẫu mới có dữ liệu ở dòng 331 không, và có dùng được cho công trình không? Gói bằng chứng chưa nói [UNVERIFIED].
5. Ngày lớn nhất của 9 dòng `thanh_toan` nhập tay sau mốc (tức ngày cắt thật) chưa đo. Đợt 1 sẽ hiện ra.
6. Kế toán có sửa diễn giải giữa các lần xuất không? Nếu có thường xuyên, tầng khớp thứ hai (ngày + tiền + người nhận) sẽ gánh nhiều hơn dự kiến.
