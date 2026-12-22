"use client";

/**
 * Thẻ xác nhận của chủ cho một tệp đã có đề xuất. Không có "xác nhận nhanh": dự án luôn được hỏi (trừ khi gợi ý
 * của người tải trùng lựa chọn của AI), đối tác được hỏi khi khớp 0 hoặc nhiều kết quả; mọi câu hỏi phải được trả
 * lời trước khi gửi. Báo giá NCC cũng cần công trình: giá dùng cho mọi công trình của NCC, còn số lượng là đơn đặt
 * hàng của công trình đã chọn (so với thực nhập). Chủ thể lấy theo dự án, chỉ cảnh báo khi bên mua trên giấy khác.
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { OwnerCardModel } from "@/lib/hop-tep-ai/inbox-queries";
import type { Proposal } from "@/lib/hop-tep-ai/proposal-resolve";
import { confirmInboxItem } from "@/lib/hop-tep-ai/inbox-service";
import { DOC_TYPE_LABELS, DOC_TYPES, XLSX_MIME, type DocType } from "@/lib/hop-tep-ai/inbox-types";
import { answerValue, ChoiceQuestion, type ChoiceAnswer } from "./choice-question";
import { ExcelTemplateChoice } from "./excel-template-choice";
import { ContractPicker } from "./contract-picker";
import type { ContractChoice } from "@/lib/hop-tep-ai/handoff-contract";
import { ProposalFacts } from "./proposal-facts";

// Sổ ngân hàng chỉ đến từ chữ ký tệp và mở bằng "Mở bảng đối chiếu", không chọn được ở đây.
type ConfirmableType = Exclude<DocType, "unreadable" | "bank_ledger">;
const CONFIRMABLE = DOC_TYPES.filter((t): t is ConfirmableType => t !== "unreadable" && t !== "bank_ledger");

type Role = Proposal["counterparty"]["role"];
const ROLES: Role[] = ["supplier", "contractor", "owner", "none"];
const ROLE_LABELS: Record<Role, string> = { supplier: "Nhà cung cấp", contractor: "Đội thi công", owner: "Chủ đầu tư", none: "Không có đối tác" };

/** Ngày AI đọc được, chỉ khi là ngày có thật dạng YYYY-MM-DD (vd. 2026-02-30 bị bỏ). */
function realIsoDate(s: string | null): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

const initialAnswer = (p: { question: boolean; suggestedId: number | null }): ChoiceAnswer =>
  !p.question && p.suggestedId !== null ? { mode: "option", id: p.suggestedId } : undefined;

/** Loại ghi vào sổ / bảng giá của một NCC: phải chọn NCC trong danh mục. */
const SUPPLIER_REQUIRED: ReadonlySet<DocType> = new Set(["delivery_slip", "price_quote"]);

