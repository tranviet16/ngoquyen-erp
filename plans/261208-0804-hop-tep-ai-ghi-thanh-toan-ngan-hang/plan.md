---
title: "Hộp tệp AI: ghi thanh toán NCC thẳng từ báo cáo đối chiếu ngân hàng"
description: "Đọc mẫu sổ mới «Sổ chi tiết tài khoản» có tên người nhận và mã đối tượng; chủ gán người nhận → NCC và mã → công trình; bộ khớp ưu tiên dòng sổ của cùng NCC; chủ chọn các UNC chưa có trong sổ sau mốc chuyển đổi, xem trước rồi ghi thành dòng thanh toán trong sổ công nợ vật tư theo lô, hoàn tác được, không ghi trùng một UNC."
status: in-progress
priority: P1
effort: 10.25d
branch: feat/hop-tep-ai-ghi-thanh-toan-ngan-hang
tags: [feature, hop-tep-ai, cong-no-vt, database, frontend]
created: 2026-12-08
---

# Hộp tệp AI: ghi thanh toán NCC từ báo cáo đối chiếu ngân hàng

## Tổng quan

Báo cáo đối chiếu chi NCC (phát hành đợt 6, `883329c`) chỉ đọc: nó chỉ ra UNC trả NCC (TK 331) nào chưa có trong sổ công nợ vật tư, nhưng sổ ngân hàng cũ (`bank_all`) không ghi tên người nhận, nên người nhập vẫn phải tự tìm NCC. Kế toán nay xuất được mẫu "Sổ chi tiết tài khoản" có cột "Ông bà" (người nhận) và mã đối tượng sau TK 331 ("33105:<MÃ>"). Kế hoạch này dùng hai thông tin đó:

- **Đợt 1 (chỉ xem, không ghi sổ):** đọc mẫu mới; chủ gán người nhận → NCC (hoặc "không phải NCC") và mã đối tượng → công trình (hoặc "không mang công trình"); bộ khớp ưu tiên dòng sổ của cùng NCC; báo cáo và Excel hiện NCC, công trình, người nhận; chiều ngược "ERP có, sổ ngân hàng không" bật cho mẫu mới. Chủ thấy số "Chưa ghi nhận" thật trước khi có nút ghi.
- **Đợt 2 (ghi sổ):** chủ tick các UNC "Chưa ghi nhận" và "Sau ngày dữ liệu ERP" (cái sau có xác nhận nhóm) **sau mốc chuyển đổi 26/10/2026**, xem trước (máy chủ kiểm, chặn khoản có dấu hiệu đã ghi theo đường khác, nêu cảnh báo), ghi một lô thành các dòng `ledger_transactions` (material, `thanh_toan`), ngày sổ = ngày UNC, mặc định cùng số tiền ở cả TT và HĐ. Mỗi UNC có khóa độc lập tệp nên ghi lại hay tải tệp khác chứa cùng UNC không tạo dòng mới. Lô hoàn tác được từ danh sách lô chung (trên báo cáo và trang `/hop-tep-ai`), kể cả khi tệp nguồn đã bỏ. Dòng rơi vào kỳ đã ký (sau mốc) chỉ ghi được sau khi chủ tick ghi đè từng kỳ; kỳ được đông cứng lại. UNC trước mốc chỉ xem và xuất Excel. Đội vẫn được nhập tay song song; chặn ở xem trước và cờ "nghi trùng" ở chiều ngược giữ hai kênh không ghi trùng nhau.

