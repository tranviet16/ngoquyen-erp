"use client";

/**
 * Trang duyệt biên bản nghiệm thu AI đã đọc chi tiết. Dự án chỉ đọc (theo lựa chọn chủ đã xác nhận); người duyệt sửa
 * ngày, đợt, người nghiệm thu và từng dòng: chọn hạng mục của dự án, nội dung, giá trị CĐT, giá trị nội bộ (bắt buộc
 * gõ khi giấy không in), kết luận, số lỗi. Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Bấm ghi: server kiểm trùng ở mọi nguồn (cùng dự án, hạng mục, nội dung, giá trị CĐT); có trường hợp chưa tick thì
 * không ghi gì và trả danh sách để tick từng trường hợp.
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { commitAcceptances } from "@/lib/hop-tep-ai/inbox-service";
import {
  ACCEPTANCE_RESULT_LABELS, ACCEPTANCE_RESULTS, acceptanceLineProblems, acceptanceTotalWarning, parseAcceptanceLine,
  type AcceptanceDraftLine, type AcceptanceResult,
} from "@/lib/hop-tep-ai/acceptance-draft";
import { slipDateWarning } from "@/lib/hop-tep-ai/delivery-draft";
import { todayInVietnam } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import type { AcceptanceDuplicate } from "@/lib/hop-tep-ai/acceptance-commit";
import type { AcceptanceReviewModel } from "@/lib/hop-tep-ai/acceptance-review-data";

const cell = "px-2 py-1.5 align-top";
const selectClass = "block w-full rounded-md border bg-background px-2 py-1.5 text-sm";

/** Trường của dòng quyết định cảnh báo trùng (sửa các trường khác giữ nguyên dấu tick). */
const DUPLICATE_FIELDS: readonly (keyof AcceptanceDraftLine)[] = ["categoryId", "checkItem", "amountCdtText"];

