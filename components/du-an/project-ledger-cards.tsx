/**
 * Hàng thẻ "Theo sổ Công nợ vật tư" trên Dashboard công trình: đúng hàng tổng của tab Công Nợ NCC, đọc thẳng
 * sổ, cho mọi công trình có NCC trong sổ (kể cả công trình dùng sổ đội). Đứng riêng với các thẻ Hóa đơn / Thực
 * tế (sổ dự án, sổ đội) và không cộng gộp: hai bên khác nguồn và khác cơ sở VAT.
 *
 * Quyền: `loadProjectLedger` đòi quyền đọc dự án; người đọc được dự án thấy các tổng này, như tab Công Nợ NCC.
 * Server component, đặt trong Suspense riêng: đọc sổ lỗi thì chỉ hàng thẻ này báo lỗi, không hỏng trang.
 */

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { StatCard } from "@/components/du-an/stat-card";
import { buildLedgerCards, type LedgerCard } from "@/lib/du-an/project-ledger/dashboard-cards";
import { loadProjectLedger } from "@/lib/du-an/project-ledger/project-ledger-loader";

export async function ProjectLedgerCards({ projectId }: { projectId: number }) {
  let cards: LedgerCard[] | null;
  try {
    cards = buildLedgerCards(await loadProjectLedger(projectId, { withRows: false }));
  } catch (err) {
    unstable_rethrow(err);
    console.error("[du-an dashboard] không đọc được sổ Công nợ vật tư của công trình", projectId, err);
    return (
      <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" role="status">
        Không đọc được sổ Công nợ vật tư lúc này nên chưa hiện được công nợ nhà cung cấp.
      </p>
    );
  }
  if (cards == null) return null;

  return (
    <section aria-labelledby="ledger-cards-title" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="ledger-cards-title" className="text-sm font-semibold">Theo sổ Công nợ vật tư</h2>
        <Link href={`/du-an/${projectId}/cong-no`} className="text-xs font-medium text-primary hover:underline">
          Xem từng NCC →
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <div key={c.id} data-ledger-card={c.id} className="[&>div]:h-full">
            <StatCard label={c.label} value={c.value} sub={c.sub} tone={c.tone} />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Lũy kế toàn bộ, cộng mọi Chủ thể. Thẻ Hóa đơn và Thực tế ở trên lấy từ nguồn khác (sổ dự án hoặc sổ
        DT-HĐ-TT), không gồm các số này.
      </p>
    </section>
  );
}
