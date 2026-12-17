"use client";

/**
 * Bảng 1 của khu gán: nội dung chuyển khoản → công trình. Mỗi dòng là một cụm từ trong diễn giải và mọi UNC có cụm đó.
 * Công trình đề xuất chỉ được điền sẵn, không tick; chủ tick → "Xem trước" → "Lưu" thì mới thành quy tắc diễn giải
 * (dùng chung mọi tệp). Lưu bằng cùng đường với form thêm quy tắc, nên server kiểm lại mã xem trước.
 */

import { Fragment, useDeferredValue, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { createBankRules, previewBankRules } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import {
  BANK_RULES_ANCHOR, contentRuleInputsOf, OUT_OF_SCOPE_PICK, projectPickOf, type ContentGroup, type ContentGroups,
} from "@/lib/hop-tep-ai/bank-reconcile/content-groups";
import type { RulePreview } from "@/lib/hop-tep-ai/bank-reconcile/rule-service";
import { normalizeRecordName } from "@/lib/master-data/name-match";
import { formatNumber } from "@/lib/utils/format";
import { anyMatches, DescToggle, hiddenTicksText, HINT, MappingActionBar, MappingFilter, NUM, TD, TH, TickBox, UncList } from "./bank-mapping-parts";
import { AddRuleButton } from "./bank-rule-form";
import { RulePreviewTable } from "./bank-rule-preview-table";
import { useMappingChoices, type Choice } from "./use-mapping-choices";

const COLUMNS = 5;
const quoted = (list: readonly string[], join: string) => list.map((p) => `«${p}»`).join(join);

function PhraseText({ group }: { group: ContentGroup }) {
  if (group.anyPhrases.length === 0) return <span className={HINT}>(diễn giải không nói công trình nào)</span>;
  return (
    <span>
      <span className="font-medium">{quoted(group.anyPhrases, " hoặc ")}</span>
      {group.allPhrases.length > 0 && <> và <span className="font-medium">{quoted(group.allPhrases, " và ")}</span></>}
      {group.excludePhrases.length > 0 && <span className="text-muted-foreground"> · không có {quoted(group.excludePhrases, ", ")}</span>}
    </span>
  );
}

function ProjectCell({ group, choice, savedLabel, options, compositeLabel, related, onChange }: {
  group: ContentGroup; choice: Choice; savedLabel: string; options: readonly SearchableOption[]; compositeLabel: string | null;
  /** Mã dự án cùng họ sẽ ghi kèm quy tắc: UNC ghi nhầm sang dự án đó trong sổ vẫn được nhận ra. */
  related: string[];
  onChange: (next: Partial<Choice>) => void;
}) {
  if (group.kind === "saved") return <span>{savedLabel} <span className="text-muted-foreground">(đã lưu)</span></span>;
  // Cụm mà diễn giải không nói rõ công trình nào: giữ cả hai làm ứng viên, chọn ở từng dòng lúc ghi sổ.
  const all = compositeLabel === null ? options : [{ value: projectPickOf(group.projectIds), label: compositeLabel }, ...options];
  const name = quoted(group.anyPhrases, ", ");
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <TickBox checked={choice.checked} disabled={choice.value === ""} label={`Chọn gán nội dung ${name}`} onChange={(checked) => onChange({ checked })} />
        <SearchableSelect name={`bank-content-${group.key}`} options={all} value={choice.value} onChange={(value) => onChange({ value, checked: value !== "" })}
          placeholder="Chọn công trình (mọi trạng thái)" className="min-w-64" aria-label={`Công trình của nội dung ${name}`} />
      </div>
      {choice.value !== "" && !choice.checked && choice.value === projectPickOf(group.projectIds) && <div className={HINT}>đề xuất — kiểm rồi tick</div>}
      {related.length > 0 && <div className="text-muted-foreground">khớp chéo cả dự án cùng họ: {related.join(", ")}</div>}
    </div>
  );
}