export function ConfirmCard({ card }: { card: OwnerCardModel }) {
  const proposal = card.proposal!;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  // Excel: "theo mẫu import" (khi đã khớp mẫu), "báo giá NCC" hoặc "văn bản khác"; tệp khác không chọn được mẫu import.
  const isExcel = card.mimeType === XLSX_MIME;
  const matches = proposal.excel?.matches ?? [];
  const docTypeOptions: ConfirmableType[] = isExcel
    ? (matches.length > 0 ? ["import_excel", "price_quote", "other"] : ["price_quote", "other"])
    : CONFIRMABLE.filter((t) => t !== "import_excel");
  const [docType, setDocType] = useState<ConfirmableType | "">(
    (docTypeOptions as DocType[]).includes(proposal.docType) ? (proposal.docType as ConfirmableType) : "",
  );
  const [adapter, setAdapter] = useState(matches.length === 1 ? matches[0].adapter : "");
  const [fixedConfirmed, setFixedConfirmed] = useState(false);
  // Lựa chọn hồ sơ gắn với dự án lúc chọn: đổi dự án thì lựa chọn cũ không còn hiệu lực (không gửi nhầm dự án).
  const [contractPick, setContractPick] = useState<{ projectId: number; choice: ContractChoice } | null>(null);
  const isImport = docType === "import_excel";
  const isContract = docType === "contract";
  const isPriceQuote = docType === "price_quote";
  const fixedProject = matches.find((m) => m.adapter === adapter)?.fixedProjectCode ?? null;
  const [project, setProject] = useState<ChoiceAnswer>(initialAnswer(proposal.project));
  const aiRole = proposal.counterparty.role;
  const [role, setRole] = useState<Role>(aiRole);
  const [party, setParty] = useState<ChoiceAnswer>(initialAnswer(proposal.counterparty));
  const hasParty = role === "supplier" || role === "contractor";
  // Gợi ý của AI chỉ dùng khi chủ giữ nguyên vai trò AI đọc; đổi vai trò thì chọn trong cả danh sách.
  const sameRole = role === aiRole;
  const partyList = role === "supplier" ? card.suppliers : card.contractors;

  const projectOptions = useMemo(() => card.projects.map((p) => ({ id: p.id, label: `${p.code} — ${p.name}` })), [card.projects]);
  const projectId = answerValue(project);
  const contractChoice = contractPick && contractPick.projectId === projectId ? contractPick.choice : undefined;
  const chosen = card.projects.find((p) => p.id === projectId) ?? null;
  const aiEntity = proposal.entity.aiId;
  const entityWarning = chosen && aiEntity !== null && chosen.entityId !== null && chosen.entityId !== aiEntity
    ? `Bên mua trên giấy có vẻ là «${card.entityNames[aiEntity] ?? `#${aiEntity}`}», khác chủ thể của dự án («${chosen.entityName ?? "—"}»).`
    : null;
  const counterpartyId = hasParty ? answerValue(party) : null;

  const problems: string[] = [];
  if (!docType) problems.push("chọn loại tài liệu");
  if (isImport) {
    if (!adapter) problems.push("chọn mẫu import");
    if (fixedProject && !fixedConfirmed) problems.push(`xác nhận tệp thuộc công trình ${fixedProject}`);
  } else {
    if (projectId === undefined) problems.push("trả lời câu hỏi dự án");
    if (hasParty && counterpartyId === undefined) problems.push("trả lời câu hỏi đối tác");
  }
  if (isContract && projectId === null) problems.push("bản scan hợp đồng cần một dự án");
  if (isContract && typeof projectId === "number" && (!contractChoice || (contractChoice.mode === "new" && !contractChoice.docName.trim()))) {
    problems.push("chọn hồ sơ hợp đồng");
  }
  if (isContract && !["application/pdf", "image/jpeg", "image/png"].includes(card.mimeType)) problems.push("hồ sơ hợp đồng chỉ nhận PDF, JPG, PNG");
  if (docType === "invoice" && projectId === null) problems.push("hóa đơn cần một dự án");
  if (docType === "invoice" && card.mimeType !== "application/pdf") problems.push("chỉ hóa đơn PDF mới chuyển được sang Sổ hóa đơn");
  // Loại có bước đọc chi tiết (phiếu giao hàng, báo giá…): cần dự án; phiếu giao hàng và báo giá ghi cho một NCC.
  const detailRead = docType !== "" && card.detailReadTypes.includes(docType);
  if (detailRead && projectId === null) problems.push(`${DOC_TYPE_LABELS[docType as DocType].toLowerCase()} cần một dự án`);
  if (docType !== "" && SUPPLIER_REQUIRED.has(docType) && (role !== "supplier" || counterpartyId === null)) {
    problems.push(`${DOC_TYPE_LABELS[docType].toLowerCase()} cần chọn một NCC trong danh mục`);
  }

  function submit() {
    if (problems.length > 0 || !docType) return;
    const payload = isImport
      ? { docType, projectId: null, counterpartyRole: "none" as const, counterpartyId: null, adapter, fixedProjectConfirmed: fixedProject ? fixedConfirmed : undefined }
      : projectId === undefined || counterpartyId === undefined ? null
        : { docType, projectId, counterpartyRole: role, counterpartyId, ...(isContract ? { contract: contractChoice } : {}) };
    if (!payload) return;
    start(async () => {
      const res = await confirmInboxItem(card.id, payload);
      if (!res.ok) {
        setResult({ ok: false, text: res.message });
        return;
      }
      const o = res.outcome;
      setResult({
        ok: true,
        text: o.kind === "invoice"
          ? (o.queued ? "Đã chuyển sang Sổ hóa đơn và xếp cho máy đọc chi tiết." : o.message ?? "Đã chuyển sang Sổ hóa đơn.")
          : o.kind === "import" ? `Đã tạo bản xem trước #${o.importRunId} ở màn import — duyệt và ghi ở đó.`
            : o.kind === "contract"
              ? (o.attachError
                ? `Đã chuyển vào hồ sơ hợp đồng nhưng chưa gắn được tệp: ${o.attachError} — bấm "Gắn tệp lại".`
                : o.created ? "Đã tạo hồ sơ hợp đồng mới và gắn tệp." : "Đã gắn tệp vào hồ sơ hợp đồng.")
            : o.kind === "detail_read" ? "Đã xác nhận và xếp cho máy đọc chi tiết." : "Đã xác nhận — tệp giữ bản tóm tắt.",
      });
      router.refresh();
    });
  }

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <ProposalFacts proposal={proposal} />
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Loại tài liệu</span>
        <select className="block w-full rounded-md border bg-background px-2 py-1.5" value={docType} onChange={(e) => setDocType(e.target.value as ConfirmableType | "")}>
          <option value="">— chọn —</option>
          {docTypeOptions.map((t) => <option key={t} value={t}>{DOC_TYPE_LABELS[t]}</option>)}
        </select>
      </label>
      {isImport ? (
        <ExcelTemplateChoice
          matches={matches} value={adapter} onChange={setAdapter} hintProject={card.hintProject}
          fixedConfirmed={fixedConfirmed} onFixedConfirmed={setFixedConfirmed}
        />
      ) : <>
      <ChoiceQuestion
        label={isPriceQuote ? "Công trình đặt hàng" : "Dự án"} question={proposal.project.question}
        optionIds={proposal.project.optionIds} all={projectOptions} value={project} onChange={setProject}
      />
      {isPriceQuote && (
        <p className="text-sm text-muted-foreground">
          Báo giá được coi là đơn đặt hàng: giá ghi vào trang Báo giá của NCC (dùng cho mọi công trình), còn số lượng
          được giữ cho công trình đã chọn để so với thực nhập ở tab «Báo giá ↔ Thực nhập». Cần chọn đúng nhà cung cấp và
          công trình.
        </p>
      )}
      {chosen && (
        <p className="text-sm">
          Chủ thể: <span className="font-medium">{chosen.entityName ?? "(dự án chưa gắn chủ thể)"}</span>
          {entityWarning && <span className="block text-amber-800">{entityWarning}</span>}
        </p>
      )}
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Đối tác trên giấy là</span>
        <select
          className="block w-full rounded-md border bg-background px-2 py-1.5"
          value={role}
          onChange={(e) => {
            const next = e.target.value as Role;
            setRole(next);
            setParty(next === aiRole ? initialAnswer(proposal.counterparty) : undefined);
          }}
        >
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}{r === aiRole ? " (AI đọc)" : ""}</option>)}
        </select>
      </label>
      {hasParty && (
        <ChoiceQuestion
          label={role === "supplier" ? "Nhà cung cấp" : "Đội thi công"}
          question={sameRole ? proposal.counterparty.question : true}
          optionIds={sameRole ? proposal.counterparty.optionIds : []}
          all={partyList.map((c) => ({ id: c.id, label: c.name }))}
          value={party}
          onChange={setParty}
        />
      )}
      {docType === "delivery_slip" && (
        <p className="text-sm text-muted-foreground">Ảnh có nhiều phiếu thì đây là lựa chọn mặc định; đổi được từng phiếu ở trang duyệt.</p>
      )}
      {isContract && typeof projectId === "number" && (
        <ContractPicker
          key={projectId}
          itemId={card.id} projectId={projectId} counterpartyRole={role} counterpartyId={hasParty ? counterpartyId ?? null : null}
          defaults={{
            docName: proposal.documentNumber ? `Hợp đồng ${proposal.documentNumber}`.slice(0, 200) : card.filename.replace(/\.[^.]{1,10}$/, "").slice(0, 200),
            signedDate: realIsoDate(proposal.documentDate),
            partyName: proposal.counterparty.printedName,
          }}
          value={contractChoice}
          onChange={(choice) => setContractPick(choice ? { projectId, choice } : null)}
        />
      )}
      </>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={submit} disabled={pending || problems.length > 0}>
          {docType === "invoice" || detailRead ? "Xác nhận và cho AI đọc chi tiết"
            : isImport ? "Xác nhận và tạo bản xem trước import"
              : isContract ? "Xác nhận và gắn vào hồ sơ hợp đồng" : "Xác nhận"}
        </Button>
        {problems.length > 0 && <span className="text-sm text-muted-foreground">Cần {problems.join(", ")}.</span>}
      </div>
      {result && <p role="status" className={result.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{result.text}</p>}
    </div>
  );
}
