"use client";

/**
 * Trang duyệt dự toán AI đã đọc chi tiết. Dự án chỉ đọc (theo lựa chọn chủ đã xác nhận); người duyệt chọn hạng mục và
 * nhận / gõ mã cho từng dòng, sửa tên, ĐVT, khối lượng, đơn giá. Thành tiền do server tính (KL × ĐG); thành tiền in chỉ
 * để kiểm — lệch quá mức làm tròn thì chặn cho tới khi sửa số hoặc xóa thành tiền. Dự án đã có dòng dự toán thì phải tick
 * "thêm, không thay thế"; cặp (hạng mục, mã) lặp lại phải tick riêng (server trả danh sách). Dự toán bị cắt (dài hơn
 * 300 dòng) không ghi được ở đây. Bản đang sửa chỉ nằm ở trình duyệt.
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { commitEstimates } from "@/lib/hop-tep-ai/inbox-service";
import { estimateLineProblems, estimateLineWarnings, estimateTotalWarning, parseEstimateLine, type EstimateDraftLine } from "@/lib/hop-tep-ai/estimate-draft";
import { formatPlain } from "@/lib/hop-tep-ai/delivery-draft";
import { LONG_ESTIMATE_MESSAGE } from "@/lib/hop-tep-ai/extract/estimate-extract-schema";
import type { EstimateDuplicate } from "@/lib/hop-tep-ai/estimate-commit";
import type { EstimateReviewModel } from "@/lib/hop-tep-ai/estimate-review-data";

const cell = "px-2 py-1.5 align-top";
const selectClass = "block w-full rounded-md border bg-background px-2 py-1.5 text-sm";

/** Trường của dòng quyết định trùng (hạng mục, mã): sửa các trường khác giữ nguyên dấu tick. */
const DUPLICATE_FIELDS: readonly (keyof EstimateDraftLine)[] = ["categoryId", "itemCode"];