export function BankContentProjectTable({ itemId, content, projects, projectCodes, savedLabels, families }: {
  itemId: number;
  content: ContentGroups;
  /** Công trình chưa xóa mềm, mọi trạng thái: value = id. */
  projects: readonly SearchableOption[];
  projectCodes: Record<string, string>;
  /** Công trình của các nhóm đã lưu, theo khóa nhóm. */
  savedLabels: Record<string, string>;
  /** Dự án cùng họ của từng dự án, ghi kèm quy tắc để khớp chéo. */
  families: Record<number, number[]>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [text, setText] = useState("");
  const [pendingOnly, setPendingOnly] = useState(true);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [preview, setPreview] = useState<{ key: string; data: RulePreview } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const { groups, autoOut } = content;
  const { byKey, openKeys } = useMemo(() => ({
    byKey: new Map(groups.map((g) => [g.key, g])),
    openKeys: groups.filter((g) => g.kind !== "saved" && g.anyPhrases.length > 0).map((g) => g.key),
  }), [groups]);
  const prefill = (key: string) => projectPickOf(byKey.get(key)?.projectIds ?? []);
  const c = useMappingChoices(openKeys, prefill);
  const options = useMemo<SearchableOption[]>(() => [{ value: OUT_OF_SCOPE_PICK, label: "— Không thuộc công trình (chi phí công ty) —" }, ...projects], [projects]);

  const needle = normalizeRecordName(useDeferredValue(text));
  const unsaved = groups.filter((g) => g.kind !== "saved");
  const shown = (pendingOnly ? unsaved : groups).filter((g) => anyMatches(needle, [
    ...g.anyPhrases, ...g.allPhrases, ...g.projectIds.map((id) => projectCodes[id] ?? null), ...g.items.flatMap((it) => [it.desc, it.payee]),
  ]));
  const shownKeys = new Set(shown.map((g) => g.key));
  const hidden = hiddenTicksText(c.picked.filter((k) => !shownKeys.has(k)).length);
  const rules = contentRuleInputsOf(c.picked.map((key) => ({ group: byKey.get(key)!, pick: c.choice(key).value })), families);
  const inputs = rules.map((r) => r.input);
  const inputsKey = JSON.stringify(inputs);
  const fresh = preview !== null && preview.key === inputsKey && inputs.length > 0;
  // Cụm bắt nhiều hay ít hơn số UNC bảng đang xếp: cụm chạm nội dung khác, chủ phải xem lại trước khi lưu.
  const thisFile = fresh ? preview.data.files.find((f) => f.itemId === itemId && !f.stale) : undefined;
  const mismatches = thisFile === undefined ? [] : rules.flatMap(({ group }, i) =>
    (thisFile.caughtByRule[i] === group.count ? [] : [{ key: group.key, phrases: quoted(group.anyPhrases, ", "), caught: thisFile.caughtByRule[i], listed: group.count }]));

  const relatedCodesOf = (group: ContentGroup, pick: string) => (pick === "" ? [] : contentRuleInputsOf([{ group, pick }], families)[0].input.projects
    .flatMap((p) => (p.related ? projectCodes[p.projectId] ?? `#${p.projectId}` : [])));
  const toggle = (key: string) => setExpanded((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  const runPreview = () => start(async () => {
    const res = await previewBankRules(inputs);
    setPreview(res.ok ? { key: inputsKey, data: res.preview } : null);
    setMessage(res.ok ? null : { ok: false, text: res.message });
  });
  const save = () => start(async () => {
    if (!fresh) return;
    const res = await createBankRules(itemId, inputs, preview.data.previewToken);
    setPreview(null);
    setMessage(res.ok ? { ok: true, text: `Đã lưu ${res.ids.length} quy tắc — báo cáo đã tính lại.` } : { ok: false, text: res.message });
    if (res.ok) router.refresh();
  });

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground">
        Công trình lấy từ nội dung chuyển khoản, không theo mã đối tượng. Còn {unsaved.length} nội dung chưa lưu
        ({unsaved.reduce((n, g) => n + g.count, 0)} UNC).
        {autoOut.count > 0 && ` ${autoOut.count} UNC (${formatNumber(autoOut.amount)}) tự xếp ngoài phạm vi — điện nước hoặc người nhận không phải NCC — nên không cần công trình.`}
        {" "}Lưu rồi thì mọi UNC có cụm đó, kể cả ở tệp sau, theo công trình này — cụm quá chung thì bấm «Dùng cụm khác».
      </p>
      <MappingFilter text={text} pendingOnly={pendingOnly} onText={setText} onPendingOnly={setPendingOnly} placeholder="Tìm nội dung, người nhận, mã công trình" />
      <fieldset disabled={pending} className="m-0 min-w-0 space-y-2 border-0 p-0">
        {shown.length === 0 ? (
          <p className="text-muted-foreground">
            {unsaved.length === 0 && pendingOnly ? "Mọi nội dung của tệp đã có công trình — bỏ tick «Chỉ dòng còn phải gán» để xem." : "Không có nội dung nào khớp bộ lọc."}
          </p>
        ) : (
          <div className="max-h-[36rem] overflow-auto rounded border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-background">
                <tr className="border-b"><th className={TH}>Nội dung chuyển khoản có</th><th className={TH}>Công trình</th><th className={`${TH} text-right`}>UNC</th><th className={`${TH} text-right`}>Tổng tiền</th><th className={TH} /></tr>
              </thead>
              <tbody>
                {shown.map((g, i) => (
                  <Fragment key={g.key}>
                    {g.kind === "unknown" && shown[i - 1]?.kind !== "unknown" && (
                      <tr className="border-b bg-muted/60">
                        <td colSpan={COLUMNS} className="px-2 py-1 font-medium">
                          Chưa rõ công trình — {shown.filter((x) => x.kind === "unknown").reduce((n, x) => n + x.count, 0)} UNC, chọn từng dòng
                        </td>
                      </tr>
                    )}
                    <tr className={expanded.has(g.key) ? "bg-muted/40" : "border-b"}>
                      <td className={`${TD} min-w-52 space-y-0.5`}>
                        <div><PhraseText group={g} /></div>
                        {g.note && <div className={HINT}>{g.note}</div>}
                        {g.kind !== "saved" && g.kind !== "unknown" && g.oddWording > 0 && (
                          <div className={HINT}>{g.oddWording} UNC không theo cách viết trả NCC — mở xem trước khi nhận</div>
                        )}
                        <div><DescToggle items={g.items} expanded={expanded.has(g.key)} onToggle={() => toggle(g.key)} /></div>
                      </td>
                      <td className={TD}>
                        {g.kind !== "saved" && g.anyPhrases.length === 0 ? <span className={HINT}>Chọn công trình ở từng dòng khi ghi, hoặc bấm «Dùng cụm khác» để tự viết quy tắc</span> : (
                          <ProjectCell group={g} choice={c.choice(g.key)} savedLabel={savedLabels[g.key] ?? "—"} options={options}
                            compositeLabel={g.projectIds.length > 1 ? `${g.projectIds.map((id) => projectCodes[id] ?? `#${id}`).join(" hoặc ")} (chọn khi ghi)` : null}
                            related={g.kind === "saved" ? [] : relatedCodesOf(g, c.choice(g.key).value)} onChange={(next) => c.set([g.key], next)} />
                        )}
                      </td>
                      <td className={NUM}>{g.count}</td>
                      <td className={NUM}>{formatNumber(g.amount)}</td>
                      <td className={`${TD} whitespace-nowrap`}>
                        {g.kind === "saved" ? <a href={`#${BANK_RULES_ANCHOR}`} className="text-primary hover:underline">Sửa quy tắc</a> : <AddRuleButton desc={g.items[0].desc} label="Dùng cụm khác" />}
                      </td>
                    </tr>
                    {expanded.has(g.key) && (
                      <tr className="border-b bg-muted/40">
                        <td colSpan={COLUMNS} className="px-2 pb-2">
                          <UncList items={g.items} needle={needle} extraHead="Người nhận · mã" extra={(it) => [it.payee, it.code].filter(Boolean).join(" · ") || "—"} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {/* Kết quả xem trước nằm trên hàng nút, để nút Lưu vẫn ngay dưới khi đang đọc kết quả. */}
        {fresh && (
          <div className="space-y-1 rounded border p-2">
            {mismatches.map((m) => (
              <p key={m.key} className={`text-xs ${HINT}`}>Cụm {m.phrases} bắt {m.caught} UNC, trong khi bảng đang xếp {m.listed} — kiểm lại trước khi lưu.</p>
            ))}
            <RulePreviewTable files={preview.data.files} itemId={itemId} />
          </div>
        )}
        {/* Nút của bước kế tiếp tô đậm: Xem trước khi chưa xem (hoặc lựa chọn đã đổi), Lưu khi bản xem trước còn mới. */}
        {/* Thanh nổi ra khỏi fieldset nên mỗi nút tự khóa khi đang chạy. */}
        <MappingActionBar active={inputs.length > 0 || message !== null} label="Bảng 1 · Nội dung → Công trình:">
          <Button type="button" size="sm" variant={fresh ? "outline" : "default"} onClick={runPreview} disabled={pending || inputs.length === 0}>{pending ? "Đang chạy…" : `Xem trước (${inputs.length} nội dung)`}</Button>
          <Button type="button" size="sm" variant={fresh ? "default" : "outline"} onClick={save} disabled={pending || !fresh}>Lưu {inputs.length} quy tắc</Button>
          <Button type="button" size="sm" variant="ghost" onClick={c.uncheckAll} disabled={pending || inputs.length === 0}>Bỏ chọn tất cả</Button>
          {inputs.length > 0 && !fresh && <span className={`text-xs ${HINT}`}>{preview ? "Lựa chọn đã đổi — xem trước lại rồi mới lưu." : "Bước 1: Xem trước. Bước 2: Lưu."}</span>}
          {fresh && <span className="text-xs text-muted-foreground">Kiểm kết quả xem trước phía trên rồi bấm Lưu.</span>}
          {hidden && <span className={`text-xs ${HINT}`}>{hidden}</span>}
          {message && <span role="status" className={message.ok ? "text-emerald-700" : "text-destructive"}>{message.text}</span>}
        </MappingActionBar>
      </fieldset>
    </div>
  );
}