Dữ kiện đã kiểm (tệp thật kiểm ngoài repo, script trong scratchpad của phiên):
- Tệp mới: sheet "Sheet1", TCVN3, tiêu đề dòng 2 "Sổ chi tiết tài khoản" (không ghi số tài khoản; chủ xác nhận là toàn bộ TK 112), dòng cột thứ 5, 13 cột. Dòng 6–8 ở **đầu** bảng là "Dư nợ đầu ngày", "Tổng ps", "Dư nợ cuối ngày"; đầu + PS nợ − PS có = cuối (đã kiểm, khớp). Không có cột số dư từng dòng. 1.150 dòng có ngày, 03/01–07/12/2026. 156 dòng TK đối ứng 331x, đều UNC, đều ở PS có.
- "Ông bà" có ở cả 156 dòng (61 tên, gồm cả điện lực, cấp nước, công ty luật); Mã KH / Mã vụ việc / Mã khoản mục trống ở mọi dòng 331; "Mã CT" chỉ một giá trị cho mọi dòng. Mã đối tượng: 26 mã, 77 cặp (mã, người nhận); khoảng nửa là mã cấp công trình, nửa là mã cấp NCC, có mã "khách hàng khác".
- So với tệp #9 (`bank_all`, đã bỏ ngày 08/12): cả 154 dòng 331 của #9 có ở tệp mới với cùng ngày, số tiền và diễn giải (sau chuẩn hóa); tệp mới thêm 2 dòng ngày 05/12. Số CT chỉ là "UNC" (không có số) ở cả hai tệp, nên không dùng làm khóa. 14 cặp (ngày, số tiền) lặp trong một tệp.
- Production (08/12, chỉ đọc, số đếm): 129/156 UNC có ngày ≤ 26/10 (mốc chuyển đổi), 27 sau mốc; `thanh_toan` vật tư còn sống: 180 dòng từ lần chuyển đổi, 16 nhập tay trước mốc, 9 sau mốc; 95 kỳ đối chiếu đã ký, đều là mốc chuyển đổi; chưa có đợt thanh toán nào.
- Ở 16 dòng đã khớp của tệp #9: 12 khớp theo TT, 4 theo HĐ. Bản dev có 194 dòng `thanh_toan`: 70 chỉ TT, 68 chỉ HĐ, 32 TT = HĐ, 24 cả hai khác nhau.

Bằng chứng thiết kế: tư vấn kongming trong phiên 08/12 (cách A — một server action ghi theo lô qua `LedgerService`), phản biện bốn góc nhìn ([biên bản phân xử](./reports/red-team-adjudication-261208-bank-payment-write-plan.md)), tranh luận ba phương án độc lập do kongming phân xử ([tổng hợp](./reports/kongming-debate-synthesis-261209.md), [gói bằng chứng](./reports/debate-evidence-packet.md)), các quyết định của chủ ở Validation Log.

## Quyết định kiến trúc

