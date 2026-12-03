"use client";

/**
 * Trang duyệt báo giá NCC AI đã đọc chi tiết. NCC chỉ đọc (theo lựa chọn chủ đã xác nhận); chủ chọn ngày hiệu lực,
 * cách hiểu giá in — "đã gồm VAT" kèm thuế suất 0 / 5 / 8 / 10 %, hoặc "chưa gồm VAT" — và từng dòng: ghi hay không,
 * giá ghi (giá trước VAT, sau chiết khấu, tính sẵn, sửa được, đồng nguyên) và vật tư có sẵn hoặc "Tạo vật tư mới"
 * (`price-quote-line-row.tsx`). Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Bấm ghi: server kiểm báo giá đang có cùng NCC × vật tư × ngày hiệu lực (cùng ngày thì giá ghi sau lặng lẽ thắng); có
 * trường hợp chưa tick thì không ghi gì và trả danh sách để tick xác nhận từng trường hợp, rồi ghi lại.
 */

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { commitPriceQuote } from "@/lib/hop-tep-ai/inbox-service";
import { formatPlain, isoToDmy, slipDateWarning, taxCodeMismatch } from "@/lib/hop-tep-ai/delivery-draft";
import { todayInVietnam } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import {
  QUOTE_VAT_RATES, quoteLineProblems, quotePriceValue, quoteTotalWarning, repeatedItemProblems,
  type QuoteDraftLine, type QuoteVatChoice, type QuoteVatRate,
} from "@/lib/hop-tep-ai/price-quote-draft";
import type { QuoteDuplicate } from "@/lib/hop-tep-ai/price-quote-duplicates";
import type { PriceQuoteReviewModel } from "@/lib/hop-tep-ai/price-quote-review-data";
import { PriceQuoteLineRow } from "./price-quote-line-row";

const cell = "px-2 py-1.5 align-top";
type VatMode = "" | "included" | "excluded";
const VAT_READ_LABELS = { yes: "giá đã gồm VAT", no: "giá chưa gồm VAT", unknown: "không ghi rõ VAT" } as const;

