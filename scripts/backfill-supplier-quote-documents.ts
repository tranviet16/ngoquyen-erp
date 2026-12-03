/**
 * Bù chứng từ báo giá (số lượng đặt theo cặp NCC × công trình) cho báo giá NCC đã ghi từ Hộp tệp AI trước khi có bảng
 * `supplier_quote_documents` — xem lib/hop-tep-ai/quote-document-backfill.ts. Chạy sau `prisma migrate deploy`.
 *
 *   npx tsx scripts/backfill-supplier-quote-documents.ts            # chạy thử (mặc định): kiểm và báo, không ghi
 *   npx tsx scripts/backfill-supplier-quote-documents.ts --apply    # ghi
 *
 * Chỉ cần `DATABASE_URL` (chạy từ máy chủ: trình phát hành đổi host container sang 127.0.0.1 trong tiến trình). Không
 * bao giờ in chuỗi kết nối. Chạy lại an toàn: tệp đã có chứng từ bị bỏ qua. Exit 1 khi có tệp bị từ chối hoặc lỗi.
 */
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { backfillQuoteDocuments, formatBackfillReport } from "../lib/hop-tep-ai/quote-document-backfill";

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--apply" && a !== "--dry-run");
  if (unknown.length > 0 || (args.includes("--apply") && args.includes("--dry-run"))) {
    console.error(`Tham số không hợp lệ: ${args.join(" ")} — dùng --dry-run (mặc định) hoặc --apply`);
    return 1;
  }
  const apply = args.includes("--apply");
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("Thiếu DATABASE_URL");
    return 1;
  }
  const pool = new Pool({ connectionString: url });
  const db = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    console.log(apply ? "Bù chứng từ báo giá — GHI (--apply)" : "Bù chứng từ báo giá — CHẠY THỬ (không ghi; thêm --apply để ghi)");
    const reports = await backfillQuoteDocuments(db, { apply });
    if (reports.length === 0) console.log("Không có tệp báo giá nào cần bù chứng từ.");
    for (const r of reports) console.log(formatBackfillReport(r));
    const refused = reports.filter((r) => r.status === "refused").length;
    console.log(`Tổng: ${reports.length} tệp, ${reports.length - refused} ${apply ? "đã ghi" : "sẽ ghi"}, ${refused} bị từ chối.`);
    return refused > 0 ? 1 : 0;
  } finally {
    await db.$disconnect();
    await pool.end();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    // Chỉ in thông điệp lỗi (lỗi kết nối của pg có thể kèm host, không kèm mật khẩu).
    console.error("Lỗi:", err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
