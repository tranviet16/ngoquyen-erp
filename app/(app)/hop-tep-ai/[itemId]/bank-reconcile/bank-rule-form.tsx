"use client";

/**
 * Form thêm quy tắc diễn giải. Bắt buộc "Xem trước" trước "Lưu": server chạy quy tắc mới (đặt cuối danh sách) trên mọi
 * tệp sổ ngân hàng đang mở và trả số dòng bị bắt, trạng thái trước → sau; "Lưu" chỉ bật khi form chưa đổi từ lần xem
 * trước, và server kiểm lại mã xem trước. Nút "Thêm quy tắc" ở các bảng điền sẵn diễn giải vào form.
 */

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { createBankRule, previewBankRule } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { STATUS_LABELS } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-explain";
import type { RulePreview } from "@/lib/hop-tep-ai/bank-reconcile/rule-service";
import { formatNumber } from "@/lib/utils/format";

const RULE_PREFILL_EVENT = "bank-rule-prefill";
const RULE_FORM_ID = "bank-rule-form";
const MAX_PROJECTS = 5;

/** Nút "Thêm quy tắc" cạnh một dòng: điền diễn giải vào form quy tắc rồi cuộn tới form. */
export function AddRuleButton({ desc }: { desc: string }) {
  return (
    <button
      type="button"
      className="whitespace-nowrap text-xs text-primary hover:underline"
      onClick={() => {
        window.dispatchEvent(new CustomEvent<string>(RULE_PREFILL_EVENT, { detail: desc }));
        document.getElementById(RULE_FORM_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }}
    >
      Thêm quy tắc
    </button>
  );
}

const lines = (text: string) => text.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);

function PhraseBox({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="space-y-1">
      <span className="font-medium">{label}</span>
      <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={3} className="block w-full rounded-md border bg-background px-2 py-1" />
      <span className="block text-xs text-muted-foreground">{hint}</span>
    </label>
  );
}