| Vấn đề | Chốt | Nguồn |
|---|---|---|
| Phát hành | Hai đợt, mỗi đợt một PR và một lần phát hành: đợt 1 chỉ xem (phase 1–4), đợt 2 ghi sổ (phase 5–7) | Chủ chọn |
| Nhận mẫu mới | Mở rộng bộ nhận diện `account_detail` có sẵn: tiêu đề "Sổ chi tiết tài khoản", cột theo bí danh (TK đối ứng, PS nợ, PS có, Ông bà); không thêm loại sổ mới. Ô TK đối ứng giải mã trước khi tách mã | Kiểm code `bank-ledger-layout.ts:24,102`; RT#15 |
| Kiểm tệp mẫu mới | Đầu + PS nợ − PS có = cuối, tổng đọc được = dòng "Tổng ps"; không có số dư từng dòng nên bỏ kiểm liền mạch | Kiểm trên tệp thật |
| Bản đọc | Thêm `payee`, `objectCode`, `counterEntries` (hoàn tiền / đảo), `wholeBook`; nâng `BANK_LEDGER_PARSER_VERSION` lên 2; bản đọc cũ đi qua "Đọc lại tệp" có sẵn | `reconcile-data.ts:23`; RT#13 |
| Chiều ngược | Bật theo `wholeBook` (sổ phủ mọi tài khoản ngân hàng: `bank_all` và "Sổ chi tiết tài khoản" không số tài khoản) | Chủ xác nhận 09/12; RT#3 |
| Người nhận → NCC | Bảng gán do chủ lưu: tên chuẩn hóa → NCC hoặc "không phải NCC". Không tự áp theo tên: trùng tên NCC chính xác chỉ chọn sẵn trong ô gán. Không gợi ý mờ. Sửa gán là `update` tại chỗ. Người nhận chưa có NCC: tạo ở danh mục NCC trước | Chủ chọn; RT#7, RT#15 |
| Mã đối tượng → công trình | Bảng gán do chủ lưu: mã → công trình hoặc "không mang công trình" | Dữ kiện: nửa mã là cấp NCC |
| Công trình của một UNC | Chủ chọn ở dòng → mã → quy tắc diễn giải; mã và quy tắc mâu thuẫn thì bắt chọn | kongming |
| Phạm vi | Quy tắc `out_of_scope` của chủ → "không phải NCC" → người nhận đã gán NCC → như cũ | RT#14 |
| Bộ khớp | UNC có NCC: mỗi lượt thử dòng sổ cùng NCC trước, không có thì khớp như cũ và gắn cờ "khớp dòng của NCC khác"; giữ mọi giới hạn cửa sổ hiện có; `parties` rỗng cho kết quả y hệt (test đối chứng). Một hàm nạp ngữ cảnh dùng chung cho báo cáo, xem trước quy tắc, kế hoạch ghi | RT#2, RT#8 |
| Dòng ghi được | "Chưa ghi nhận" và "Sau ngày dữ liệu ERP" (cái sau cần một ô xác nhận nhóm), ngày **sau mốc chuyển đổi**, NCC từ gán đã lưu, đúng một công trình; tối đa 25 dòng một lô | Chủ chọn 09/12 (hai lần); RT#3, RT#6; tranh luận |
| Hai kênh ghi | Đội vẫn nhập tay song song với ghi từ báo cáo. Chống trùng: chặn ở xem trước (khoản đã có trong sổ) và cờ "nghi trùng với lô #N" ở chiều ngược (khoản nhập tay sau khi đã ghi từ báo cáo) | Chủ chọn 09/12 |
| Ngày cắt | `loadCutoff` bỏ dòng sổ có liên kết ngân hàng, nên ghi từ báo cáo không dời "ngày dữ liệu ERP" và không làm UNC khác đổi trạng thái | Tranh luận (cả ba phương án) |
| Chặn khoản đã ghi theo đường khác | Chặn cứng (không tick cho qua): dòng đợt thanh toán chưa đóng hoặc dòng từ đợt đã đóng ±35 ngày cùng NCC × công trình; cùng NCC cùng số tiền ±10 ngày; NCC khác cùng công trình cùng số tiền ±3 ngày; bút toán ngược cùng số tiền ±35 ngày. Chỉ tính dòng sổ chưa được UNC nào trong tệp dùng | RT#1, RT#2, RT#13; tranh luận |
| Cảnh báo cần tick | Cặp chưa có phát sinh; ghi tạo kỳ tháng mới / đưa phiếu chờ vào sổ; tệp do người khác chủ tải lên; sổ nhân công có `thanh_toan` cùng số tiền ±10 ngày; nhóm "Sau ngày dữ liệu ERP". Danh sách tick phải bằng đúng danh sách máy chủ tính lại | RT#7, RT#10, RT#12; tranh luận |
| Ghi sổ | Kế hoạch và mã xem trước dựng **ngoài** transaction; trong một `$transaction` ngắn: `lockSuppliers` → kiểm lại theo dòng → `LedgerService.create(data, tx)` từng dòng → liên kết → đông cứng lại một lần mỗi cặp. Không thêm khóa toàn cục (`docs/code-standards.md:304`): cùng UNC thì cùng NCC, unique một phần là chốt cuối. Đo thời gian giữ khóa trên dev copy. Không lặp `createMaterialTransaction` | kongming; RT#6; tranh luận |
| Audit | `withUserContext(ownerId)`; mọi ghi dùng `create` / `update` một dòng nên audit tự động ghi đủ, không bọc `bypassAudit`. Audit tự động không quay lui theo transaction (giới hạn chung, `lib/prisma.ts:25–30`): lô lỗi được đánh dấu bằng một dòng audit bù `write_rolled_back` sau rollback | RT#11; tranh luận; chủ chọn 09/12 |
| Trạng thái dòng sổ | Không đặt `status`; mặc định `pending` như nhập tay | Tranh luận (`lib/cong-no-vt/schemas.ts:42`) |
| Không dùng | `ImportRun` (`importRunId` mang nghĩa chuyển đổi, `period-lock.ts:169`) và đợt thanh toán (ngày sổ = ngày đóng đợt, chỉ TT, dòng tự sinh không sửa tay được) | kongming |
| TT / HĐ | Mặc định một dòng mang cùng số tiền ở cả TT và HĐ; sửa được từng dòng (TT / HĐ / cả hai) trước khi ghi | Chủ chọn |
| Trước mốc chuyển đổi | Không ghi từ báo cáo: số dư các cặp tại mốc lấy từ tổng lũy kế của đội và đã ký, nên ghi có thể trừ nợ hai lần. Chỉ xem, xuất Excel, đối chiếu tay | Chủ chọn 09/12 (thay "Cho admin ghi đè" cho phần trước mốc); RT#0 |
| Trước mốc trên báo cáo | Mục riêng "Trước mốc chuyển đổi — chỉ xem", thu gọn sẵn, tách ở tầng view (bộ khớp không đổi); chiều ngược chia trước / sau mốc | Tranh luận |
| Kỳ đã ký sau mốc | Xem trước liệt kê, cho mỗi cặp, mọi kỳ đã ký có ngày cuối ≥ ngày ghi sớm nhất (đúng tập `refreezeSignedPeriodsFrom` sẽ đông cứng); chủ tick ghi đè từng kỳ, danh sách phải bằng danh sách máy chủ tính lại; ghi bằng instance `LedgerService` ghi đè tạo cục bộ, rồi `refreezeSignedPeriodsFrom`. Dưới khóa mỗi dòng ghi đè phải ra `signed`; mốc null → từ chối. Không sửa `period-lock.ts` hay `material-ledger-service.ts` | Chủ chọn; RT#9, RT#10; tranh luận |
| Quyền | `requireReleasedModuleRequest("hop-tep-ai")` → `requireAiOwner` (chủ AI luôn là admin đang hoạt động) → `cong-no-vt` đã phát hành | RT#10 |
| Chống ghi trùng | Khóa UNC độc lập tệp = ngày + số tiền + băm(diễn giải, người nhận, mã chuẩn hóa) + thứ tự trong các dòng giống hệt; `keyVersion`; mô-đun khóa tự chuẩn hóa, có test giá trị cố định; unique một phần trên liên kết còn sống (bảng liên kết riêng, không thêm cột vào `ledger_transactions`). Liên kết chỉ tính "Đã ghi sổ" khi dòng sổ còn khớp ảnh chụp; id đã liên kết không gộp trong `mergeLedger`. Lớp hai: chỉ ghi dòng chưa khớp, chặn như trên | Dữ kiện: Số CT chỉ là "UNC"; RT#5; tranh luận |
| Lô | Lưu người ghi, tệp nguồn, người tải, băm tệp, `sideEffects` (kỳ tháng đã tạo, số phiếu chờ đã vào sổ); danh sách lô chung trên mọi báo cáo sổ ngân hàng **và trang `/hop-tep-ai`** | RT#4, RT#7; tranh luận |
| Hoàn tác | Theo `batchId`, chỉ đọc liên kết và dòng sổ; khóa dòng lô `FOR UPDATE` rồi khóa NCC; xóa mềm qua `LedgerService.softDelete` (kỳ đã ký đi đường ghi đè); kỳ tháng / phiếu chờ đã tạo khi ghi được giữ lại và nói rõ | kongming; RT#4, RT#12; tranh luận |
| Sửa bảng gán | Chỉ ảnh hưởng lần dựng báo cáo / xem trước sau; không sửa dòng đã ghi; liên kết giữ `payeeMappingId` để tìm lô bị ảnh hưởng | kongming; RT#14 |

