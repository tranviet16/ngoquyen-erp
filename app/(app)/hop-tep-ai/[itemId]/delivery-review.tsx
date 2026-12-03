"use client";

/**
 * Trang duyệt phiếu giao hàng (hoặc bảng kê / biên bản đối chiếu nhiều ngày) AI đã đọc chi tiết. NCC và dự án chỉ đọc
 * (theo lựa chọn chủ đã xác nhận); người duyệt sửa ngày của chứng từ, số phiếu, người nhận và từng dòng: ngày ghi
 * dòng, gán vật tư trong danh mục, SL, ĐG, thành tiền (gõ kiểu Việt Nam). Dòng chưa có ngày, chưa gán vật tư, hay có
 * ĐVT in khác ĐVT danh mục mà chưa tick đã đổi số, chặn việc ghi — AI không tạo vật tư mới. MST in khác MST của NCC đã
 * chọn, và tổng các dòng khác tổng in cũng phải tick; dấu tick gắn với đúng câu cảnh báo đang hiện, sửa số làm câu đổi
 * thì phải tick lại. Thuế GTGT in trên tài liệu (hoặc chủ tự thêm) có thể ghi thành một dòng Thuế HĐ của công nợ NCC
 * (`delivery-vat-section.tsx`). Dòng không in đơn giá lẫn thành tiền được điền sẵn giá theo báo giá của NCC tại ngày
 * của dòng (nhãn "giá theo báo giá", sửa được; đổi vật tư / ngày thì tra lại, gõ giá thì thôi theo báo giá, có thành
 * tiền thì không điền) — ghi đúng giá đang hiện.
 * Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Bấm ghi: server kiểm trùng ở mọi nguồn; có trường hợp chưa tick thì không ghi gì và trả danh sách để tick
 * xác nhận từng trường hợp, rồi ghi lại.
 */

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { commitDeliverySlip } from "@/lib/hop-tep-ai/inbox-service";
import {
  formatPlain, isoToDmy, lineProblems, lineWarnings, parseLine, parseMoney, slipDateWarning, taxCodeMismatch, totalWarning, unitMismatch,
  vatProblems, type DraftLine,
} from "@/lib/hop-tep-ai/delivery-draft";
import { todayInVietnam } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import type { DeliveryDuplicate } from "@/lib/hop-tep-ai/delivery-duplicates";
import { applyQuotePrice } from "@/lib/hop-tep-ai/delivery-quote-prefill";
import type { DeliveryReviewModel } from "@/lib/hop-tep-ai/delivery-review-data";
import { DeliveryVatSection, type DeliveryVatState } from "./delivery-vat-section";

const cell = "px-2 py-1.5 align-top";

/** Trường của dòng quyết định cảnh báo trùng (sửa các trường khác giữ nguyên dấu tick). */
const DUPLICATE_FIELDS: readonly (keyof DraftLine)[] = ["date", "itemId", "qtyText"];

