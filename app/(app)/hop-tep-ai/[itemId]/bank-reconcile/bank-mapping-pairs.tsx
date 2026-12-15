"use client";

/**
 * Bảng gán theo cặp (mã đối tượng × người nhận) của khu gán sổ ngân hàng. Mỗi dòng là một cặp có trong tệp; ô
 * "Công trình" gán cho MÃ, ô "NCC" gán cho NGƯỜI NHẬN — hai loại gán có sẵn, lưu bằng hai action có sẵn.
 *
 * Gợi ý (NCC theo tên, lớp mã) chỉ điền sẵn, KHÔNG tick sẵn: chỉ hai nút tick hàng loạt (trên các dòng đang hiện) và
 * tay chủ mới tick, và chỉ nút "Lưu các gán đã chọn" mới ghi. Ô "Diễn giải" mở từng UNC của cặp để chủ đọc nội dung
 * chuyển khoản trước khi gán; ô tìm chữ tìm cả trong diễn giải.
 */

import { useDeferredValue, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { SearchableOption } from "@/components/ui/searchable-select";
import {
  DEFAULT_PAIR_FILTER, filterOptionsOf, filterPairs, pairRowsOf, sortPairs, type PairFilter, type ProjectPick, type SupplierPick,
} from "@/lib/hop-tep-ai/bank-reconcile/mapping-pair-view";
import type { SupplierSuggestion } from "@/lib/hop-tep-ai/bank-reconcile/name-similarity";
import type { CodeClass } from "@/lib/hop-tep-ai/bank-reconcile/object-code-classify";
import type { PairSummary } from "@/lib/hop-tep-ai/bank-reconcile/payee-normalize";
import { normalizeRecordName } from "@/lib/master-data/name-match";
import type { SortSelection } from "@/lib/table/sort-state";
import { ClassCell, ProjectCell, SortTh, SupplierCell } from "./bank-mapping-pair-cells";
import { PairFilters } from "./bank-mapping-pair-filters";
import { PairTableRow } from "./bank-mapping-pair-row";
import { codeEntryOf, NO_PROJECT, NOT_SUPPLIER, payeeEntryOf } from "./bank-mapping-saved";
import { saveMappingBatches } from "./save-mapping-batches";
import { codePrefillOf, payeePrefillOf, useMappingPairChoices } from "./use-mapping-pair-choices";

/** Gán đã lưu của một mã / người nhận: đích (để lọc, sắp) và nhãn hiện ở dòng. */
export interface SavedTarget<P> {
  pick: P;
  label: string;
}

const TH = "px-2 py-1 text-left font-medium";
const DASH = <span className="text-muted-foreground">—</span>;

const projectPickOf = (value: string): ProjectPick => (value === "" ? null : value === NO_PROJECT ? "by_description" : Number(value));
const supplierPickOf = (value: string): SupplierPick => (value === "" ? null : value === NOT_SUPPLIER ? "not_supplier" : Number(value));
const countOf = (keys: (string | null)[]) => keys.reduce((m, k) => (k === null ? m : m.set(k, (m.get(k) ?? 0) + 1)), new Map<string, number>());

/** Nhãn theo giá trị ô chọn; đích đã lưu có thể là NCC / công trình đã xóa mềm (không còn trong ô chọn) thì lấy nhãn đã lưu. */
function labelsOf(options: readonly SearchableOption[], saved: Iterable<SavedTarget<unknown>>, fallback: string) {
  const labels = new Map(options.map((o) => [o.value, o.label]));
  for (const s of saved) if (typeof s.pick === "number" && !labels.has(String(s.pick))) labels.set(String(s.pick), s.label);
  return (value: string) => labels.get(value) ?? `${fallback} #${value}`;
}

export function BankMappingPairs({ itemId, pairs, payeeSuggestions, codeClasses, savedPayees, savedCodes, payeeOptions, codeOptions }: {
  itemId: number;
  pairs: PairSummary[];
  payeeSuggestions: Record<string, SupplierSuggestion>;
  codeClasses: Record<string, CodeClass>;
  savedPayees: Record<string, SavedTarget<SupplierPick>>;
  savedCodes: Record<string, SavedTarget<ProjectPick>>;
  payeeOptions: readonly SearchableOption[];
  codeOptions: readonly SearchableOption[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PairFilter>(DEFAULT_PAIR_FILTER);
  const [sort, setSort] = useState<SortSelection>({ mode: "default" });
  // Dòng đang mở xem từng UNC; chỉ là trạng thái hiển thị, không đụng lựa chọn hay tick.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  // Bảng tra dựng từ props: Map, không tra thẳng object theo khóa lấy từ tệp.
  const t = useMemo(() => {
    const savedP = new Map(Object.entries(savedPayees));
    const savedC = new Map(Object.entries(savedCodes));
    const payeeRows = countOf(pairs.map((p) => p.payeeKey));
    const codeRows = countOf(pairs.map((p) => p.code));
    return {
      suggestions: new Map(Object.entries(payeeSuggestions)), classes: new Map(Object.entries(codeClasses)), savedP, savedC, payeeRows, codeRows,
      unsavedPayees: [...payeeRows.keys()].filter((k) => !savedP.has(k)),
      unsavedCodes: [...codeRows.keys()].filter((c) => !savedC.has(c)),
      payeeLabels: new Map(pairs.flatMap((p) => (p.payeeKey !== null && p.payeeLabel !== null ? [[p.payeeKey, p.payeeLabel] as const] : []))),
      supplierLabel: labelsOf(payeeOptions, savedP.values(), "NCC"),
      projectLabel: labelsOf(codeOptions, savedC.values(), "Công trình"),
    };
  }, [pairs, payeeSuggestions, codeClasses, savedPayees, savedCodes, payeeOptions, codeOptions]);
  const c = useMappingPairChoices({ payeeKeys: t.unsavedPayees, codes: t.unsavedCodes, suggestions: t.suggestions, classes: t.classes });

  // Lọc / sắp theo gán đã lưu, chưa lưu thì theo gợi ý — không theo lựa chọn đang sửa: dòng không nhảy chỗ khi chọn.
  const allRows = useMemo(() => pairRowsOf(pairs, {
    savedCodes: new Map([...t.savedC].map(([k, s]) => [k, s.pick])),
    savedPayees: new Map([...t.savedP].map(([k, s]) => [k, s.pick])),
    codeClasses: new Map([...t.classes].map(([k, cls]) => [k, cls.cls])),
    codePick: (code) => projectPickOf(codePrefillOf(t.classes, code)),
    payeePick: (key) => supplierPickOf(payeePrefillOf(t.suggestions, key)),
    projectName: (id) => t.projectLabel(String(id)),
    supplierName: (id) => t.supplierLabel(String(id)),
  }), [pairs, t]);
  const shownFilter = useDeferredValue(filter);
  const rows = useMemo(() => sortPairs(filterPairs(allRows, shownFilter), sort), [allRows, shownFilter, sort]);
  const options = useMemo(() => filterOptionsOf(allRows), [allRows]);
  const { pickedPayees, pickedCodes } = c;
  // Nút tick hàng loạt chỉ tick các dòng đang hiện (sau lọc), không tick dòng bị lọc ẩn.
  const shownPayees = new Set(rows.map((r) => r.payeeKey));
  const shownCodes = new Set(rows.map((r) => r.code));
  const strongPayees = c.strongPayees.filter((k) => shownPayees.has(k));
  const supplierCodes = c.supplierCodes.filter((code) => shownCodes.has(code));
  const needle = normalizeRecordName(shownFilter.text);
  const toggle = (key: string) => setExpanded((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  // Xem mọi người nhận của một mã: lọc theo mã đó (bỏ các lọc khác) và mở mọi dòng của mã để đọc diễn giải cùng lúc.
  const showCode = (code: string) => {
    setFilter({ ...DEFAULT_PAIR_FILTER, pendingOnly: false, text: code });
    setExpanded((s) => new Set([...s, ...allRows.filter((r) => r.code === code).map((r) => r.key)]));
  };

  const save = () => {
    const payeeEntries = pickedPayees.map((k) => payeeEntryOf(t.payeeLabels.get(k) ?? k, c.payeeChoice(k).value));
    const codeEntries = pickedCodes.map((code) => codeEntryOf(code, c.codeChoice(code).value));
    start(async () => {
      const res = await saveMappingBatches(itemId, payeeEntries, codeEntries);
      const saved = res.savedPayees + res.savedCodes;
      setError(res.error === null ? null
        : saved > 0 ? `Đã lưu ${res.savedPayees} người nhận · ${res.savedCodes} mã; phần còn lại chưa lưu: ${res.error}` : res.error);
      if (saved > 0) router.refresh();
    });
  };

  const emptyText = pairs.length === 0 ? "Tệp không có người nhận hay mã đối tượng nào."
    : filter.pendingOnly && allRows.every((r) => !r.pending) ? "Mọi người nhận và mã đối tượng của tệp đã có gán — bỏ tick «Chỉ dòng còn phải gán» để xem."
      : "Không có cặp nào khớp bộ lọc.";
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground">
        Người nhận chưa gán ({t.unsavedPayees.length}) · Mã đối tượng chưa gán ({t.unsavedCodes.length}) · đang hiện {rows.length}/{allRows.length} cặp
      </p>
      <PairFilters filter={filter} onChange={setFilter} projects={options.projects} suppliers={options.suppliers}
        projectLabel={(id) => t.projectLabel(String(id))} supplierLabel={(id) => t.supplierLabel(String(id))} />
      {/* Khóa mọi ô và nút trong lúc đang lưu. */}
      <fieldset disabled={pending} className="m-0 min-w-0 space-y-2 border-0 p-0">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={strongPayees.length === 0} onClick={() => c.setPayee(strongPayees, { checked: true })}>
            Chọn mọi gợi ý Trùng tên / Cao đang hiện ({strongPayees.length})
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={supplierCodes.length === 0} onClick={() => c.setCode(supplierCodes, { checked: true })}>
            Chọn mọi mã của NCC đang hiện ({supplierCodes.length})
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={pickedPayees.length + pickedCodes.length === 0} onClick={c.uncheckAll}>
            Bỏ chọn tất cả
          </Button>
          <span className="text-xs text-muted-foreground">Gợi ý khớp vừa phải tick từng dòng.</span>
        </div>
        {rows.length === 0 ? <p className="text-muted-foreground">{emptyText}</p> : (
          <div className="max-h-[32rem] overflow-auto rounded border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-background">
                <tr className="border-b">
                  <SortTh col="code" label="Mã đối tượng" sort={sort} onSort={setSort} className={TH} />
                  <th className={TH}>Lớp mã</th><th className={TH}>Công trình</th>
                  <SortTh col="payee" label="Người nhận" sort={sort} onSort={setSort} className={TH} />
                  <th className={TH}>NCC</th>
                  <SortTh col="count" label="UNC" sort={sort} onSort={setSort} className={`${TH} text-right`} />
                  <SortTh col="amount" label="Tổng tiền" sort={sort} onSort={setSort} className={`${TH} text-right`} />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const { key, code, payeeKey, payeeLabel } = row;
                  return (
                    <PairTableRow key={key} row={row} expanded={expanded.has(key)} onToggle={() => toggle(key)} needle={needle}
                      codePairs={code === null ? 0 : t.codeRows.get(code) ?? 1} onShowCode={showCode} cells={{
                        classCell: <ClassCell cls={code !== null && !t.savedC.has(code) ? t.classes.get(code) : undefined} />,
                        projectCell: code === null ? DASH : (
                          <ProjectCell code={code} saved={t.savedC.get(code)?.label ?? null} choice={c.codeChoice(code)} prefill={c.codePrefill(code)}
                            cls={t.classes.get(code)} rows={t.codeRows.get(code) ?? 1} options={codeOptions} labelOf={t.projectLabel} onChange={(n) => c.setCode([code], n)} />
                        ),
                        supplierCell: payeeKey === null ? DASH : (
                          <SupplierCell payeeKey={payeeKey} label={payeeLabel ?? payeeKey} saved={t.savedP.get(payeeKey)?.label ?? null} choice={c.payeeChoice(payeeKey)}
                            suggestion={t.suggestions.get(payeeKey)} rows={t.payeeRows.get(payeeKey) ?? 1} options={payeeOptions} labelOf={t.supplierLabel}
                            onChange={(n) => c.setPayee([payeeKey], n)} />
                        ),
                      }} />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" onClick={save} disabled={pending || pickedPayees.length + pickedCodes.length === 0}>
          {pending ? "Đang lưu…" : `Lưu các gán đã chọn (${pickedPayees.length} người nhận · ${pickedCodes.length} mã)`}
        </Button>
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>
    </div>
  );
}