## Phases

| # | Phase | Công | Status |
|---|-------|------|--------|
| 1 | [Đọc «Sổ chi tiết tài khoản» có người nhận](./phase-01-doc-so-chi-tiet-tai-khoan.md) | 1d | Completed |
| 2 | [Bảng gán người nhận và mã đối tượng](./phase-02-gan-nguoi-nhan-va-ma-doi-tuong.md) | 1,5d | Completed |
| 3 | [Khớp ưu tiên NCC, công trình từng dòng, báo cáo và Excel](./phase-03-khop-theo-ncc-va-bao-cao.md) | 2d | Completed |
| 4 | [Phát hành đợt 1 (chỉ xem)](./phase-04-phat-hanh-dot-1.md) | 0,5d | In progress (lên production 15/12, chờ nghiệm thu) |
| 5 | [Khóa UNC, bảng lô và liên kết, bước liên kết của bộ khớp](./phase-05-khoa-unc-va-bang-lo.md) | 1,75d | Completed |
| 6 | [Xem trước, ghi lô, hoàn tác](./phase-06-xem-truoc-ghi-va-hoan-tac.md) | 3d | Completed |
| 7 | [Phát hành đợt 2 (ghi sổ)](./phase-07-phat-hanh-dot-2.md) | 0,5d | In progress (lên production 15/12, chờ nghiệm thu) |

