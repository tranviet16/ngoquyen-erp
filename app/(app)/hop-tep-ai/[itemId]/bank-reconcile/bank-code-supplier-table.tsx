"use client";

/**
 * Bảng 2 của khu gán: mã đối tượng → NCC. Mã của một NCC có một ô chọn cho cả mã; mã nhiều công ty thì mở ra, chọn NCC theo
 * từng người nhận. Lựa chọn giữ theo người nhận, nên một người nhận nằm ở nhiều mã chỉ phải chọn một lần, và lưu bằng
 * bảng gán người nhận → NCC có sẵn. Gợi ý chỉ điền sẵn, không tick; không bao giờ điền một NCC cho cả mã dùng chung.
 */

import { Fragment, useDeferredValue, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { SearchableOption } from "@/components/ui/searchable-select";
import { saveBankPayeeMappings } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import type { CodeSupplierRow, SupplierPrefill } from "@/lib/hop-tep-ai/bank-reconcile/code-supplier-rows";
import { MAX_MAPPING_ENTRIES } from "@/lib/hop-tep-ai/bank-reconcile/payee-normalize";
import { normalizeRecordName } from "@/lib/master-data/name-match";
import { formatNumber } from "@/lib/utils/format";
import { SupplierCell } from "./bank-code-supplier-cell";
import { anyMatches, DescToggle, hiddenTicksText, HINT, MappingActionBar, MappingFilter, NUM, TD, TH, UncList } from "./bank-mapping-parts";
import { payeeEntryOf } from "./bank-mapping-saved";
import { useMappingChoices } from "./use-mapping-choices";

const COLUMNS = 5;
const isStrong = (p: SupplierPrefill | undefined) => p?.tier === "exact" || p?.tier === "high";
const flip = (key: string) => (s: ReadonlySet<string>) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; };

