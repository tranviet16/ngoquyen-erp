"use client";

/**
 * Các tab của chủ: "Chờ cho AI đọc" (chọn tối đa 20 tệp rồi bấm "Cho AI đọc"), "Chờ xác nhận", "Đã chuyển",
 * "Chưa rõ" (AI không đọc được, hoặc hết lượt). Xác nhận làm ở trang từng tệp — không có xác nhận hàng loạt. Cuối hàng tab là
 * link sang trang "Rà soát trùng".
 */

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { OwnerItemView, OwnerTab } from "@/lib/hop-tep-ai/inbox-queries";
import { detectExcelTemplates, requestInboxRead, type DetectOutcome } from "@/lib/hop-tep-ai/inbox-service";
import { DUPLICATE_REVIEW_PATH, MAX_READ_ATTEMPTS, MAX_READ_BATCH } from "@/lib/hop-tep-ai/inbox-types";
import { OwnerInboxTable } from "./inbox-list";

const TABS: { key: OwnerTab; label: string }[] = [
  { key: "to_read", label: "Chờ cho AI đọc" },
  { key: "to_confirm", label: "Chờ xác nhận" },
  { key: "handed_off", label: "Đã chuyển" },
  { key: "unclear", label: "Chưa rõ" },
];

/**
 * Chọn được: tệp chưa đọc, hoặc đang đọc mà đã kẹt (không còn việc, quá 10 phút) — server kiểm lại. Tệp Excel
 * chọn để "Nhận diện mẫu"; nếu không khớp mẫu thì chọn tiếp để "Cho AI đọc" bản tóm tắt.
 */
const canSelect = (it: OwnerItemView) =>
  (it.status === "uploaded" || (it.status === "reading" && it.stale)) && it.readAttempts < MAX_READ_ATTEMPTS;

export function InboxTabs({ items, openDuplicateGroups, readDisabledReason }: {
  items: OwnerItemView[]; openDuplicateGroups: number; readDisabledReason: string | null;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<OwnerTab>("to_read");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [pending, start] = useTransition();
  const [messages, setMessages] = useState<string[]>([]);

  const byTab = useMemo(() => {
    const out: Record<OwnerTab, OwnerItemView[]> = { to_read: [], to_confirm: [], handed_off: [], unclear: [] };
    for (const it of items) out[it.tab].push(it);
    return out;
  }, [items]);

  const toggle = (id: number) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else if (next.size < MAX_READ_BATCH) next.add(id);
    return next;
  });

  const selectedExcel = items.filter((i) => selected.has(i.id) && i.isExcel && i.status === "uploaded").map((i) => i.id);

  function detect() {
    start(async () => {
      const res = await detectExcelTemplates(selectedExcel);
      if (!res.ok) {
        setMessages([res.message]);
        return;
      }
      const names = new Map(items.map((i) => [i.id, i.filename]));
      const text: Record<DetectOutcome["result"], string> = {
        matched: "khớp mẫu — chờ xác nhận",
        no_template: "không khớp mẫu — có thể cho AI đọc bản tóm tắt",
        bank_ledger: "sổ ngân hàng — chờ mở đối chiếu (tab «Chờ xác nhận»)",
        bank_ledger_unreadable: "giống sổ kế toán nhưng không đọc được",
        unreadable: "không mở được",
        error: "lỗi",
      };
      setMessages(res.results.map((r) => `${names.get(r.id) ?? `#${r.id}`}: ${text[r.result]}${r.message ? ` (${r.message})` : ""}`));
      setSelected(new Set());
      router.refresh();
    });
  }

  function read() {
    const ids = [...selected];
    start(async () => {
      const res = await requestInboxRead(ids);
      if (!res.ok) {
        setMessages([res.message]);
        return;
      }
      const failed = res.results.filter((r) => !r.queued);
      const names = new Map(items.map((i) => [i.id, i.filename]));
      setMessages([
        `Đã xếp ${res.results.length - failed.length}/${res.results.length} tệp cho máy đọc.`,
        ...failed.map((r) => `${names.get(r.id) ?? `#${r.id}`}: ${r.message ?? "không xếp được"}`),
      ]);
      setSelected(new Set());
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <div role="tablist" className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.key ? "border-primary font-medium" : "border-transparent text-muted-foreground"}`}
          >
            {t.label} ({byTab[t.key].length})
          </button>
        ))}
        <Link
          href={DUPLICATE_REVIEW_PATH}
          className={`-mb-px border-b-2 border-transparent px-3 py-2 text-sm hover:underline ${openDuplicateGroups > 0 ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted-foreground"}`}
        >
          Rà soát trùng ({openDuplicateGroups}) →
        </Link>
      </div>
      {tab === "to_read" && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={read} disabled={pending || selected.size === 0 || readDisabledReason !== null}>
            Cho AI đọc ({selected.size}/{MAX_READ_BATCH})
          </Button>
          <Button type="button" variant="outline" onClick={detect} disabled={pending || selectedExcel.length === 0}>
            Nhận diện mẫu Excel ({selectedExcel.length})
          </Button>
          <span className="text-sm text-muted-foreground">
            {readDisabledReason ?? "Mỗi lần tối đa 20 tệp. PDF chỉ gửi 5 trang đầu để phân loại. Excel: nhận diện mẫu trước (không tốn lượt AI)."}
          </span>
        </div>
      )}
      {messages.length > 0 && (
        <ul className="space-y-0.5 text-sm" role="status">
          {messages.map((m, i) => <li key={i}>{m}</li>)}
        </ul>
      )}
      <OwnerInboxTable
        items={byTab[tab]}
        selectable={tab === "to_read" ? { selected, toggle, canSelect } : undefined}
      />
    </div>
  );
}