Phụ thuộc: 1 → 2 → 3 → 4 → 5 → 6 → 7, tuần tự. PR đợt 1 gồm phase 1–3 trên nhánh `feat/hop-tep-ai-ghi-thanh-toan-ngan-hang` (phase 4 là phát hành và nghiệm thu). Đợt 2 cắt nhánh mới từ `main` sau khi PR đợt 1 đã merge; PR đợt 2 gồm phase 5–6. Các tệp nhiều phase cùng sửa: `reconcile-context.ts` (phase 3 tạo, phase 5 thêm liên kết, phase 6 dùng), `reconcile-types.ts` và `reconcile-match.ts` (phase 3 ưu tiên NCC, phase 5 bước liên kết), `reconcile-erp-source.ts` (phase 1 `reverseEnabled`, phase 3 `parties`, phase 5 ngày cắt), `reconcile-view.ts` và `reconcile-export-sheets.ts` (phase 3 mục trước mốc, phase 5 nhãn lô và cờ nghi trùng), `bank-reconcile-report.tsx` và `bank-reconcile-tables.tsx` (phase 1–3 câu chiều ngược, cột, khu gán; phase 6 cột tick, xem trước, danh sách lô), `test/unit/module-release-entrypoints.test.ts` (phase 2, 5, 6), `docs/user-guide/hop-tep-ai.md` (phase 3 và 6).

## Ngoài phạm vi

