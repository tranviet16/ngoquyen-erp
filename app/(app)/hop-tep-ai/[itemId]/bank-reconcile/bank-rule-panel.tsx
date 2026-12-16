"use client";

/**
 * Bảng quy tắc diễn giải của chủ: danh sách theo thứ tự (quy tắc đầu tiên khớp thắng), số dòng mỗi quy tắc bắt trong
 * tệp này, nút lên / xuống / xóa, và form thêm quy tắc (xem trước bắt buộc).
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { SearchableOption } from "@/components/ui/searchable-select";
import { deleteBankRule, moveBankRule } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { formatNumber } from "@/lib/utils/format";
import { BankRuleForm } from "./bank-rule-form";

/** Một quy tắc như bảng hiện ra (server dựng sẵn nhãn dự án và số dòng bắt). */
export interface RuleRowView {
  id: number;
  number: number;
  anyPhrases: string[];
  allPhrases: string[];
  excludePhrases: string[];
  outcome: "project" | "out_of_scope";
  label: string | null;
  note: string | null;
  projects: { label: string; related: boolean }[];
  skipped: boolean;
  caught: number;
  amount: number;
}

const quoted = (list: string[]) => list.map((p) => `«${p}»`).join(" hoặc ");

function Outcome({ rule }: { rule: RuleRowView }) {
  if (rule.outcome === "out_of_scope") return <>Ngoài phạm vi: <span className="font-medium">{rule.label}</span></>;
  return (
    <>
      {rule.projects.map((p, i) => (
        <span key={i} className={p.related ? "text-muted-foreground" : "font-medium"}>{i > 0 && ", "}{p.label}{p.related && " (cùng họ)"}</span>
      ))}
      {rule.skipped && <span className="block text-amber-800">Không còn dự án chính — quy tắc đang bị bỏ qua.</span>}
    </>
  );
}

export function BankRulePanel({ itemId, rules, projects }: { itemId: number; rules: RuleRowView[]; projects: readonly SearchableOption[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const act = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>) => start(async () => {
    const res = await fn();
    setError(res.ok ? null : res.message);
    if (res.ok) router.refresh();
  });
  const remove = (rule: RuleRowView) => {
    if (!window.confirm(`Xóa quy tắc #${rule.number} (${quoted(rule.anyPhrases)})? Các dòng nó đang bắt sẽ được xếp lại.`)) return;
    act(() => deleteBankRule(itemId, rule.id));
  };

  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Quy tắc xét từ trên xuống; quy tắc đầu tiên khớp diễn giải thắng. So khớp không phân biệt hoa thường, giữ dấu. Quy
        tắc dùng chung cho mọi tệp sổ ngân hàng.
      </p>
      {rules.length === 0 ? (
        <p className="text-muted-foreground">Chưa có quy tắc nào — dòng trả NCC sẽ ở nhóm «Chưa rõ công trình». Chọn công trình ở bảng «Nội dung → Công trình» đầu trang, hoặc thêm quy tắc ở form dưới.</p>
      ) : (
        <div className="overflow-auto rounded border">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-left">
                <th className="px-2 py-1">#</th><th className="px-2 py-1">Chứa một trong</th><th className="px-2 py-1">Chứa thêm</th>
                <th className="px-2 py-1">Không chứa</th><th className="px-2 py-1">Kết quả</th>
                <th className="px-2 py-1 text-right">Bắt trong tệp này</th><th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {rules.map((r, i) => (
                <tr key={r.id} className="border-b align-top">
                  <td className="px-2 py-1 tabular-nums">{r.number}</td>
                  <td className="px-2 py-1">{quoted(r.anyPhrases)}</td>
                  <td className="px-2 py-1">{r.allPhrases.length > 0 ? r.allPhrases.map((p) => `«${p}»`).join(" và ") : "—"}</td>
                  <td className="px-2 py-1">{r.excludePhrases.length > 0 ? quoted(r.excludePhrases) : "—"}</td>
                  <td className="px-2 py-1"><Outcome rule={r} />{r.note && <span className="block text-muted-foreground">{r.note}</span>}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{r.caught > 0 ? <>{r.caught} dòng<br />{formatNumber(r.amount)}</> : "—"}</td>
                  <td className="whitespace-nowrap px-2 py-1">
                    <Button type="button" size="sm" variant="ghost" disabled={pending || i === 0} onClick={() => act(() => moveBankRule(itemId, r.id, "up"))} aria-label={`Đưa quy tắc #${r.number} lên`}>↑</Button>
                    <Button type="button" size="sm" variant="ghost" disabled={pending || i === rules.length - 1} onClick={() => act(() => moveBankRule(itemId, r.id, "down"))} aria-label={`Đưa quy tắc #${r.number} xuống`}>↓</Button>
                    <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => remove(r)}>Xóa</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <BankRuleForm itemId={itemId} projects={projects} />
    </div>
  );
}