export function PriceQuoteReview({ model }: { model: PriceQuoteReviewModel }) {
  const { draft } = model;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [effectiveFrom, setEffectiveFrom] = useState(draft.effectiveDate ?? "");
  const [vatMode, setVatMode] = useState<VatMode>(draft.vatIncluded === "yes" ? "included" : draft.vatIncluded === "no" ? "excluded" : "");
  const [vatRate, setVatRate] = useState(draft.vatRate !== null ? String(draft.vatRate) : "");
  const [lines, setLines] = useState<QuoteDraftLine[]>(draft.lines);
  // Danh sách báo giá cùng ngày gắn với bản đã gửi: đổi ngày, vật tư hay dòng ghi thì danh sách cũ (và dấu tick) hết hiệu lực.
  const [duplicates, setDuplicates] = useState<QuoteDuplicate[] | null>(null);
  const [acks, setAcks] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const itemOptions = useMemo(
    () => model.items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.unit}) · ${i.code}` })),
    [model.items],
  );
  const itemById = useMemo(() => new Map(model.items.map((i) => [i.id, i])), [model.items]);

  const vat: QuoteVatChoice | null = vatMode === "excluded" ? { included: false }
    : vatMode === "included" && vatRate !== "" ? { included: true, rate: Number(vatRate) as QuoteVatRate } : null;

  const invalidateDuplicates = () => {
    setDuplicates(null);
    setAcks(new Set());
  };
  const updateLine = (index: number, patch: Partial<QuoteDraftLine>) => {
    // Đổi vật tư thì phải xác nhận lại ĐVT.
    const next = "item" in patch ? { unitConfirmed: false, ...patch } : patch;
    setLines((all) => all.map((l) => (l.index === index ? { ...l, ...next } : l)));
    if ("item" in patch || "include" in patch) invalidateDuplicates();
  };
  const includeAll = (include: boolean) => {
    setLines((all) => all.map((l) => ({ ...l, include })));
    invalidateDuplicates();
  };

  const included = lines.filter((l) => l.include);
  // Ô ở đầu cột Vật tư: tick = mọi dòng đang ghi mà chưa chọn vật tư thành "Tạo vật tư mới"; bỏ tick = mọi dòng đang
  // "Tạo vật tư mới" về chưa chọn. Dòng có vật tư giống tên không bao giờ tự thành tạo mới.
  const unchosen = included.filter((l) => l.item.mode === "existing" && l.item.itemId === null);
  const creating = included.filter((l) => l.item.mode === "new");
  const setNewForUnchosen = (create: boolean) => {
    const targets = new Set((create ? unchosen : creating).map((l) => l.index));
    setLines((all) => all.map((l) => (!targets.has(l.index) ? l : {
      ...l, unitConfirmed: false,
      item: create ? { mode: "new", name: l.printedName, unit: l.printedUnit } : { mode: "existing", itemId: null },
    })));
    invalidateDuplicates();
  };
  const problems: string[] = [];
  if (!effectiveFrom) problems.push("chọn ngày hiệu lực");
  if (vatMode === "") problems.push("chọn giá in đã gồm VAT hay chưa");
  else if (vatMode === "included" && vatRate === "") problems.push("chọn thuế suất VAT");
  if (included.length === 0) problems.push("tick ít nhất một dòng để ghi");
  for (const l of included) {
    const p = quoteLineProblems(l, vat, itemById);
    if (p.length > 0) problems.push(`dòng ${l.index + 1}: ${p.join(", ")}`);
  }
  problems.push(...repeatedItemProblems(included));
  if ((duplicates ?? []).some((d) => !acks.has(d.key))) problems.push("tick xác nhận từng báo giá cùng ngày");
  const duplicateLines = new Set((duplicates ?? []).flatMap((d) => d.lineIndexes));

  // Cảnh báo của bản nháp (gồm cảnh báo Excel bị cắt do server thêm) và các phép kiểm trên bản đang sửa — không chặn ghi.
  const warnings = [...draft.warnings];
  if (taxCodeMismatch(draft.printedSupplierTaxCode, model.supplier.taxCode)) {
    warnings.push("MST in trên báo giá khác MST của NCC đã chọn — kiểm lại NCC (chọn nhầm thì bỏ tệp rồi tải lên lại).");
  }
  const totalWarning = quoteTotalWarning(lines, draft.printedTotal);
  if (totalWarning) warnings.push(`${totalWarning}.`);
  const dateWarning = effectiveFrom ? slipDateWarning(effectiveFrom, todayInVietnam(), "báo giá") : null;

  function submit() {
    if (problems.length > 0 || !vat) return;
    const payload = {
      effectiveFrom,
      vat,
      lines: included.map((l) => ({
        lineIndex: l.index,
        unitPrice: String(quotePriceValue(l, vat)),
        item: l.item.mode === "existing"
          ? { mode: "existing" as const, itemId: l.item.itemId, unitConfirmed: l.unitConfirmed }
          : { mode: "new" as const, name: l.item.name.trim(), unit: l.item.unit.trim() },
      })),
      acks: [...acks],
    };
    start(async () => {
      const res = await commitPriceQuote(model.itemId, payload);
      if (!res.ok) {
        setResult({ ok: false, text: res.message });
        return;
      }
      if (!res.committed) {
        setDuplicates(res.duplicates);
        setAcks((prev) => new Set(res.duplicates.map((d) => d.key).filter((k) => prev.has(k))));
        setResult({ ok: false, text: `Có ${res.duplicates.length} báo giá cùng ngày hiệu lực — xem lại, tick xác nhận từng trường hợp rồi ghi lại.` });
        return;
      }
      const created = res.createdItemIds.length > 0 ? ` và tạo ${res.createdItemIds.length} vật tư mới` : "";
      setResult({ ok: true, text: `Đã ghi ${res.quoteIds.length} giá vào Báo giá của NCC${created}.` });
      router.refresh();
    });
  }

  return (
    <fieldset disabled={pending} className="space-y-4 rounded-lg border p-4">
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <p>NCC: <span className="font-medium">{model.supplier.name}</span>{model.supplier.taxCode && <> · MST {model.supplier.taxCode}</>}</p>
          {(draft.printedSupplierName || draft.printedSupplierTaxCode) && (
            <p className="text-xs text-muted-foreground">
              Bên báo giá in trên tài liệu: {draft.printedSupplierName ?? "—"}{draft.printedSupplierTaxCode && <> · MST {draft.printedSupplierTaxCode}</>}
            </p>
          )}
          {draft.quoteNumber && <p className="text-xs text-muted-foreground">Số báo giá: {draft.quoteNumber}</p>}
        </div>
        <label className="space-y-1">
          <span className="font-medium">Ngày hiệu lực</span>
          <Input type="date" value={effectiveFrom} onChange={(e) => { setEffectiveFrom(e.target.value); invalidateDuplicates(); }} />
          <span className="block text-xs text-muted-foreground">Giá mới được tự điền cho phiếu ngày của NCC từ ngày này.</span>
          {draft.dateText && <span className="block text-xs text-muted-foreground">Ngày in: {draft.dateText}</span>}
          {dateWarning && <span className="block text-xs text-amber-800">{dateWarning}</span>}
        </label>
        <fieldset className="space-y-1 sm:col-span-2">
          <legend className="font-medium">Giá in trên báo giá</legend>
          <p className="text-xs text-muted-foreground">
            AI đọc: {VAT_READ_LABELS[draft.vatIncluded]}{draft.printedVatRate && <> · thuế suất in {draft.printedVatRate}</>}.
            Báo giá ghi giá <span className="font-medium">trước VAT, sau chiết khấu</span>: giá in × (1 − %CK) ÷ (1 + VAT%) — phiếu ngày
            lưu giá trước VAT nên giá đã gồm VAT sẽ bị tính thuế hai lần.
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-2">
              <input type="radio" name="quote-vat" checked={vatMode === "included"} onChange={() => setVatMode("included")} />
              Giá in đã gồm VAT
            </label>
            {vatMode === "included" && (
              <select
                aria-label="Thuế suất VAT" className="rounded-md border bg-background px-2 py-1"
                value={vatRate} onChange={(e) => setVatRate(e.target.value)}
              >
                <option value="">— chọn thuế suất —</option>
                {QUOTE_VAT_RATES.map((r) => <option key={r} value={String(r)}>{r}%</option>)}
              </select>
            )}
            <label className="flex items-center gap-2">
              <input type="radio" name="quote-vat" checked={vatMode === "excluded"} onChange={() => setVatMode("excluded")} />
              Giá in chưa gồm VAT
            </label>
          </div>
        </fieldset>
      </div>

      {warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800">
          {warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}
      {draft.printedTotal !== null && <p className="text-sm text-muted-foreground">Tổng in trên báo giá: {formatPlain(draft.printedTotal)}</p>}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1180px] text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className={cell}>
                <input type="checkbox" aria-label="Ghi mọi dòng" checked={lines.every((l) => l.include)} onChange={(e) => includeAll(e.target.checked)} />
              </th>
              <th className={cell}>#</th>
              <th className={cell}>Như in</th>
              <th className={cell}>ĐVT</th>
              <th className={`${cell} text-right`}>SL</th>
              <th className={`${cell} text-right`}>Giá in</th>
              <th className={`${cell} text-right`}>%CK</th>
              <th className={`${cell} w-36`}>Giá ghi (trước VAT)</th>
              <th className={`${cell} w-80`}>
                <div>Vật tư</div>
                {(unchosen.length > 0 || creating.length > 0) && (
                  <label className="mt-0.5 flex items-center gap-1.5 text-xs font-normal">
                    <input
                      type="checkbox" checked={unchosen.length === 0 && creating.length > 0}
                      onChange={(e) => setNewForUnchosen(e.target.checked)}
                    />
                    <span>Tạo vật tư mới cho dòng chưa chọn{unchosen.length > 0 ? ` (${unchosen.length})` : ""}</span>
                  </label>
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <PriceQuoteLineRow
                key={l.index} line={l} vat={vat} itemOptions={itemOptions} itemById={itemById} duplicate={duplicateLines.has(l.index)}
                onChange={(patch) => updateLine(l.index, patch)}
              />
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Bỏ tick ở cột đầu để không ghi dòng đó. Giá ghi gõ kiểu Việt Nam, đồng nguyên (72.242). Dòng có vật tư giống tên trong
        danh mục để trống cho bạn chọn (nút «Giống tên»); dòng không có vật tư nào giống tên tick sẵn <span className="font-medium">Tạo
        vật tư mới</span> (tên và ĐVT lấy từ báo giá, sửa được) — vật tư mới có mã VTBG-…, xem ở <Link href="/master-data/items"
        className="underline" target="_blank">danh mục vật tư</Link>. Vật tư có sẵn khác ĐVT in: đổi giá ghi về ĐVT danh mục rồi tick xác nhận.
      </p>

      {duplicates && duplicates.length > 0 && (
        <fieldset className="space-y-2 rounded-md border border-amber-300 p-3 text-sm">
          <legend className="px-1 font-medium">Đã có báo giá cùng ngày hiệu lực — tick xác nhận từng trường hợp</legend>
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
              <span>{duplicateText(d, effectiveFrom, itemById)}</span>
            </label>
          ))}
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={submit} disabled={pending || problems.length > 0}>
          Ghi vào Báo giá ({included.length} dòng)
        </Button>
        {problems.length > 0 && <span className="text-sm text-muted-foreground">Cần {problems.join("; ")}.</span>}
      </div>
      {result && <p role="status" className={result.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{result.text}</p>}
    </fieldset>
  );
}

function duplicateText(d: QuoteDuplicate, effectiveFrom: string, items: ReadonlyMap<number, { name: string }>): string {
  const at = d.lineIndexes.map((i) => i + 1).join(", ");
  const name = items.get(d.itemId)?.name ?? `vật tư #${d.itemId}`;
  const on = effectiveFrom ? ` ngày ${isoToDmy(effectiveFrom)}` : "";
  return `Dòng ${at}: NCC đã có báo giá #${d.quoteId} cho «${name}» hiệu lực cùng${on}, giá ${formatPlain(Number(d.unitPrice))}`
    + `${d.note ? ` («${d.note}»)` : ""}. Ghi thêm thì giá mới thay giá đó từ ngày này — chỉ tick khi đúng là giá mới.`;
}