- Ghi UNC trước mốc chuyển đổi (chỉ xem, xuất Excel, đối chiếu tay).
- Tách một UNC cho nhiều công trình (nhập tay ở sổ công nợ).
- Tạo NCC mới trên báo cáo (tạo ở danh mục NCC trước); gợi ý NCC theo tên gần giống hay MST; đổi NCC từng dòng khi ghi.
- Ghi từ sổ không có tên người nhận (`bank_all`, như tệp #9).
- Hoàn tác từng dòng trong lô (xóa tay dòng sổ ở sổ công nợ; liên kết được nhả ở lần ghi sau).
- Ghi dòng Chi tiền Dự án hay sổ nhân công; ghi khoản thu hoàn tiền (PS nợ TK 331).
- Gắn cảnh báo vào lưới nhập tay của sổ công nợ (chiều ngược gắn cờ "nghi trùng" cho khoản nhập tay trùng).
- Quyền ghi cho người khác ngoài chủ AI.
- Sửa extension audit dùng chung (`lib/prisma.ts`) để audit quay lui theo transaction; gỡ kỳ tháng / phiếu chờ khi hoàn tác lô.

## Tiêu chí thành công

- [ ] Tệp mẫu mới nhận diện được, đủ 156 dòng chi TK 331 kèm người nhận, tổng PS khớp dòng "Tổng ps", không ký tự TCVN3 sót kể cả trong mã đối tượng (kiểm ngoài repo).
- [ ] Tệp không có người nhận (`bank_all`) cho cùng kết quả khớp như trước đợt 1 (test đối chứng); chiều ngược hiện với mẫu mới.
- [ ] Sau khi chủ gán, mỗi UNC chi TK 331 hiện NCC (hoặc "không phải NCC") và công trình (hoặc lý do chưa có); không UNC nào chuyển từ "Đã ghi sổ" sang "Chưa ghi nhận" vì có gán; trang mở dưới 2 giây.
- [ ] UNC chưa khớp trước mốc chuyển đổi nằm ở mục riêng "Trước mốc chuyển đổi", thu gọn sẵn; trạng thái bộ khớp không đổi.
- [ ] Ghi một lô xong, mở lại báo cáo thì đúng các dòng đó ở "Đã ghi sổ (lô #N)"; mỗi dòng sổ đúng NCC, công trình, Chủ thể suy từ công trình, ngày UNC, TT/HĐ như đã chọn, `status = pending`; mỗi dòng có đúng một audit `create`.
- [ ] Ghi một lô không làm UNC nào khác đổi trạng thái: "ngày dữ liệu ERP" trước và sau khi ghi như nhau.
- [ ] UNC trước mốc chuyển đổi không ghi được; UNC có dấu hiệu đã ghi theo đường khác (đợt thanh toán, cùng NCC cùng số tiền, NCC khác cùng công trình, bút toán ngược) bị chặn kèm lý do.
- [ ] Ghi lại cùng lựa chọn, hay mở tệp khác chứa cùng UNC, không tạo dòng sổ mới; lô lỗi giữa chừng không để lại dòng sổ, liên kết hay lô, và có đúng một dòng audit bù `write_rolled_back` nêu lần ghi lỗi.
- [ ] Khoản đội nhập tay sau khi đã ghi từ báo cáo (cùng NCC, cùng số tiền, lệch ≤ 10 ngày) hiện cờ "nghi trùng với lô #N" ở chiều ngược.
- [ ] Hoàn tác lô (kể cả sau khi bỏ tệp nguồn, từ trang `/hop-tep-ai`) xóa mềm đúng các dòng sổ của lô và các UNC trở lại "Chưa ghi nhận".
- [ ] Dòng ở kỳ đã ký sau mốc chỉ ghi được sau xác nhận ghi đè đúng kỳ; kỳ của cặp bị đụng được đông cứng lại; không phải chủ thì mọi action bị từ chối.

## Ràng buộc

Repo công khai: fixture, test, tài liệu, PR và biên bản phát hành không có tên NCC, tên người nhận, mã đối tượng nhận dạng NCC hay số tiền thật (dùng `NCC #id`, số đếm, ví dụ giả). Tệp thật chỉ kiểm ngoài repo. Integration test chạy trên Postgres tạm của phiên (ví dụ cổng 5436), không dùng 5433 (production), 5434 (dev) hay 5435. Sao lưu DB production trước mỗi migration. Migration chỉ thêm. Đọc `node_modules/next/dist/docs/` trước khi viết code Next.js; `next build` chạy ngoài OneDrive. Không đưa mã kế hoạch, số phase hay mã phát hiện vào comment code, tên test, commit.

## Red Team Review

Phản biện 08/12/2026: bốn góc nhìn (Bảo mật, Hỏng hóc, Giả định, Phạm vi), 35 phát hiện thô gộp còn 15, cộng 1 phát hiện của người lập kế hoạch khi kiểm production. Chủ chọn áp dụng tất cả (09/12). Chi tiết và lý do: [biên bản phân xử](./reports/red-team-adjudication-261208-bank-payment-write-plan.md).

| # | Phát hiện | Mức | Xử lý | Phase |
|---|---|---|---|---|
| 0 | 129/156 UNC trước mốc chuyển đổi; số dư tại mốc từ tổng lũy kế đã ký → ghi có thể trừ nợ hai lần, đổi số đã ký | Critical | Chủ chọn chỉ ghi UNC sau mốc | 6, plan |
| 1 | Đợt thanh toán đóng sau đó ghi thêm `thanh_toan`; cảnh báo cũ hẹp và chỉ là ô tick | High | Chặn cứng theo `MATERIAL_LEDGER_CATEGORIES` và ±35 ngày | 6 |
| 2 | Lọc chặt theo NCC biến khoản đã có dưới NCC khác thành "Chưa ghi nhận"; nới cửa sổ là thêm phạm vi | High | Ưu tiên cùng NCC, rơi về khớp cũ có cờ; giữ cửa sổ; chặn NCC khác cùng công trình | 3, 6 |
| 3 | Tự mở rộng sang "Sau ngày dữ liệu ERP"; chiều ngược tắt với mẫu mới | High | Chiều ngược theo `wholeBook` (chủ xác nhận). Sau tranh luận: ngày cắt bỏ dòng có liên kết; "Sau ngày" sau mốc ghi được với xác nhận nhóm (chủ chọn 09/12) | 1, 5, 6, plan |
| 4 | Hoàn tác mất khi bỏ tệp nguồn | High | Danh sách lô chung, hoàn tác theo `batchId` | 5, 6, 7 |
| 5 | Khóa dựa thứ tự; liên kết tin mù quáng; `mergeLedger` gộp dòng đã liên kết | High | Khóa thêm người nhận / mã, `keyVersion`; liên kết kiểm ảnh chụp; loại id khỏi gộp | 5 |
| 6 | Transaction giữ khóa NCC quá lâu, dựng lại cả đối chiếu | High | Kế hoạch ngoài transaction, kiểm lại theo dòng, trần 25, đo kèm một lệnh ghi tay đồng thời; không khóa toàn cục | 6 |
| 7 | Tệp do nhân viên tải thành nguồn ghi; tự áp NCC theo tên | High | Lô lưu người tải + băm; tick thêm; bỏ tự áp | 2, 5, 6 |
| 8 | `rule-service.ts` cũng dựng đầu vào bộ khớp | Medium | Một hàm nạp ngữ cảnh; trường bắt buộc | 3, 5 |
| 9 | Viết lại guard khóa kỳ P0 thừa | Medium | Dùng `lockedKindOf`; không sửa `period-lock.ts` / `material-ledger-service.ts` | 5, 6 |
| 10 | Kiểm quyền và test luôn qua; cờ từ client không gắn danh sách máy chủ | Medium | Bỏ kiểm thừa, test đỏ được; danh sách tick / ghi đè so với danh sách tính lại | 6 |
| 11 | Audit không quay lui theo transaction | Medium | Sau tranh luận: `bypassAudit` không chặn audit của `create` / `update` nên cách cũ sai tiền đề. Giữ audit tự động; lô lỗi có một dòng audit bù `write_rolled_back` (chủ chọn 09/12); test lỗi giữa lô | 6 |
| 12 | Hoàn tác không gỡ kỳ tháng / phiếu chờ | Medium | Cảnh báo khi ghi (dự đoán bằng `monthsToCreate`), lưu `sideEffects` trên lô, nói rõ khi hoàn tác, hướng dẫn | 5, 6 |
| 13 | UNC đã bị đảo / trả lại vẫn ghi được | Medium | Bản đọc giữ bút toán ngược; chặn ±35 ngày | 1, 6 |
| 14 | Gán thắng quy tắc ngoài phạm vi; liên kết không ghi nguồn NCC | Medium | Quy tắc thắng (cờ); liên kết giữ `payeeMappingId` | 3, 5 |
| 15 | Mã đối tượng chưa giải mã TCVN3; khu gán quá tay | Medium | Giải mã trước khi tách; ô chọn tìm kiếm, sửa tại chỗ | 1, 2 |

Bác: gắn cảnh báo vào lưới nhập tay của sổ công nợ; thêm số tài khoản vào khóa UNC.

### Tranh luận phương án (09/12/2026)

Ba phương án độc lập (tối giản; toàn vẹn sổ; quy trình người dùng) viết từ cùng [gói bằng chứng](./reports/debate-evidence-packet.md), kongming phân xử với kế hoạch đang có ([tổng hợp](./reports/kongming-debate-synthesis-261209.md)). Kết luận: giữ kiến trúc (bảng liên kết riêng, hai bảng gán, trần 25, kế hoạch ngoài transaction, `LedgerService.create`).

- **Sửa hai chỗ sai đã kiểm trong code:**
  - bỏ khóa toàn cục ở phase 6 (trái `docs/code-standards.md:304`);
  - viết lại audit: tiền đề "bọc `bypassAudit` thì lô lỗi không để lại audit" sai theo `lib/prisma.ts:16–35, 175–210`.
- **Nhận thêm từ các phương án:**
  - ngày cắt bỏ dòng có liên kết;
  - mục "Trước mốc chuyển đổi" trên báo cáo;
  - danh sách lô ở trang `/hop-tep-ai`;
  - chặn trùng chỉ tính dòng chưa dùng;
  - danh sách ghi đè khớp đúng tập đông cứng lại;
  - mốc null → từ chối;
  - `entityId` trước khi parse, không đặt `status`;
  - revalidate trang NCC;
  - cảnh báo sổ nhân công;
  - `sideEffects` của lô;
  - hai nhãn lô;
  - khóa UNC tự chuẩn hóa, có test giá trị cố định;
  - chạy thử chỉ đọc trên tệp thật trước PR.
- **Bác:**
  - thêm cột vào `ledger_transactions`;
  - sửa `lib/prisma.ts`;
  - chặn ghi theo vòng đối chiếu;
  - gỡ kỳ tháng khi hoàn tác;
  - bảng gán theo cặp (người nhận, mã);
  - chỉ nhận tệp do chủ tải;
  - bậc khớp liên kết thứ hai.

## Validation Log

### Session — 2026-12-08 (brainstorm)
| Câu hỏi | Trả lời của chủ | Lan truyền |
|---|---|---|
| Ghi số tiền UNC vào TT, HĐ hay cả hai? | Cả TT và HĐ (sửa được từng dòng) | Phase 6 |
| Dòng rơi vào kỳ đã ký / trước mốc chuyển đổi? | Cho admin ghi đè, có xác nhận (phần trước mốc thay bằng quyết định 09/12) | Phase 6 |
| Người nhận chưa có trong danh mục NCC? | Đánh dấu "không phải NCC" hoặc tạo NCC ở danh mục trước | Phase 2 |
| Phát hành một hay hai đợt? | Hai đợt | Phases, phase 4, 7 |
| Dữ liệu tệp #9 (trùng, không có tên NCC)? | Chủ tự bỏ tệp #9 (08/12 15:24, đã kiểm: `extraction` đã xóa, một dòng audit) | Không còn tệp `bank_all` đang mở trên production |

### Session — 2026-12-09 (sau phản biện)
| Câu hỏi | Trả lời của chủ | Lan truyền |
|---|---|---|
| Áp dụng 15 phát hiện phản biện thế nào? | Áp dụng tất cả | Phase 1, 2, 3, 5, 6, 7, plan |
| 129/156 UNC trước mốc 26/10 — cho ghi không? | Chỉ ghi UNC sau 26/10; trước mốc chỉ xem + Excel | Phase 6, 7, plan |
| "Sổ chi tiết tài khoản" có phải toàn bộ TK 112? | Đúng — bật chiều ngược | Phase 1, 4 |

### Session — 2026-12-09 (sau tranh luận)
| Câu hỏi | Trả lời của chủ | Lan truyền |
|---|---|---|
| Từ nay ai ghi các khoản trả NCC qua UNC — đội nhập tay hay ghi từ báo cáo? | Cả hai: ghi từ báo cáo được (kể cả "Sau ngày dữ liệu ERP" sau mốc, có xác nhận nhóm), đội vẫn nhập tay | Phase 5 (ngày cắt, cờ nghi trùng), 6 (dòng ghi được, cảnh báo 5), 7, plan |
| Lô lỗi giữa chừng để lại audit tự động của bản ghi đã quay lui — xử lý thế nào? | Thêm một dòng audit bù ghi lỗi; không sửa `lib/prisma.ts` | Phase 6, plan |

<!-- slug: hop-tep-ai-ghi-thanh-toan-ngan-hang -->
