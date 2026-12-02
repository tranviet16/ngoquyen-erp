/**
 * Xếp hạng hồ sơ hợp đồng của dự án cho bản scan hợp đồng trong Hộp tệp AI: đối tác khớp trước (NCC / đội đã xác
 * nhận, rồi tên in trên giấy), rồi số hợp đồng có trong tên hồ sơ, rồi ngày ký. Hàm thuần, không tốn lượt AI.
 */

import { normalizeRecordName } from "@/lib/master-data/name-match";

export const MAX_CONTRACT_OPTIONS = 3;

export interface ContractLite {
  id: number;
  docName: string;
  docType: string;
  supplierId: number | null;
  contractorId: number | null;
  /** ncc | doi_thi_cong | cdt | null */
  partyKind: string | null;
  partyName: string | null;
  /** YYYY-MM-DD */
  signedDate: string | null;
}

export interface ContractSignals {
  counterparty: { role: string; id: number | null };
  printedName: string | null;
  documentNumber: string | null;
  /** Ngày trên tài liệu (YYYY-MM-DD nếu AI đọc được). */
  documentDate: string | null;
}

const compact = (s: string | null | undefined) => normalizeRecordName(s ?? "").replace(/[^a-z0-9]/g, "");

/** Điểm khớp của một hồ sơ với tài liệu; 0 = không có dấu hiệu nào. */
export function contractScore(c: ContractLite, s: ContractSignals): number {
  let score = 0;
  const { role, id } = s.counterparty;
  const partyMatch = (id !== null && ((role === "supplier" && c.supplierId === id) || (role === "contractor" && c.contractorId === id)))
    || (role === "owner" && c.partyKind === "cdt");
  if (partyMatch) score += 100;
  else if (s.printedName && c.partyName && compact(c.partyName) !== "" && compact(c.partyName) === compact(s.printedName)) score += 40;
  const number = compact(s.documentNumber);
  if (number.length >= 3 && compact(c.docName).includes(number)) score += 30;
  if (s.documentDate && c.signedDate === s.documentDate) score += 20;
  if (score > 0 && c.docType === "contract") score += 5;
  return score;
}

/** Hồ sơ có dấu hiệu khớp, điểm cao trước, cùng điểm thì ký gần đây trước. */
export function rankContracts(contracts: readonly ContractLite[], s: ContractSignals): ContractLite[] {
  return contracts
    .map((c) => ({ c, score: contractScore(c, s) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.c.signedDate ?? "").localeCompare(a.c.signedDate ?? "") || b.c.id - a.c.id)
    .map((x) => x.c);
}

