# Phân xử phản biện — kế hoạch ghi thanh toán NCC từ sổ ngân hàng (08/12/2026)

Bốn người phản biện chạy song song, mỗi người một góc nhìn, chỉ đọc repo: Bảo mật (8 phát hiện), Hỏng hóc (8), Giả định (10), Phạm vi (9) — 35 phát hiện thô, gộp trùng còn 15, cộng 1 phát hiện của người lập kế hoạch khi kiểm dữ liệu production. Mọi trích dẫn file:line của kế hoạch được cả bốn xác nhận đúng; lỗi nằm ở những gì kế hoạch giả định về code xung quanh.

## Kiểm thêm trên production (chỉ đọc, chỉ số đếm, 08/12 ~16:00)

- Tệp mới: 156 UNC chi TK 331, **129 dòng có ngày ≤ 26/10/2026** (mốc chuyển đổi sổ vật tư), 27 dòng sau.
- `ledger_transactions` material `thanh_toan` còn sống: 180 dòng từ lần chuyển đổi (`importRunId`, 26/12/2025–19/10/2026), 16 dòng nhập tay trước mốc, 9 dòng sau mốc; không dòng nào từ đợt thanh toán.
- 95 kỳ đối chiếu đã ký, đều là mốc chuyển đổi, đều kết thúc 26/10/2026.
- Không có đợt thanh toán nào (`payment_rounds` rỗng).

## Phát hiện và phân xử

