/**
 * Phân lớp mã đối tượng chưa gán của sổ ngân hàng, để điền sẵn ô "Công trình" của khu gán:
 *   - "supplier" (mã của NCC): mã viết tắt tên người nhận chính của mã → điền sẵn "Không mang công trình";
 *   - "project" (mã công trình): mã viết tắt tên đúng một dự án còn sống → điền sẵn dự án đó, trừ khi dự án có anh
 *     em cùng tiền tố mã (giai đoạn 1 / 2…): khi đó không điền, chỉ trả danh sách anh em để chọn nhanh;
 *   - "unclear": còn lại (cả hai cùng đúng, hay không cái nào).
 * Chỉ là gợi ý: không bao giờ vào `resolveParties`, bộ khớp hay bản Excel. Module thuần.
 */

import { normalizeRecordName } from "@/lib/master-data/name-match";
import type { BankPayable } from "./bank-reconcile-types";
import { coreTokens, expandAbbreviations, nameTokens } from "./name-similarity";
import { objectCodeOf, payeeKeyOf } from "./payee-normalize";

/** Lõi mã ngắn hơn chừng này ký tự (chữ và số) thì không khớp gì: viết tắt 1–2 chữ khớp bừa. */
const MIN_CORE_CHARS = 3;
/** Một người nhận chiếm từ tỉ lệ này tiền của mã trở lên thì coi là người nhận chính. */
const DOMINANT_SHARE = 0.8;
/** Từ chừng này người nhận trở lên mà không khớp tên dự án nào thì là mã chung. */
const SHARED_CODE_PAYEES = 3;

/**
 * Lõi của mã để so với tên: bỏ tiền tố số "01.", bỏ đoạn đầu "CTY." / "CT." hay chữ "CONGTY" dính liền, bỏ dấu, chữ
 * thường; giữ dấu chấm (ranh giới đoạn).
 */
export function codeCore(code: string): string {
  return normalizeRecordName(code).replace(/\s+/g, "").replace(/^\d+\./, "").replace(/^(?:cty|ct)\./, "").replace(/^congty(?=[\p{L}\p{N}])/u, "");
}

/**
 * Khóa gộp các cách viết của cùng một người nhận trong một mã ("Cty TNHH A" / "Công ty TNHH A", có dấu / không dấu):
 * tập token lõi đã sắp; tên không còn token lõi thì dùng tên chuẩn hóa.
 */
function payeeGroupKeyOf(label: string): string {
  const core = [...new Set(coreTokens(label))].sort().join(" ");
  return core === "" ? payeeKeyOf(label) : core;
}

/**
 * Lõi mã có phải viết tắt của dãy token không: đi hết các ký tự (chữ và số) của lõi theo thứ tự token, mỗi token góp
 * một TIỀN TỐ dài ≥ 1 hoặc bị bỏ qua, mỗi đoạn (sau dấu chấm) bắt đầu ở token mới. Chấp nhận khi đi hết lõi VÀ có
 * token góp ≥ 3 ký tự hoặc ≥ 3 token liền nhau cùng góp (kiểu viết tắt chữ cái đầu). Lõi < 3 ký tự: không khớp.
 */