function PreviewTable({ preview, itemId }: { preview: RulePreview; itemId: number }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">
        Cụm sau khi chuẩn hóa: «{preview.rule.anyPhrases.join("», «")}»
        {preview.rule.allPhrases.length > 0 && <> · thêm «{preview.rule.allPhrases.join("», «")}»</>}
        {preview.rule.excludePhrases.length > 0 && <> · trừ «{preview.rule.excludePhrases.join("», «")}»</>}
      </p>
      <table className="w-full text-xs">
        <thead><tr className="border-b text-left"><th className="px-2 py-1">Tệp sổ ngân hàng</th><th className="px-2 py-1 text-right">Dòng bắt</th><th className="px-2 py-1 text-right">Tổng tiền</th><th className="px-2 py-1">Chuyển nhóm</th><th className="px-2 py-1 text-right">Dòng khác đổi</th></tr></thead>
        <tbody>
          {preview.files.map((f) => (
            <tr key={f.itemId} className="border-b align-top">
              <td className="px-2 py-1">{f.filename}{f.itemId === itemId && " (tệp này)"}</td>
              {f.stale ? (
                <td colSpan={4} className="px-2 py-1 text-amber-800">Bản đọc cũ — mở tệp đó và bấm «Đọc lại tệp» để tính.</td>
              ) : (
                <>
                  <td className="px-2 py-1 text-right tabular-nums">{f.caught}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{formatNumber(f.amount)}</td>
                  <td className="px-2 py-1">
                    {f.transitions.length === 0 ? "—" : f.transitions.map((t) => (
                      <div key={`${t.from}>${t.to}`}>{STATUS_LABELS[t.from]} → {STATUS_LABELS[t.to]}: {t.count} dòng, {formatNumber(t.amount)}</div>
                    ))}
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">{f.otherChanged}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BankRuleForm({ itemId, projects }: { itemId: number; projects: readonly SearchableOption[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [anyText, setAnyText] = useState("");
  const [allText, setAllText] = useState("");
  const [excludeText, setExcludeText] = useState("");
  const [outcome, setOutcome] = useState<"project" | "out_of_scope">("project");
  const [picked, setPicked] = useState<{ projectId: number; related: boolean }[]>([]);
  const [choice, setChoice] = useState("");
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [sample, setSample] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ key: string; data: RulePreview } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const onPrefill = (e: Event) => {
      const desc = (e as CustomEvent<string>).detail;
      setSample(desc);
      setAnyText(desc.slice(0, 60));
      setMessage(null);
    };
    window.addEventListener(RULE_PREFILL_EVENT, onPrefill);
    return () => window.removeEventListener(RULE_PREFILL_EVENT, onPrefill);
  }, []);

  const input = useMemo(() => ({
    anyPhrases: lines(anyText), allPhrases: lines(allText), excludePhrases: lines(excludeText), outcome,
    label: outcome === "out_of_scope" ? label : null, note: note.trim() || null,
    projects: outcome === "project" ? picked : [],
  }), [anyText, allText, excludeText, outcome, label, note, picked]);
  const key = JSON.stringify(input);
  const fresh = preview !== null && preview.key === key;
  const labelOf = new Map(projects.map((p) => [p.value, p.label]));

  const addProject = () => {
    const id = Number(choice);
    if (!Number.isInteger(id) || id <= 0 || picked.some((p) => p.projectId === id) || picked.length >= MAX_PROJECTS) return;
    setPicked([...picked, { projectId: id, related: false }]);
    setChoice("");
  };

  const runPreview = () => start(async () => {
    const res = await previewBankRule(input);
    if (!res.ok) {
      setPreview(null);
      setMessage({ ok: false, text: res.message });
      return;
    }
    setPreview({ key, data: res.preview });
    setMessage(null);
  });

  const save = () => start(async () => {
    if (!preview) return;
    const res = await createBankRule(itemId, input, preview.data.previewToken);
    if (!res.ok) {
      setMessage({ ok: false, text: res.message });
      return;
    }
    setAnyText("");
    setAllText("");
    setExcludeText("");
    setPicked([]);
    setLabel("");
    setNote("");
    setSample(null);
    setPreview(null);
    setMessage({ ok: true, text: "Đã lưu quy tắc — báo cáo đã tính lại." });
    router.refresh();
  });

  return (
    <fieldset id={RULE_FORM_ID} disabled={pending} className="scroll-mt-4 space-y-3 rounded-lg border p-4 text-sm">
      <legend className="px-1 font-semibold">Thêm quy tắc</legend>
      {sample && <p className="text-xs text-muted-foreground">Diễn giải mẫu: “{sample}” — rút gọn còn cụm đặc trưng (2–60 ký tự).</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <PhraseBox label="Chứa một trong" hint="Mỗi dòng một cụm, tối đa 5." value={anyText} onChange={setAnyText} />
        <PhraseBox label="Chứa thêm (bắt buộc)" hint="Mỗi dòng một cụm, tối đa 3; để trống nếu không cần." value={allText} onChange={setAllText} />
        <PhraseBox label="Không chứa" hint="Mỗi dòng một cụm, tối đa 3." value={excludeText} onChange={setExcludeText} />
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="inline-flex items-center gap-1"><input type="radio" checked={outcome === "project"} onChange={() => setOutcome("project")} /> Trả NCC cho công trình</label>
        <label className="inline-flex items-center gap-1"><input type="radio" checked={outcome === "out_of_scope"} onChange={() => setOutcome("out_of_scope")} /> Ngoài phạm vi đối chiếu</label>
      </div>
      {outcome === "project" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <SearchableSelect name="bank-rule-project" options={projects} value={choice} onChange={setChoice} placeholder="Chọn dự án (mọi trạng thái)" className="min-w-72" aria-label="Dự án" />
            <Button type="button" variant="outline" onClick={addProject} disabled={!choice || picked.length >= MAX_PROJECTS}>Thêm dự án</Button>
          </div>
          {picked.length > 0 && (
            <ul className="space-y-1">
              {picked.map((p) => (
                <li key={p.projectId} className="flex flex-wrap items-center gap-3">
                  <span>{labelOf.get(String(p.projectId)) ?? `Dự án #${p.projectId}`}</span>
                  <label className="inline-flex items-center gap-1 text-xs">
                    <input type="checkbox" checked={p.related} onChange={(e) => setPicked(picked.map((x) => (x.projectId === p.projectId ? { ...x, related: e.target.checked } : x)))} />
                    cùng họ (chỉ để khớp chéo, không phải công trình chính)
                  </label>
                  <button type="button" className="text-xs text-destructive hover:underline" onClick={() => setPicked(picked.filter((x) => x.projectId !== p.projectId))}>Bỏ</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <label className="block space-y-1">
          <span className="font-medium">Nhãn nhóm</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="vd. Chi phí công ty" className="block w-full max-w-sm rounded-md border bg-background px-2 py-1" />
          <span className="block text-xs text-muted-foreground">Cụm của quy tắc ngoài phạm vi phải dài ít nhất 4 ký tự, để không che khoản trả NCC thật.</span>
        </label>
      )}
      <label className="block space-y-1">
        <span className="font-medium">Ghi chú</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className="block w-full max-w-xl rounded-md border bg-background px-2 py-1" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" onClick={runPreview}>Xem trước</Button>
        <Button type="button" onClick={save} disabled={!fresh}>Lưu quy tắc</Button>
        {!fresh && preview && <span className="text-xs text-amber-800">Form đã đổi sau lần xem trước — xem trước lại.</span>}
        {message && <span role="status" className={message.ok ? "text-emerald-700" : "text-destructive"}>{message.text}</span>}
      </div>
      {preview && <PreviewTable preview={preview.data} itemId={itemId} />}
    </fieldset>
  );
}
