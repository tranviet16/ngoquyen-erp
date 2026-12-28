/**
 * Giải thích vì sao Cân Đối VT và Định Mức trống ở công trình chưa có dự toán / sổ dự án: các tab
 * này so dự toán với sổ dự án (`project_transactions`), còn hoạt động vật tư của công trình nằm ở sổ Công nợ
 * vật tư (tab Công Nợ NCC, Giao Dịch nguồn "Sổ công nợ vật tư"). Đặt phía trên client, không che ô nhập.
 */

import Link from "next/link";

const LINK = "font-medium text-primary hover:underline";

export function ProjectBookEmptyState({ projectId, lead }: { projectId: number; lead: string }) {
  return (
    <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" role="note">
      {lead} Công trình chưa có dự toán / hạng mục nên chưa có số. Công nợ nhà cung cấp xem ở{" "}
      <Link href={`/du-an/${projectId}/cong-no`} className={LINK}>tab Công Nợ NCC</Link>, giao dịch vật tư ở{" "}
      <Link href={`/du-an/${projectId}/giao-dich?nguon=so-cong-no`} className={LINK}>Giao Dịch (Sổ công nợ vật tư)</Link>.
    </div>
  );
}