| # | Phát hiện | Mức | Người nêu | Phân xử | Áp vào |
|---|---|---|---|---|---|
| 0 | 129/156 UNC trước mốc chuyển đổi: số dư các cặp tại 26/10 lấy từ tổng lũy kế của đội (CSV) và đã ký; khoản trả có trong tổng lũy kế mà không có dòng chi tiết sẽ hiện "Chưa ghi nhận" — ghi nó là trừ nợ hai lần, và mọi dòng như vậy phải đi đường ghi đè làm đổi số đã ký | Critical | Người lập kế hoạch | **Hỏi chủ** (đảo một quyết định đã chốt: "Cho admin ghi đè") | Phase 6, plan.md |
| 1 | Đợt thanh toán: đóng đợt ghi thêm một dòng `thanh_toan` (ngày đóng, chỉ TT); cảnh báo chỉ xét `vat_tu`, đòi bằng đúng số tiền, chỉ là ô tick; đợt đã duyệt không bỏ dòng được | High (hạ từ Critical: production chưa có đợt nào) | Hỏng hóc, Bảo mật, Giả định | Accept: chặn (không phải tick) khi cùng NCC × công trình có dòng đợt chưa đóng thuộc `MATERIAL_LEDGER_CATEGORIES`, hoặc dòng sinh từ đợt đã đóng trong ±35 ngày; sửa hướng dẫn | Phase 6 |
| 2 | Lọc chặt theo NCC biến khoản ERP đã có (ghi dưới NCC khác / sổ nhân công) thành "Chưa ghi nhận", còn xóa luôn gợi ý cùng số tiền ở NCC khác mà kế hoạch dựa vào; nới cửa sổ khi chưa rõ công trình là thêm phạm vi | High | Phạm vi, Hỏng hóc, Giả định | Accept (sửa cách): ưu tiên dòng cùng NCC, không có thì khớp như cũ và gắn cờ "khớp dòng của NCC khác"; giữ giới hạn số lẻ / ±3 ngày; giữ gợi ý khác NCC; xem trước chặn khi cùng công trình, cùng số tiền, ±3 ngày ở NCC khác; bỏ đổi NCC từng dòng | Phase 3, 6 |
| 3 | Ghi cả "Sau ngày dữ liệu ERP" là phạm vi Claude tự thêm, làm dời ngày cắt và mở thêm dòng; mẫu mới là `account_detail` nên chiều ngược (ERP có, ngân hàng không) bị tắt — trùng do nhập tay sau đó không bao giờ hiện | High | Phạm vi, Bảo mật, Giả định | Accept: chỉ ghi dòng "Chưa ghi nhận" (ngày ≤ ngày cắt, nên ngày cắt không dời); chiều ngược: **hỏi chủ** tệp có phủ toàn bộ TK 112 không | plan.md, Phase 1, 6 |
| 4 | Lô gắn với tệp nguồn; bỏ tệp (xóa bản đọc) hay bản đọc cũ làm mất danh sách lô và nút hoàn tác — đường rollback của phase 7 | High | Phạm vi, Hỏng hóc, Giả định | Accept: danh sách "Các lô ghi từ sổ ngân hàng" chung, hiện trên mọi báo cáo sổ ngân hàng; hoàn tác theo `batchId`, chỉ đọc liên kết và dòng sổ; bỏ tệp còn lô sống thì cảnh báo | Phase 5, 6, 7 |
| 5 | Khóa UNC dựa thứ tự trong các dòng giống hệt, không có người nhận / mã; bước `bank_link` tin liên kết mù quáng: dòng sổ bị sửa (số tiền, NCC, loại) vẫn "Đã ghi sổ"; `mergeLedger` gộp dòng ghi "Chỉ TT" với dòng "Chỉ HĐ" cùng ngày làm UNC khác mở lại | High | Bảo mật, Hỏng hóc, Giả định | Accept: khóa thêm người nhận chuẩn hóa và mã; cột `keyVersion`; `bank_link` chỉ tính khi dòng sổ còn khớp ảnh chụp (NCC, công trình, `thanh_toan`, số tiền phía đã ghi), ngược lại rơi về khớp thường + cờ "đã sửa sau khi ghi"; loại id đã liên kết khỏi `mergeLedger`; kiểm từng dòng trên tệp thật. Bác phần "thêm số tài khoản vào khóa": tiêu đề không có số tài khoản, chưa có bằng chứng xuất theo tài khoản con | Phase 5 |
| 6 | Transaction ghi dựng lại cả đối chiếu hai lần khi giữ khóa NCC; người ghi khác dùng transaction mặc định 5 giây sẽ hết giờ; loader dùng `prisma` toàn cục nên "nạp bằng client" không đúng | High | Phạm vi, Hỏng hóc, Giả định, Bảo mật | Accept: dựng kế hoạch và mã ngoài transaction; trong transaction chỉ kiểm lại theo dòng (không có liên kết sống, không có dòng `thanh_toan` mới cùng NCC ±10 ngày cùng số tiền so với ảnh chụp, trạng thái khóa kỳ và đợt thanh toán không đổi); đông cứng lại một lần mỗi cặp; đo thời gian giữ khóa trên dev copy kèm một lệnh ghi tay đồng thời; trần ban đầu 25 dòng | Phase 6 |
| 7 | Tệp do nhân viên tải lên (có thể đã sửa TK đối ứng / "Ông bà" mà tổng vẫn khớp) thành nguồn ghi sổ; tự áp NCC theo tên trùng; lô không ghi người tải và băm tệp | High | Bảo mật | Accept (sửa cách): lô lưu `uploaderId` và `fileSha256`; xem trước hiện người tải, người tải khác chủ thì phải tick thêm; bỏ tự áp theo tên — trùng tên chỉ chọn sẵn trong ô gán, chủ bấm lưu | Phase 2, 5, 6 |
| 8 | `rule-service.ts` cũng dựng đầu vào bộ khớp (xem trước quy tắc) mà kế hoạch bỏ sót | Medium | Phạm vi, Giả định | Accept: một hàm nạp ngữ cảnh đối chiếu dùng chung cho báo cáo, xem trước quy tắc và kế hoạch ghi; `parties` / `bankLinks` là trường bắt buộc để `tsc` chỉ ra mọi nơi gọi | Phase 3, 5 |
| 9 | Phase 5 viết lại guard P0 `assertMaterialTypeWritable` (mất đường bỏ qua của import chuyển đổi, nuốt `cutover_invalid`) để thêm hàm đã có (`lockedKindOf`); xuất instance ghi đè cho mọi nơi import | Medium | Phạm vi, Giả định | Accept: dùng `lockedKindOf` + `findSignedPeriodCovering`; không sửa `period-lock.ts` hay `material-ledger-service.ts`; instance ghi đè tạo cục bộ trong dịch vụ ghi; import `refreezeSignedPeriodsFrom` | Phase 5, 6 |
| 10 | Kiểm `assertAccess` / `requireActiveAdmin` luôn qua với chủ AI (chủ AI là admin) — hai test không thể đỏ thật; cờ ghi đè / đã xem từ client không gắn với danh sách máy chủ tính lại | Medium | Phạm vi, Bảo mật, Giả định | Accept: bỏ kiểm thừa; test thay bằng "admin không phải chủ bị từ chối", "`cong-no-vt` chưa phát hành bị từ chối"; `acknowledged` = `{bankKey, warningCode}[]`, `overrideLocked` = danh sách (NCC, công trình, kỳ), phải bằng đúng danh sách tính lại dưới khóa | Phase 6 |
| 11 | Audit ghi bằng kết nối riêng, không quay lui theo transaction — lô lỗi để lại audit của dòng không tồn tại; thiếu `withUserContext` | Medium | Bảo mật, Hỏng hóc | Accept: chạy trong `withUserContext(ownerId)`; ghi dòng bằng `bypassAudit` và `tx.auditLog.create` trong transaction như `freezeReconciliationSnapshot`; test lỗi giữa lô thật (công trình không có Chủ thể ở dòng 3) và kiểm không còn audit | Phase 6 |
| 12 | Hoàn tác không gỡ kỳ tháng và dòng `lay_hang` mà `ensureMonthlyPeriodFor` tạo khi ghi | Medium | Phạm vi, Hỏng hóc | Accept: xem trước ghi liệt kê kỳ sẽ tạo và số phiếu chờ sẽ vào sổ theo cặp; xem trước hoàn tác nói rõ chúng giữ lại; ghi trong hướng dẫn | Phase 6 |
| 13 | Dòng hoàn tiền / bút toán đảo TK 331 chỉ được đếm; UNC đã bị đảo hoặc trả lại vẫn ghi được | Medium | Bảo mật, Hỏng hóc | Accept: bản đọc giữ dòng hoàn tiền / đảo (ngày, số tiền, người nhận, mã); xem trước chặn UNC có bút toán ngược cùng số tiền, cùng người nhận hoặc mã trong 35 ngày | Phase 1, 6 |
| 14 | Gán người nhận thắng quy tắc "ngoài phạm vi" của chủ; liên kết không ghi NCC lấy từ đâu nên không tìm được lô bị ảnh hưởng khi sửa gán | Medium | Bảo mật | Accept: quy tắc `out_of_scope` thắng gán (cờ mâu thuẫn); liên kết lưu `supplierSource` và `payeeMappingId` | Phase 3, 5 |
| 15 | Mã đối tượng lấy từ ô TCVN3 chưa giải mã — mã công trình có "Đ" thành "§"; khu gán làm quá tay (gợi ý mờ, xóa mềm rồi tạo lại) | Medium | Giả định, Phạm vi | Accept: giải mã ô TK đối ứng trước khi tách; fixture có mã chứa "§"; khu gán: ô chọn có tìm kiếm, trùng tên chọn sẵn, sửa tại chỗ (audit cũ → mới), bỏ gợi ý mờ | Phase 1, 2 |