export function EstimateReview({ model }: { model: EstimateReviewModel }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [lines, setLines] = useState<EstimateDraftLine[]>(model.draft.lines);
  const [existingCount, setExistingCount] = useState(model.existingCount);
  const [appendConfirmed, setAppendConfirmed] = useState(false);
  const [duplicates, setDuplicates] = useState<EstimateDuplicate[] | null>(null);
  const [acks, setAcks] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const categoryIds = useMemo(() => new Set(model.categories.map((c) => c.id)), [model.categories]);
  const categoryLabel = useMemo(() => new Map(model.categories.map((c) => [c.id, `${c.code} — ${c.name}`])), [model.categories]);

  const invalidateDuplicates = () => {
    setDuplicates(null);
    setAcks(new Set());
  };
  const updateLine = (index: number, patch: Partial<EstimateDraftLine>) => {
    setLines((all) => all.map((l, i) => (i === index ? { ...l, ...patch } : l)));
    if (DUPLICATE_FIELDS.some((f) => f in patch)) invalidateDuplicates();
  };
  const removeLine = (index: number) => {
    setLines((all) => all.filter((_, i) => i !== index));
    invalidateDuplicates();
  };
  const addLine = () => {
    setLines((all) => [...all, {
      printedGroup: null, costKind: null, categoryId: null, itemCode: "", itemName: "", unit: "", qtyText: "", unitPriceText: "", amountText: "",
    }]);
    invalidateDuplicates();
  };

  const problems: string[] = [];
  if (model.draft.truncated) problems.push("dự toán dài hơn 300 dòng — nhập bằng workbook");
  if (lines.length === 0) problems.push("dự toán cần ít nhất một dòng");
  if (existingCount > 0 && !appendConfirmed) problems.push("tick xác nhận các dòng được thêm vào dự toán đang có");
  lines.forEach((l, i) => {
    const p = estimateLineProblems(l, categoryIds);
    if (p.length > 0) problems.push(`dòng ${i + 1}: ${p.join(", ")}`);
  });
  const unacked = (duplicates ?? []).filter((d) => !acks.has(d.key));
  if (unacked.length > 0) problems.push("tick xác nhận từng cặp hạng mục – mã trùng");
  const duplicateLines = new Set((duplicates ?? []).flatMap((d) => d.lineIndexes));
  const sumWarning = estimateTotalWarning(lines, model.draft.printedTotal);
  const total = lines.reduce((sum, l) => {
    const p = parseEstimateLine(l);
    return p.qty !== null && p.unitPrice !== null && !Number.isNaN(p.qty) && !Number.isNaN(p.unitPrice) ? sum + p.qty * p.unitPrice : sum;
  }, 0);

  function submit() {
    if (problems.length > 0) return;
    const payload = {
      lines: lines.map((l) => {
        const p = parseEstimateLine(l);
        return { categoryId: l.categoryId!, itemCode: l.itemCode.trim(), itemName: l.itemName.trim(), unit: l.unit.trim(), qty: p.qty!, unitPrice: p.unitPrice! };
      }),
      appendConfirmed,
      acks: [...acks],
    };
    start(async () => {
      const res = await commitEstimates(model.itemId, payload);
      if (!res.ok) {
        setResult({ ok: false, text: res.message });
        return;
      }
      if (!res.committed) {
        // Số dòng đang có tăng (có người vừa thêm) thì phải tick lại; trùng mới thì hiện danh sách để tick.
        if (res.existingCount !== existingCount) setAppendConfirmed(false);
        setExistingCount(res.existingCount);
        setDuplicates(res.duplicates);
        setAcks((prev) => new Set(res.duplicates.map((d) => d.key).filter((k) => prev.has(k))));
        setResult({ ok: false, text: "Cần xác nhận trước khi ghi — xem các ô tick phía trên nút ghi." });
        return;
      }
      setResult({ ok: true, text: `Đã thêm ${res.estimateIds.length} dòng vào dự toán.` });
      router.refresh();
    });
  }

  return (
    <fieldset disabled={pending} className="space-y-4 rounded-lg border p-4">
      <div className="text-sm">
        <p>Dự án: <span className="font-medium">{model.project.code} — {model.project.name}</span>{model.draft.title && <> · Bảng in: {model.draft.title}</>}</p>
        {model.draft.printedProject && <p className="text-xs text-muted-foreground">Công trình in trên dự toán: {model.draft.printedProject}</p>}
      </div>
      {model.draft.truncated && (
        <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{LONG_ESTIMATE_MESSAGE}.</p>
      )}
      {(model.draft.warnings.length > 0 || sumWarning) && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800">
          {model.draft.warnings.map((w, i) => <li key={i}>{w}</li>)}
          {sumWarning && <li>{sumWarning}</li>}
        </ul>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className={cell}>#</th>
              <th className={`${cell} w-48`}>Hạng mục</th>
              <th className={`${cell} w-32`}>Mã</th>
              <th className={cell}>Tên công việc / vật tư</th>
              <th className={`${cell} w-20`}>ĐVT</th>
              <th className={`${cell} w-28`}>Khối lượng</th>
              <th className={`${cell} w-32`}>Đơn giá</th>
              <th className={`${cell} w-36`}>Thành tiền in</th>
              <th className={cell} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const issues = estimateLineProblems(l, categoryIds);
              const warnings = estimateLineWarnings(l);
              const p = parseEstimateLine(l);
              const computed = p.qty !== null && p.unitPrice !== null && !Number.isNaN(p.qty) && !Number.isNaN(p.unitPrice) ? p.qty * p.unitPrice : null;
              return (
                <tr key={i} className={duplicateLines.has(i) ? "border-b bg-amber-50 dark:bg-amber-950/30" : "border-b"}>
                  <td className={cell}>{i + 1}</td>
                  <td className={cell}>
                    <select
                      className={selectClass} aria-label={`Hạng mục dòng ${i + 1}`} value={l.categoryId ?? ""}
                      onChange={(e) => updateLine(i, { categoryId: e.target.value ? Number(e.target.value) : null })}
                    >
                      <option value="">— chọn —</option>
                      {model.categories.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
                    </select>
                    {(l.printedGroup || l.costKind) && (
                      <div className="text-xs text-muted-foreground">In: {[l.printedGroup, l.costKind && `phần ${l.costKind}`].filter(Boolean).join(" · ")}</div>
                    )}
                  </td>
                  <td className={cell}>
                    <Input aria-label={`Mã dòng ${i + 1}`} value={l.itemCode} maxLength={60} onChange={(e) => updateLine(i, { itemCode: e.target.value })} />
                  </td>
                  <td className={cell}>
                    <Input aria-label={`Tên dòng ${i + 1}`} value={l.itemName} maxLength={300} onChange={(e) => updateLine(i, { itemName: e.target.value })} />
                    {(issues.length > 0 || warnings.length > 0) && (
                      <div className="mt-1 space-y-0.5 text-xs">
                        {issues.map((x) => <div key={x} className="text-destructive">{x}</div>)}
                        {warnings.map((x) => <div key={x} className="text-amber-800">{x}</div>)}
                      </div>
                    )}
                  </td>
                  <td className={cell}>
                    <Input aria-label={`ĐVT dòng ${i + 1}`} value={l.unit} maxLength={30} onChange={(e) => updateLine(i, { unit: e.target.value })} />
                  </td>
                  <td className={cell}>
                    <Input inputMode="decimal" aria-label={`Khối lượng dòng ${i + 1}`} value={l.qtyText} onChange={(e) => updateLine(i, { qtyText: e.target.value })} />
                    {p.qty !== null && !Number.isNaN(p.qty) && <span className="text-xs text-muted-foreground">= {formatPlain(p.qty)}</span>}
                  </td>
                  <td className={cell}>
                    <Input inputMode="decimal" aria-label={`Đơn giá dòng ${i + 1}`} value={l.unitPriceText} onChange={(e) => updateLine(i, { unitPriceText: e.target.value })} />
                  </td>
                  <td className={cell}>
                    <Input inputMode="decimal" aria-label={`Thành tiền in dòng ${i + 1}`} value={l.amountText} onChange={(e) => updateLine(i, { amountText: e.target.value })} />
                    {computed !== null && <span className="text-xs text-muted-foreground">Ghi: {formatPlain(computed)}</span>}
                  </td>
                  <td className={cell}>
                    <Button type="button" variant="ghost" size="sm" onClick={() => removeLine(i)} aria-label={`Bỏ dòng ${i + 1}`}>Bỏ</Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Button type="button" variant="outline" size="sm" onClick={addLine}>Thêm dòng</Button>
        <span className="text-muted-foreground">Tổng KL × ĐG: {formatPlain(total)}</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Số gõ kiểu Việt Nam: dấu chấm ngăn nghìn, dấu phẩy thập phân (1.250.000; 12,345). Thành tiền ghi vào dự toán luôn là
        KL × ĐG; thành tiền in lệch quá mức làm tròn thì sửa số hoặc xóa ô thành tiền in. Định mức, Dự toán điều chỉnh và
        Cân đối VT nối số liệu vào dòng dự toán theo (hạng mục, mã) — tránh để hai dòng cùng hạng mục và mã. Hạng mục chưa có:
        thêm ở Danh mục → Dự án rồi tải lại trang (bản đang sửa sẽ mất).
      </p>

      {existingCount > 0 && (
        <label className="flex items-start gap-2 rounded-md border border-amber-300 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          <input type="checkbox" className="mt-0.5" checked={appendConfirmed} onChange={(e) => setAppendConfirmed(e.target.checked)} />
          <span>
            Dự án đã có {existingCount} dòng dự toán. Các dòng trên sẽ được <span className="font-medium">thêm</span>, không thay thế
            dòng nào — dòng trùng phải xóa tay ở tab Dự toán.
          </span>
        </label>
      )}
      {duplicates && duplicates.length > 0 && (
        <fieldset className="space-y-2 rounded-md border border-amber-300 p-3 text-sm">
          <legend className="px-1 font-medium">Trùng hạng mục và mã — tick xác nhận từng trường hợp</legend>
          {duplicates.map((d) => (
            <label key={d.key} className="flex items-start gap-2">
              <input
                type="checkbox" className="mt-0.5" checked={acks.has(d.key)}
                onChange={(e) => setAcks((prev) => {
                  const next = new Set(prev);
                  if (e.target.checked) next.add(d.key);
                  else next.delete(d.key);
                  return next;
                })}
              />
              <span>
                {d.kind === "batch"
                  ? `Dòng ${d.lineIndexes.map((x) => x + 1).join(", ")} cùng hạng mục «${categoryLabel.get(d.categoryId) ?? d.categoryId}» và mã «${d.itemCode}» — sẽ được ghi thành nhiều dòng cùng mã.`
                  : `Dòng ${d.lineIndexes.map((x) => x + 1).join(", ")} trùng dòng dự toán #${d.estimateId} đang có («${d.itemName}», mã «${d.itemCode}», hạng mục «${categoryLabel.get(d.categoryId) ?? d.categoryId}»).`}
              </span>
            </label>
          ))}
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={submit} disabled={pending || problems.length > 0}>
          Thêm {lines.length} dòng vào dự toán
        </Button>
        {problems.length > 0 && <span className="text-sm text-muted-foreground">Cần {problems.join("; ")}.</span>}
      </div>
      {result && <p role="status" className={result.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{result.text}</p>}
    </fieldset>
  );
}