export function abbrevMatch(core: string, tokens: readonly string[]): boolean {
  const segments = core.split(".").map((s) => s.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  const chars = segments.join("");
  if (chars.length < MIN_CORE_CHARS) return false;
  const segmentStarts = new Set<number>();
  for (let i = 0, pos = 0; i < segments.length; pos += segments[i].length, i++) segmentStarts.add(pos);

  const memo = new Map<string, boolean>();
  // ci: vị trí trong lõi · ti: token đang xét · run: số token liền nhau vừa góp (tối đa 3) · ok: đã đủ điều kiện chấp nhận.
  const walk = (ci: number, ti: number, run: number, ok: boolean): boolean => {
    if (ci === chars.length) return ok;
    if (ti === tokens.length) return false;
    const key = `${ci}:${ti}:${run}:${ok}`;
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    let found = walk(ci, ti + 1, 0, ok);
    const token = tokens[ti];
    for (let len = 1; !found && len <= token.length && ci + len <= chars.length; len++) {
      if (token[len - 1] !== chars[ci + len - 1]) break;
      if (len > 1 && segmentStarts.has(ci + len - 1)) break; // một token không vắt qua hai đoạn
      const nextRun = Math.min(run + 1, 3);
      found = walk(ci + len, ti + 1, nextRun, ok || len >= 3 || nextRun >= 3);
    }
    memo.set(key, found);
    return found;
  };
  return walk(0, 0, 0, false);
}

/** Token thô (chưa mở viết tắt) và token đã mở của một tên: lõi khớp một trong hai là khớp. */
function tokenListsOf(name: string): string[][] {
  const raw = nameTokens(name);
  return [raw, expandAbbreviations(raw)];
}

const matchesAny = (core: string, lists: readonly string[][]) => lists.some((tokens) => abbrevMatch(core, tokens));

export type CodeClassKind = "supplier" | "project" | "unclear";

export interface CodeClass {
  cls: CodeClassKind;
  /** Công trình điền sẵn (lớp "project", dự án không có anh em); null khi không điền. */
  projectId: number | null;
  /** Lớp "project" mà dự án có anh em: mọi dự án còn sống cùng tiền tố mã, để chọn nhanh. Không điền sẵn. */
  siblings: number[];
  /** Số người nhận khác nhau của mã trong tệp. */
  payeeCount: number;
  note: string | null;
}

export interface ClassifyProject {
  id: number;
  code: string;
  name: string;
  deleted: boolean;
}

const compactCode = (p: ClassifyProject) => p.code.replace(/\s+/g, "").toUpperCase();
/** Nhóm anh em: phần mã trước dấu "-", bỏ khoảng trắng, không phân biệt hoa thường. */
const siblingKeyOf = (p: ClassifyProject) => compactCode(p).split("-")[0] || `#${p.id}`;

interface CodeStats {
  total: number;
  payees: Map<string, { label: string; amount: number }>;
}

function statsByCode(payables: readonly BankPayable[]): Map<string, CodeStats> {
  const out = new Map<string, CodeStats>();
  for (const p of payables) {
    const code = p.objectCode === null ? "" : objectCodeOf(p.objectCode);
    if (code === "") continue;
    const s = out.get(code) ?? { total: 0, payees: new Map() };
    s.total += p.amount;
    const label = p.payee;
    const key = label === null || payeeKeyOf(label) === "" ? "" : payeeGroupKeyOf(label);
    if (label !== null && key !== "") {
      const payee = s.payees.get(key) ?? { label, amount: 0 };
      payee.amount += p.amount;
      s.payees.set(key, payee);
    }
    out.set(code, s);
  }
  return out;
}

/** Người nhận chính của mã: người nhận duy nhất, hoặc người chiếm ≥ 80% tiền của mã. */
function dominantPayee(s: CodeStats): string | null {
  const payees = [...s.payees.values()];
  if (payees.length === 1) return payees[0].label;
  return payees.find((p) => p.amount >= DOMINANT_SHARE * s.total)?.label ?? null;
}

/**
 * Lớp của mọi mã đối tượng có trong các dòng chi (khóa theo `objectCodeOf`). Người nhận so theo tên trong tệp, không
 * so với danh mục NCC; dự án so theo TÊN, không so chuỗi con với mã dự án (mã dự án ngắn khớp bừa). Mã khớp tên
 * người nhận chính chỉ là mã của NCC khi không khớp tên dự án nào: khớp cả hai (một hay nhiều nhóm dự án) là chưa rõ.
 */
export function classifyCodes(payables: readonly BankPayable[], projects: readonly ClassifyProject[]): Record<string, CodeClass> {
  const live = projects.filter((p) => !p.deleted).sort((a, b) => compactCode(a).localeCompare(compactCode(b), "vi") || a.id - b.id);
  const liveTokens = live.map((p) => ({ p, lists: tokenListsOf(p.name) }));
  const out: Record<string, CodeClass> = {};
  for (const [code, stats] of statsByCode(payables)) {
    const core = codeCore(code);
    const dominant = dominantPayee(stats);
    const bySupplier = dominant !== null && matchesAny(core, tokenListsOf(dominant));
    const matched = liveTokens.filter((x) => matchesAny(core, x.lists)).map((x) => x.p);
    // Các dự án khớp tên đều thuộc một nhóm anh em (vd. tên chỉ khác "giai đoạn 1 / 2") vẫn là một công trình.
    const groups = new Set(matched.map(siblingKeyOf));
    const byProject = groups.size === 1;
    const group = byProject ? live.filter((p) => siblingKeyOf(p) === siblingKeyOf(matched[0])) : [];
    const payeeCount = stats.payees.size;
    let result: CodeClass;
    if (bySupplier && matched.length === 0) {
      result = { cls: "supplier", projectId: null, siblings: [], payeeCount, note: null };
    } else if (byProject && !bySupplier) {
      const hasSiblings = group.length > 1;
      result = {
        cls: "project", projectId: hasSiblings ? null : matched[0].id, siblings: hasSiblings ? group.map((p) => p.id) : [],
        payeeCount, note: null,
      };
    } else {
      const shared = payeeCount >= SHARED_CODE_PAYEES && !byProject;
      result = { cls: "unclear", projectId: null, siblings: [], payeeCount, note: shared ? "mã chung, nhiều người nhận" : null };
    }
    out[code] = result;
  }
  return out;
}