Bác: gắn cảnh báo vào lưới nhập tay của sổ công nợ (ngoài phạm vi module; chiều ngược bao phủ việc phát hiện nếu chủ bật); thêm số tài khoản vào khóa (không có bằng chứng).

## Câu hỏi cho chủ

1. UNC trước mốc chuyển đổi 26/10 (phát hiện 0).
2. Tệp "Sổ chi tiết tài khoản" có phủ toàn bộ TK 112 không — để bật chiều ngược (phát hiện 3).

## Chủ trả lời (09/12/2026)

| Câu hỏi | Trả lời | Hệ quả |
|---|---|---|
| Áp dụng phản biện | Áp dụng tất cả | 15 phát hiện sửa vào phase 1, 2, 3, 5, 6, 7 và `plan.md` như cột "Phân xử" |
| UNC trước mốc chuyển đổi | Chỉ ghi UNC sau 26/10 | Thay quyết định "Cho admin ghi đè" cho phần trước mốc: UNC ngày ≤ mốc chỉ xem và xuất Excel (đối chiếu tay); ghi đè admin chỉ còn cho kỳ đã ký **sau** mốc. Phase 6, `plan.md` |
| Tệp có phủ toàn bộ TK 112 | Đúng | Bản đọc thêm cờ `wholeBook`; chiều ngược bật theo cờ này thay cho `bookKind === "bank_all"`. Phase 1 |

Điều chỉnh khi áp: bỏ `supplierSource` ở liên kết (phát hiện 14) vì sau phát hiện 7 NCC chỉ còn đến từ gán đã lưu; liên kết giữ `payeeMappingId` bắt buộc.