export function BankCodeSupplierTable({ itemId, rows, prefills, savedLabels, payeeOptions }: {
  itemId: number;
  rows: CodeSupplierRow[];
  prefills: Record<string, SupplierPrefill>;
  /** NCC đã gán (hoặc "Không phải NCC"), theo khóa người nhận. */
  savedLabels: Record<string, string>;
  payeeOptions: readonly SearchableOption[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [pendingOnly, setPendingOnly] = useState(true);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [split, setSplit] = useState<ReadonlySet<string>>(new Set());

  // Bảng tra dựng từ props: Map, không tra thẳng object theo khóa lấy từ tệp.
  const t = useMemo(() => {
    const saved = new Map(Object.entries(savedLabels));
    const labels = new Map<string, string>();
    const codesOfPayee = new Map<string, number>();
    for (const r of rows) for (const p of r.payees) {
      if (!labels.has(p.payeeKey)) labels.set(p.payeeKey, p.payeeLabel ?? p.payeeKey);
      codesOfPayee.set(p.payeeKey, (codesOfPayee.get(p.payeeKey) ?? 0) + 1);
    }
    return {
      saved, labels, codesOfPayee, prefills: new Map(Object.entries(prefills)), openKeys: [...labels.keys()].filter((k) => !saved.has(k)),
      supplierLabels: new Map(payeeOptions.map((o) => [o.value, o.label])),
    };
  }, [rows, prefills, savedLabels, payeeOptions]);
  const prefill = (key: string) => { const id = t.prefills.get(key)?.supplierId; return id == null ? "" : String(id); };
  const c = useMappingChoices(t.openKeys, prefill);
  const openOf = (r: CodeSupplierRow) => r.payees.map((p) => p.payeeKey).filter((k) => !t.saved.has(k));
  const isSingle = (r: CodeSupplierRow) => r.single && !split.has(r.code ?? "");

  const needle = normalizeRecordName(useDeferredValue(text));
  const textsOf = (p: CodeSupplierRow["payees"][number]) =>
    [p.payeeLabel, t.saved.get(p.payeeKey) ?? t.supplierLabels.get(prefill(p.payeeKey)) ?? null, ...p.items.map((it) => it.desc)];
  /** Người nhận hiện ra của một mã dùng chung: mã khớp chữ tìm thì hiện hết. */
  const payeesShown = (r: CodeSupplierRow) => r.payees.filter((p) => (!pendingOnly || !t.saved.has(p.payeeKey)) && (anyMatches(needle, [r.code]) || anyMatches(needle, textsOf(p))));
  const shown = rows.filter((r) => (!pendingOnly || openOf(r).length > 0)
    && (anyMatches(needle, [r.code]) || r.payees.some((p) => anyMatches(needle, textsOf(p)))));

  const shownKeys = new Set(shown.flatMap((r) => (isSingle(r) ? r.payees : payeesShown(r)).map((p) => p.payeeKey)));
  const hidden = hiddenTicksText(c.picked.filter((k) => !shownKeys.has(k)).length);

  // Tick hàng loạt: chỉ ô đang hiện, còn đúng gợi ý Trùng tên / Cao. Mã một NCC chỉ tick khi mọi cách viết đều đủ chắc.
  const strongKey = (k: string) => { const ch = c.choice(k); return isStrong(t.prefills.get(k)) && !ch.checked && ch.value !== "" && ch.value === prefill(k); };
  const strong = [...new Set(shown.flatMap((r) => {
    if (!isSingle(r)) return payeesShown(r).map((p) => p.payeeKey).filter((k) => !t.saved.has(k) && strongKey(k));
    const keys = openOf(r);
    return keys.every((k) => isStrong(t.prefills.get(k))) ? keys.filter(strongKey) : [];
  }))];

  const save = () => start(async () => {
    const entries = c.picked.map((k) => payeeEntryOf(t.labels.get(k) ?? k, c.choice(k).value));
    let saved = 0;
    let failed: string | null = null;
    for (let i = 0; i < entries.length && failed === null; i += MAX_MAPPING_ENTRIES) {
      const batch = entries.slice(i, i + MAX_MAPPING_ENTRIES);
      const res = await saveBankPayeeMappings(itemId, batch);
      if (res.ok) saved += batch.length;
      else failed = res.message;
    }
    setError(failed !== null && saved > 0 ? `Đã lưu ${saved} người nhận; phần còn lại chưa lưu: ${failed}` : failed);
    if (saved > 0) router.refresh();
  });

  const cellFor = (keys: string[], label: string) => (
    <SupplierCell name={keys.join("|")} label={label} choices={keys.map(c.choice)} prefills={keys.map((k) => t.prefills.get(k))}
      options={payeeOptions} labelOf={(v) => t.supplierLabels.get(v) ?? `NCC #${v}`} onChange={(next) => c.set(keys, next)} />
  );
  const savedText = (keys: string[]) => {
    const labels = [...new Set(keys.flatMap((k) => t.saved.get(k) ?? []))];
    return labels.length === 0 ? null : <div>{labels.join(", ")} <span className="text-muted-foreground">(đã lưu)</span></div>;
  };
  const openCodes = rows.filter((r) => openOf(r).length > 0).length;

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground">
        Còn {openCodes} mã có người nhận chưa gán NCC ({t.openKeys.length} cách viết người nhận). Mã của một NCC chọn một lần cho cả mã; mã dùng
        chung thì chọn theo từng người nhận. Một người nhận nằm ở nhiều mã chỉ phải chọn một lần.
      </p>
      <MappingFilter text={text} pendingOnly={pendingOnly} onText={setText} onPendingOnly={setPendingOnly} placeholder="Tìm mã, người nhận, NCC, diễn giải" />
      <fieldset disabled={pending} className="m-0 min-w-0 space-y-2 border-0 p-0">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={strong.length === 0} onClick={() => c.set(strong, { checked: true })}>
            Chọn mọi gợi ý Trùng tên / Cao đang hiện ({strong.length})
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={c.picked.length === 0} onClick={c.uncheckAll}>Bỏ chọn tất cả</Button>
          <span className="text-xs text-muted-foreground">Gợi ý khớp vừa phải tick từng dòng.</span>
        </div>
        {shown.length === 0 ? (
          <p className="text-muted-foreground">
            {pendingOnly && openCodes === 0 ? "Mọi người nhận của tệp đã có gán — bỏ tick «Chỉ dòng còn phải gán» để xem." : "Không có mã nào khớp bộ lọc."}
          </p>
        ) : (
          <div className="max-h-[36rem] overflow-auto rounded border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-background">
                <tr className="border-b"><th className={TH}>Mã đối tượng</th><th className={TH}>Người nhận</th><th className={TH}>NCC</th><th className={`${TH} text-right`}>UNC</th><th className={`${TH} text-right`}>Tổng tiền</th></tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const code = r.code ?? "";
                  const open = openOf(r);
                  const amounts = <><td className={NUM}>{r.count}</td><td className={NUM}>{formatNumber(r.amount)}</td></>;
                  const noPayee = r.noPayeeCount > 0 && <div className={HINT}>{r.noPayeeCount} UNC không có người nhận — không gán được NCC</div>;
                  if (isSingle(r)) {
                    const items = r.payees.flatMap((p) => p.items).sort((a, b) => a.date.localeCompare(b.date) || a.row - b.row);
                    return (
                      <Fragment key={`code:${code}`}>
                        <tr className={expanded.has(code) ? "bg-muted/40" : "border-b"}>
                          <td className={`${TD} whitespace-nowrap font-medium`}>{r.code}</td>
                          <td className={`${TD} space-y-0.5`}>
                            {r.payees.map((p) => <div key={p.payeeKey}>{p.payeeLabel}</div>)}
                            {noPayee}
                            <div><DescToggle items={items} expanded={expanded.has(code)} onToggle={() => setExpanded(flip(code))} /></div>
                          </td>
                          <td className={`${TD} space-y-1`}>
                            {savedText(r.payees.map((p) => p.payeeKey))}
                            {open.length > 0 && cellFor(open, `mã ${code}`)}
                            {open.length > 1 && <button type="button" className="text-muted-foreground hover:underline" onClick={() => setSplit(flip(code))}>Tách, chọn theo từng người nhận</button>}
                          </td>
                          {amounts}
                        </tr>
                        {expanded.has(code) && <tr className="border-b bg-muted/40"><td colSpan={COLUMNS} className="px-2 pb-2"><UncList items={items} needle={needle} /></td></tr>}
                      </Fragment>
                    );
                  }
                  return (
                    <Fragment key={`code:${code}`}>
                      <tr className="border-b bg-muted/60">
                        <td className={`${TD} whitespace-nowrap font-medium`}>{r.code ?? "(không có mã)"}</td>
                        <td colSpan={2} className={TD}>
                          <button type="button" className="text-left hover:underline" aria-expanded={!folded.has(code)} onClick={() => setFolded(flip(code))}>
                            <span aria-hidden className="mr-1 text-muted-foreground">{folded.has(code) ? "▸" : "▾"}</span>
                            {r.code === null ? "" : r.single ? "đang tách, " : r.payeeCount > 1 ? "mã chung, " : "các cách viết gán khác NCC, "}{r.payeeCount} người nhận{open.length > 0 ? ` · ${open.length} chưa gán` : ""}
                          </button>
                          {r.single && <button type="button" className="ml-3 text-muted-foreground hover:underline" onClick={() => setSplit(flip(code))}>Gộp lại một NCC</button>}
                          {noPayee}
                        </td>
                        {amounts}
                      </tr>
                      {!folded.has(code) && payeesShown(r).map((p) => {
                        const id = `${code} ${p.payeeKey}`;
                        const inCodes = t.codesOfPayee.get(p.payeeKey) ?? 1;
                        return (
                          <Fragment key={id}>
                            <tr className={expanded.has(id) ? "bg-muted/40" : "border-b"}>
                              <td className={TD} />
                              <td className={`${TD} space-y-0.5`}>
                                <div>{p.payeeLabel}</div>
                                <div><DescToggle items={p.items} expanded={expanded.has(id)} onToggle={() => setExpanded(flip(id))} /></div>
                              </td>
                              <td className={`${TD} space-y-1`}>
                                {t.saved.has(p.payeeKey) ? savedText([p.payeeKey]) : cellFor([p.payeeKey], p.payeeLabel ?? p.payeeKey)}
                                {inCodes > 1 && <div className="text-muted-foreground">áp cho cả {inCodes} mã có người nhận này</div>}
                              </td>
                              <td className={NUM}>{p.count}</td><td className={NUM}>{formatNumber(p.amount)}</td>
                            </tr>
                            {expanded.has(id) && <tr className="border-b bg-muted/40"><td colSpan={COLUMNS} className="px-2 pb-2"><UncList items={p.items} needle={needle} /></td></tr>}
                          </Fragment>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </fieldset>
      <MappingActionBar active={c.picked.length > 0 || error !== null} label="Bảng 2 · Mã đối tượng → NCC:">
        <Button type="button" size="sm" onClick={save} disabled={pending || c.picked.length === 0}>
          {pending ? "Đang lưu…" : `Lưu NCC đã chọn (${c.picked.length} người nhận)`}
        </Button>
        {hidden && <p className={`text-xs ${HINT}`}>{hidden}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </MappingActionBar>
    </div>
  );
}