export function AcceptanceReview({ model }: { model: AcceptanceReviewModel }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [date, setDate] = useState(model.draft.date ?? "");
  const [batch, setBatch] = useState(model.draft.batch);
  const [inspector, setInspector] = useState(model.draft.inspector);
  const [lines, setLines] = useState<AcceptanceDraftLine[]>(model.draft.lines);
  const [duplicates, setDuplicates] = useState<AcceptanceDuplicate[] | null>(null);
  const [acks, setAcks] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const categoryIds = useMemo(() => new Set(model.categories.map((c) => c.id)), [model.categories]);

  const invalidateDuplicates = () => {
    setDuplicates(null);
    setAcks(new Set());
  };
  const updateLine = (index: number, patch: Partial<AcceptanceDraftLine>) => {
    setLines((all) => all.map((l, i) => (i === index ? { ...l, ...patch } : l)));
    if (DUPLICATE_FIELDS.some((f) => f in patch)) invalidateDuplicates();
  };
  const removeLine = (index: number) => {
    setLines((all) => all.filter((_, i) => i !== index));
    invalidateDuplicates();
  };

  const addLine = () => {
    setLines((all) => [...all, {
      printedCategory: null, printedResult: null, categoryId: null, checkItem: "", amountCdtText: "", amountInternalText: "",
      result: "", defectCountText: "", note: "",
    }]);
    invalidateDuplicates();
  };

  const dateWarning = date ? slipDateWarning(date, todayInVietnam(), "biên bản") : "Chưa có ngày nghiệm thu — các dòng sẽ không có ngày";
  const problems: string[] = [];
  if (lines.length === 0) problems.push("biên bản cần ít nhất một dòng");
  lines.forEach((l, i) => {
    const p = acceptanceLineProblems(l, categoryIds);
    if (p.length > 0) problems.push(`dòng ${i + 1}: ${p.join(", ")}`);
  });
  const unacked = (duplicates ?? []).filter((d) => !acks.has(d.key));
  if (unacked.length > 0) problems.push("tick xác nhận từng trường hợp trùng");
  const sumWarning = acceptanceTotalWarning(lines, model.draft.printedTotalCdt);
  const duplicateLines = new Set((duplicates ?? []).flatMap((d) => d.lineIndexes));

  function submit() {
    if (problems.length > 0) return;
    const payload = {
      acceptedAt: date || null,
      batch: batch.trim() || null,
      inspector: inspector.trim() || null,
      lines: lines.map((l) => {
        const p = parseAcceptanceLine(l);
        return {
          categoryId: l.categoryId!, checkItem: l.checkItem.trim(), result: l.result || null, defectCount: p.defectCount,
          amountCdtVnd: p.amountCdt!, amountInternalVnd: p.amountInternal!, note: l.note.trim() || null,
        };
      }),
      acks: [...acks],
    };
    start(async () => {
      const res = await commitAcceptances(model.itemId, payload);
      if (!res.ok) {
        setResult({ ok: false, text: res.message });
        return;
      }
      if (!res.committed) {
        setDuplicates(res.duplicates);
        setAcks((prev) => new Set(res.duplicates.map((d) => d.key).filter((k) => prev.has(k))));
        setResult({ ok: false, text: `Có ${res.duplicates.length} trường hợp trùng — xem lại, tick xác nhận từng trường hợp rồi ghi lại.` });
        return;
      }
      setResult({ ok: true, text: `Đã ghi ${res.acceptanceIds.length} dòng nghiệm thu.` });
      router.refresh();
    });
  }

  return (
    <fieldset disabled={pending} className="space-y-4 rounded-lg border p-4">
      <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
        Giá trị CĐT của nghiệm thu đi vào số CĐT ở trang chi tiết hợp đồng của dự án — kiểm kỹ giá trị CĐT và giá trị nội bộ trước khi ghi.
      </p>
      {model.side === "crew" && (
        <p className="rounded-md border border-amber-300 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          Biên bản với đội thi công{model.counterparty.name && <> «{model.counterparty.name}»</>}: giá trị in được điền vào
          <span className="font-medium"> giá trị nội bộ</span>; giá trị CĐT để trống — gõ giá trị nghiệm thu với chủ đầu tư cho từng dòng.
        </p>
      )}
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="sm:col-span-3">
          <p>
            Dự án: <span className="font-medium">{model.project.code} — {model.project.name}</span> · Đối tác:{" "}
            <span className="font-medium">{model.side === "crew" ? `Đội thi công${model.counterparty.name ? ` «${model.counterparty.name}»` : ""}` : model.counterparty.role === "owner" ? "Chủ đầu tư" : "Không rõ (coi như chủ đầu tư)"}</span>
          </p>
          {model.printedProject && <p className="text-xs text-muted-foreground">Công trình in trên biên bản: {model.printedProject}</p>}
        </div>
        <label className="space-y-1">
          <span className="font-medium">Ngày nghiệm thu</span>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {model.draft.dateText && model.draft.dateText !== date && (
            <span className="block text-xs text-muted-foreground">Ngày in: {model.draft.dateText}</span>
          )}
          {dateWarning && <span className="block text-xs text-amber-800">{dateWarning}</span>}
        </label>
        <label className="space-y-1">
          <span className="font-medium">Đợt nghiệm thu</span>
          <Input value={batch} maxLength={60} onChange={(e) => setBatch(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="font-medium">Người nghiệm thu</span>
          <Input value={inspector} maxLength={120} onChange={(e) => setInspector(e.target.value)} />
        </label>
      </div>

      {(model.draft.warnings.length > 0 || sumWarning) && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800">
          {model.draft.warnings.map((w, i) => <li key={i}>{w}</li>)}
          {sumWarning && <li>{sumWarning}</li>}
        </ul>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1000px] text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className={cell}>#</th>
              <th className={`${cell} w-48`}>Hạng mục</th>
              <th className={cell}>Nội dung nghiệm thu</th>
              <th className={`${cell} w-36`}>Giá trị CĐT</th>
              <th className={`${cell} w-36`}>Giá trị nội bộ</th>
              <th className={`${cell} w-32`}>Kết luận</th>
              <th className={`${cell} w-16`}>Số lỗi</th>
              <th className={cell}>Ghi chú</th>
              <th className={cell} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const issues = acceptanceLineProblems(l, categoryIds);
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
                    {l.printedCategory && <div className="text-xs text-muted-foreground">In: {l.printedCategory}</div>}
                  </td>
                  <td className={cell}>
                    <Input aria-label={`Nội dung dòng ${i + 1}`} value={l.checkItem} maxLength={300} onChange={(e) => updateLine(i, { checkItem: e.target.value })} />
                    {issues.length > 0 && (
                      <div className="mt-1 space-y-0.5 text-xs">{issues.map((p) => <div key={p} className="text-destructive">{p}</div>)}</div>
                    )}
                  </td>
                  <td className={cell}>
                    <Input inputMode="decimal" aria-label={`Giá trị CĐT dòng ${i + 1}`} value={l.amountCdtText} onChange={(e) => updateLine(i, { amountCdtText: e.target.value })} />
                  </td>
                  <td className={cell}>
                    <Input inputMode="decimal" aria-label={`Giá trị nội bộ dòng ${i + 1}`} value={l.amountInternalText} onChange={(e) => updateLine(i, { amountInternalText: e.target.value })} />
                  </td>
                  <td className={cell}>
                    <select
                      className={selectClass} aria-label={`Kết luận dòng ${i + 1}`} value={l.result}
                      onChange={(e) => updateLine(i, { result: e.target.value as AcceptanceResult | "" })}
                    >
                      <option value="">—</option>
                      {ACCEPTANCE_RESULTS.map((r) => <option key={r} value={r}>{ACCEPTANCE_RESULT_LABELS[r]}</option>)}
                    </select>
                    {l.printedResult && <div className="text-xs text-muted-foreground">In: {l.printedResult}</div>}
                  </td>
                  <td className={cell}>
                    <Input inputMode="numeric" aria-label={`Số lỗi dòng ${i + 1}`} value={l.defectCountText} onChange={(e) => updateLine(i, { defectCountText: e.target.value })} />
                  </td>
                  <td className={cell}>
                    <Input aria-label={`Ghi chú dòng ${i + 1}`} value={l.note} maxLength={300} onChange={(e) => updateLine(i, { note: e.target.value })} />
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
      <div><Button type="button" variant="outline" size="sm" onClick={addLine}>Thêm dòng</Button></div>
      <p className="text-xs text-muted-foreground">
        Số gõ kiểu Việt Nam: dấu chấm ngăn nghìn, dấu phẩy thập phân (125.500.000). Giá trị nội bộ không in trên biên bản
        thì gõ theo giá giao khoán. Hạng mục chưa có: thêm ở Danh mục → Dự án (hạng mục của dự án) rồi tải lại trang (bản đang
        sửa sẽ mất).
      </p>

      {duplicates && duplicates.length > 0 && (
        <fieldset className="space-y-2 rounded-md border border-amber-300 p-3 text-sm">
          <legend className="px-1 font-medium">Có thể trùng — tick xác nhận từng trường hợp</legend>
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
                Dòng {d.lineIndexes.map((x) => x + 1).join(", ")} trùng nghiệm thu #{d.acceptanceId} ({d.source}): «{d.checkItem}», giá trị CĐT {d.amountCdt}.
              </span>
            </label>
          ))}
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={submit} disabled={pending || problems.length > 0}>
          Ghi {lines.length} dòng nghiệm thu
        </Button>
        {problems.length > 0 && <span className="text-sm text-muted-foreground">Cần {problems.join("; ")}.</span>}
      </div>
      {result && <p role="status" className={result.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{result.text}</p>}
    </fieldset>
  );
}