export function DeliveryReview({ model }: { model: DeliveryReviewModel }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [date, setDate] = useState(model.draft.date ?? "");
  const [slipNumber, setSlipNumber] = useState(model.draft.slipNumber);
  const [receiver, setReceiver] = useState(model.draft.receiverName);
  const [lines, setLines] = useState<DraftLine[]>(model.draft.lines);
  const [supplierChecked, setSupplierChecked] = useState(false);
  // Câu cảnh báo tổng đã tick: chỉ có hiệu lực khi câu đang hiện y hệt.
  const [totalAck, setTotalAck] = useState<string | null>(null);
  // Thuế GTGT: hiện khi tài liệu in thuế hoặc chủ bấm "Thêm thuế GTGT"; mặc định ghi khi số thuế in đọc được > 0.
  const [vatOpen, setVatOpen] = useState(model.draft.vat !== null);
  const [vat, setVat] = useState<DeliveryVatState>(() => {
    const amountText = model.draft.vat?.amountText ?? "";
    return { record: (parseMoney(amountText) ?? 0) > 0, amountText, invoiceNo: "" };
  });
  // Danh sách trùng gắn với bản đã gửi: đổi ngày, số phiếu, vật tư, SL hay việc ghi thuế thì danh sách cũ (và dấu tick)
  // hết hiệu lực.
  const [duplicates, setDuplicates] = useState<DeliveryDuplicate[] | null>(null);
  const [acks, setAcks] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const itemOptions = useMemo(
    () => model.items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.unit}) · ${i.code}` })),
    [model.items],
  );
  const itemById = useMemo(() => new Map(model.items.map((i) => [i.id, i])), [model.items]);
  const today = todayInVietnam();

  const invalidateDuplicates = () => {
    setDuplicates(null);
    setAcks(new Set());
  };
  const updateLine = (index: number, patch: Partial<DraftLine>) => {
    // Đổi vật tư thì phải xác nhận lại ĐVT. Gõ đơn giá thì thôi theo báo giá; đổi vật tư / ngày / thành tiền thì tra
    // lại giá báo giá (dòng có thành tiền không được điền giá báo giá — người duyệt tự gõ đơn giá).
    const next = {
      ...patch,
      ...("itemId" in patch ? { unitConfirmed: false } : {}),
      ...("unitPriceText" in patch ? { quotePrice: null } : {}),
    };
    const requote = "itemId" in patch || "date" in patch || "amountText" in patch;
    setLines((all) => all.map((l, i) => (i !== index ? l : requote ? applyQuotePrice({ ...l, ...next }, model.quotes) : { ...l, ...next })));
    if (DUPLICATE_FIELDS.some((f) => f in patch)) invalidateDuplicates();
  };
  const removeLine = (index: number) => {
    setLines((all) => all.filter((_, i) => i !== index));
    invalidateDuplicates();
  };
  // Ngày của chứng từ là ngày mặc định của các dòng chưa có ngày riêng: đổi ngày chứng từ thì các dòng đó đổi theo.
  const changeDate = (next: string) => {
    setDate(next);
    setLines((all) => all.map((l) => (l.followsSlipDate ? applyQuotePrice({ ...l, date: next }, model.quotes) : l)));
    invalidateDuplicates();
  };
  const changeVat = (patch: Partial<DeliveryVatState>) => {
    setVat((v) => ({ ...v, ...patch }));
    if ("record" in patch) invalidateDuplicates();
  };

  const mstMismatch = taxCodeMismatch(model.draft.printedSupplierTaxCode, model.supplier.taxCode);
  const dateWarning = date ? slipDateWarning(date, today) : null;
  const vatAmount = vatOpen ? parseMoney(vat.amountText) : null;
  const vatIssues = vatOpen && vat.record ? vatProblems(vat.amountText, vat.invoiceNo) : [];
  const problems: string[] = [];
  if (!date) problems.push("chọn ngày của phiếu");
  if (mstMismatch && !supplierChecked) problems.push("tick xác nhận phiếu đúng của NCC đã chọn");
  if (lines.length === 0) problems.push("phiếu cần ít nhất một dòng");
  lines.forEach((l, i) => {
    const p = lineProblems(l, itemById);
    if (p.length > 0) problems.push(`dòng ${i + 1}: ${p.join(", ")}`);
  });
  const sumWarning = totalWarning(lines, { subtotal: model.draft.printedSubtotal, total: model.draft.printedTotal, vat: vatAmount });
  if (sumWarning && totalAck !== sumWarning) problems.push("tick xác nhận tổng các dòng khác tổng in");
  if (vatIssues.length > 0) problems.push(`thuế GTGT: ${vatIssues.join(", ")}`);
  const unacked = (duplicates ?? []).filter((d) => !acks.has(d.key));
  if (unacked.length > 0) problems.push("tick xác nhận từng trường hợp trùng");
  const duplicateLines = new Set((duplicates ?? []).flatMap((d) => d.lineIndexes));

  function submit() {
    if (problems.length > 0) return;
    const payload = {
      date,
      slipNumber: slipNumber.trim() || null,
      receiverName: receiver.trim() || null,
      lines: lines.map((l) => {
        const p = parseLine(l);
        return { date: l.date, itemId: l.itemId!, qty: p.qty!, unitPrice: p.unitPrice, totalAmount: p.amount, note: l.note.trim() || null };
      }),
      vat: vatOpen && vat.record ? { amount: parseMoney(vat.amountText)!, invoiceNo: vat.invoiceNo.trim() } : null,
      acks: [...acks],
    };
    start(async () => {
      const res = await commitDeliverySlip(model.itemId, payload);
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
      const vatText = res.vatTransactionId !== null ? " và một dòng Thuế HĐ vào công nợ NCC" : "";
      setResult({ ok: true, text: `Đã ghi ${res.deliveryIds.length} dòng vào sổ phiếu ngày${vatText}.` });
      router.refresh();
    });
  }

  return (
    <fieldset disabled={pending} className="space-y-4 rounded-lg border p-4">
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <p>NCC: <span className="font-medium">{model.supplier.name}</span>{model.supplier.taxCode && <> · MST {model.supplier.taxCode}</>}</p>
          {(model.draft.printedSupplierName || model.draft.printedSupplierTaxCode) && (
            <p className="text-xs text-muted-foreground">
              Bên giao in trên phiếu: {model.draft.printedSupplierName ?? "—"}{model.draft.printedSupplierTaxCode && <> · MST {model.draft.printedSupplierTaxCode}</>}
            </p>
          )}
          {mstMismatch && (
            <label className="mt-1 flex items-start gap-2 text-amber-800">
              <input type="checkbox" className="mt-0.5" checked={supplierChecked} onChange={(e) => setSupplierChecked(e.target.checked)} />
              <span>MST in trên phiếu khác MST của NCC đã chọn. Tôi đã kiểm: phiếu này đúng của NCC đã chọn (nếu sai NCC, bấm Bỏ tệp rồi tải lại).</span>
            </label>
          )}
        </div>
        <p>Dự án: <span className="font-medium">{model.project.code} — {model.project.name}</span></p>
        <label className="space-y-1">
          <span className="font-medium">Ngày của phiếu</span>
          <Input type="date" value={date} onChange={(e) => changeDate(e.target.value)} />
          <span className="block text-xs text-muted-foreground">
            Ngày của chứng từ: ngày ghi thuế GTGT và ngày mặc định của các dòng không in ngày riêng.
          </span>
          {model.draft.dateText && model.draft.dateText !== date && (
            <span className="block text-xs text-muted-foreground">Ngày in: {model.draft.dateText}</span>
          )}
          {dateWarning && <span className="block text-xs text-amber-800">{dateWarning}</span>}
        </label>
        <label className="space-y-1">
          <span className="font-medium">Số phiếu</span>
          <Input value={slipNumber} maxLength={60} onChange={(e) => { setSlipNumber(e.target.value); invalidateDuplicates(); }} />
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className="font-medium">Người nhận hàng (ghi vào cột CB vật tư)</span>
          <Input value={receiver} maxLength={120} onChange={(e) => setReceiver(e.target.value)} />
        </label>
      </div>

      {model.draft.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800">
          {model.draft.warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}
      {sumWarning && (
        <label className="flex items-start gap-2 text-sm text-amber-800">
          <input type="checkbox" className="mt-0.5" checked={totalAck === sumWarning} onChange={(e) => setTotalAck(e.target.checked ? sumWarning : null)} />
          <span>{sumWarning}. Tôi đã kiểm với phiếu: ghi theo các dòng như trên.</span>
        </label>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1060px] text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className={cell}>#</th>
              <th className={`${cell} w-40`}>Ngày</th>
              <th className={cell}>Như in</th>
              <th className={`${cell} w-72`}>Vật tư trong danh mục</th>
              <th className={`${cell} w-28`}>SL</th>
              <th className={`${cell} w-32`}>Đơn giá</th>
              <th className={`${cell} w-36`}>Thành tiền</th>
              <th className={cell}>Ghi chú</th>
              <th className={cell} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const item = l.itemId !== null ? itemById.get(l.itemId) : undefined;
              const lineIssues = lineProblems(l, itemById);
              const warnings = lineWarnings(l);
              const qty = parseLine(l).qty;
              const lineDateWarning = l.date ? slipDateWarning(l.date, today, "dòng") : null;
              return (
                <tr key={i} className={duplicateLines.has(i) ? "border-b bg-amber-50 dark:bg-amber-950/30" : "border-b"}>
                  <td className={cell}>{i + 1}</td>
                  <td className={cell}>
                    <Input
                      type="date" aria-label={`Ngày dòng ${i + 1}`} value={l.date}
                      onChange={(e) => updateLine(i, { date: e.target.value, followsSlipDate: false })}
                    />
                    {l.dateText && <span className="block text-xs text-muted-foreground">In: {l.dateText}</span>}
                    {lineDateWarning && <span className="block text-xs text-amber-800">{lineDateWarning}</span>}
                  </td>
                  <td className={cell}>
                    <div>{l.printedName}</div>
                    {l.printedUnit && <div className="text-xs text-muted-foreground">ĐVT in: {l.printedUnit}</div>}
                  </td>
                  <td className={cell}>
                    <SearchableSelect
                      name={`delivery-item-${i}`} aria-label={`Vật tư dòng ${i + 1}`}
                      options={itemOptions} value={l.itemId !== null ? String(l.itemId) : ""}
                      onChange={(v) => updateLine(i, { itemId: v ? Number(v) : null })}
                      placeholder="Tìm vật tư…"
                    />
                    {unitMismatch(l.printedUnit, item) && (
                      <label className="mt-1 flex items-start gap-1.5 text-xs text-amber-800">
                        <input type="checkbox" className="mt-0.5" checked={l.unitConfirmed} onChange={(e) => updateLine(i, { unitConfirmed: e.target.checked })} />
                        <span>Đã đổi SL / ĐG về «{item!.unit}»</span>
                      </label>
                    )}
                    {(lineIssues.length > 0 || warnings.length > 0) && (
                      <div className="mt-1 space-y-0.5 text-xs">
                        {lineIssues.map((p) => <div key={p} className="text-destructive">{p}</div>)}
                        {warnings.map((w) => <div key={w} className="text-amber-800">{w}</div>)}
                      </div>
                    )}
                  </td>
                  <td className={cell}>
                    <Input inputMode="decimal" aria-label={`Số lượng dòng ${i + 1}`} value={l.qtyText} onChange={(e) => updateLine(i, { qtyText: e.target.value })} />
                    {qty !== null && !Number.isNaN(qty) && (
                      <span className="text-xs text-muted-foreground">= {formatPlain(qty)}{item && ` ${item.unit}`}</span>
                    )}
                  </td>
                  <td className={cell}>
                    <Input inputMode="decimal" aria-label={`Đơn giá dòng ${i + 1}`} value={l.unitPriceText} onChange={(e) => updateLine(i, { unitPriceText: e.target.value })} />
                    {l.quotePrice && (
                      <span className="block text-xs text-muted-foreground">giá theo báo giá từ {isoToDmy(l.quotePrice.effectiveFrom)}</span>
                    )}
                  </td>
                  <td className={cell}>
                    <Input inputMode="decimal" aria-label={`Thành tiền dòng ${i + 1}`} value={l.amountText} onChange={(e) => updateLine(i, { amountText: e.target.value })} />
                  </td>
                  <td className={cell}>
                    <Input aria-label={`Ghi chú dòng ${i + 1}`} value={l.note} maxLength={200} onChange={(e) => updateLine(i, { note: e.target.value })} />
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
      <p className="text-xs text-muted-foreground">
        Mỗi dòng được ghi vào ngày ở cột Ngày: ô ngày in để trống thì lấy ngày của dòng trên, rồi ngày của phiếu. Số gõ kiểu
        Việt Nam: dấu chấm ngăn nghìn, dấu phẩy thập phân (1.250.000; 12,5). Dòng được ghi theo ĐVT của danh mục, và đơn giá
        mới thành báo giá tự tạo — ĐVT in khác thì đổi SL / ĐG cho khớp trước khi tick. Dòng không in đơn giá lẫn thành
        tiền được điền sẵn đơn giá theo báo giá của NCC ở ngày của dòng (sửa được; xóa trống nếu muốn để phiếu chờ giá). Vật tư chưa có trong danh mục: thêm
        ở <Link href="/master-data/items" className="underline" target="_blank">danh mục vật tư</Link> rồi tải lại trang (bản
        đang sửa sẽ mất).
      </p>

      {vatOpen ? (
        <DeliveryVatSection
          printedRate={model.draft.vat?.rateText || null} docDate={date} value={vat} onChange={changeVat} problems={vatIssues}
        />
      ) : (
        <Button
          type="button" variant="outline" size="sm"
          onClick={() => { setVatOpen(true); changeVat({ record: true }); }}
        >
          Thêm thuế GTGT
        </Button>
      )}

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
              <span>{duplicateText(d, itemById)}</span>
            </label>
          ))}
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={submit} disabled={pending || problems.length > 0}>
          Ghi {lines.length} dòng vào sổ phiếu ngày{vatOpen && vat.record && " và thuế GTGT"}
        </Button>
        {problems.length > 0 && <span className="text-sm text-muted-foreground">Cần {problems.join("; ")}.</span>}
      </div>
      {result && <p role="status" className={result.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{result.text}</p>}
    </fieldset>
  );
}

function duplicateText(d: DeliveryDuplicate, items: Map<number, { name: string }>): string {
  const on = d.date ? ` ngày ${isoToDmy(d.date)}` : "";
  if (d.kind === "slip") {
    return `Mục hộp tệp #${d.targetId} («${d.source}») đã ghi phiếu cùng số, NCC và dự án${d.date ? ` (ngày ${isoToDmy(d.date)})` : ""}.`;
  }
  if (d.kind === "vat") {
    const amount = d.amount !== null ? `, ${formatPlain(Number(d.amount))} đ` : "";
    return `Công nợ NCC đã có dòng Thuế HĐ #${d.targetId}${on} (số hóa đơn «${d.source || "—"}»${amount}) trong cùng tháng với chứng từ. `
      + "Chỉ tick khi chắc chắn đây là khoản thuế khác; nếu là cùng khoản thuế, bỏ chọn ghi thuế GTGT.";
  }
  const name = d.itemId !== null ? items.get(d.itemId)?.name ?? `vật tư #${d.itemId}` : "—";
  const at = d.lineIndexes.map((i) => i + 1).join(", ");
  return `Dòng ${at} trùng phiếu ngày #${d.targetId} (${d.source}): ${name}, SL ${d.qty}${on}. `
    + "Nếu đây là cùng lần giao đã nhập, bấm Bỏ dòng này; chỉ tick khi chắc chắn là lần giao khác.";
}
