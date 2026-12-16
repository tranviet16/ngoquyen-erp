/**
 * Bảng "Nội dung → Công trình" của khu gán: gom các UNC của tệp theo cụm từ trong diễn giải.
 *
 *   - "saved": UNC một quy tắc diễn giải đã lưu đang bắt (kể cả quy tắc ngoài phạm vi);
 *   - "proposed": chưa có quy tắc nào bắt, nhưng nhận ra bằng cụm đề xuất (`content-phrase-seeds.ts`);
 *   - "unknown": còn lại, gom theo phần nội dung sau chữ "trả tiền vật tư…", chủ tự chọn công trình.
 *
 * UNC tự xếp ngoài phạm vi (điện nước, người nhận "không phải NCC") không cần công trình nên chỉ đếm. Mỗi UNC của tệp
 * thuộc đúng một nhóm hoặc phần đếm đó. Đề xuất không bao giờ vào bộ khớp trước khi chủ lưu. Module thuần.
 */

import { normalizeDesc, ruleMatches } from "./description-rules";
import { PHRASE_SEEDS, type PhraseSeed } from "./content-phrase-seeds";
import type { PairItem } from "./payee-normalize";
import type { ProjectRef, RuleView } from "./reconcile-report-types";
import type { PayableResult } from "./reconcile-types";
import { classifyScope } from "./scope-classify";

/** Neo (id) của khu "Quy tắc diễn giải" trên trang đối chiếu. */
export const BANK_RULES_ANCHOR = "bank-rules";

/** Độ dài cụm của một quy tắc (server kiểm): quy tắc ngoài phạm vi cần ít nhất 4 ký tự. */
const PHRASE_MIN = 4;
const PHRASE_MAX = 60;
/** Số dự án tối đa của một quy tắc (server kiểm). */
export const MAX_RULE_PROJECTS = 5;

export interface ContentItem extends PairItem {
  code: string | null;
  payee: string | null;
}

export interface ContentGroup {
  key: string;
  kind: "saved" | "proposed" | "unknown";
  anyPhrases: string[];
  allPhrases: string[];
  excludePhrases: string[];
  /** Công trình chính: đã lưu hoặc đề xuất; nhiều hơn một = diễn giải không nói rõ, chọn khi ghi. */
  projectIds: number[];
  /** Dự án cùng họ khác tiền tố mã của cụm đề xuất. */
  relatedIds: number[];
  /** Nhãn nhóm của quy tắc ngoài phạm vi đã lưu. */
  outLabel: string | null;
  note: string | null;
  count: number;
  amount: number;
  /** Số UNC không theo cách viết trả NCC ("trả tiền vật tư…"): nên mở xem trước khi nhận đề xuất. */
  oddWording: number;
  items: ContentItem[];
}

export interface ContentGroups {
  groups: ContentGroup[];
  /** UNC tự xếp ngoài phạm vi, không qua quy tắc nào. */
  autoOut: { count: number; amount: number };
}

const PAYMENT_PREFIX = /^(?:trả|thanh toán|tạm ứng|nộp|cọc|chi) tiền(?: (?:vật tư|lđ|cước(?: v[âậ]n chuyển)?|thi công|lấy mẫu))?(?: (?:theo|ct|tại công trình|công trình|tại))?(?=[\s\p{P}]|$)/u;
/** Số hợp đồng, ngày, tháng, đợt: đổi theo từng lần trả, không nhận ra được gì ở lần sau. */
const NUMBER_TAIL = /(?:^|\s)(?:(?:số|ngày|tháng|năm|đợt) )?\S*\d.*$/u;
/** Kỳ trả ở cuối ("đợt 2", "tháng 5"): khoản trả NCC lần sau của cùng công trình mang số khác. */
const PERIOD_TAIL = /(?:(?:^|[\s\p{P}]+)(?:đợt|tháng|lần|kỳ|năm|ngày|quý)\s*\d[\d/.-]*)+$/u;
const EDGE_PUNCT = /^[\s\p{P}]+|[\s\p{P}]+$/gu;

/**
 * Chữ chỉ nói về việc trả tiền, vật tư hay kỳ trả. Cụm toàn chữ này không nói công trình nào: thành quy tắc thì bắt mọi
 * UNC trả NCC của các tệp sau.
 */
const GENERIC_WORDS = new Set((
  "trả thanh toán tạm ứng nộp cọc chi tiền vật tư liệu vlxd lđ cước vận vân chuyển thi công xây dựng xd lấy mẫu theo ct tại công trình hạng mục hm "
  + "dự án da gđ giai đoạn đợt tháng năm ngày quý kỳ lần số còn lại nốt hết phần hđ hợp đồng hóa hoá đơn điện nước mua hàng cho của và cung cấp nhà ncc"
).split(" "));
const isGeneric = (phrase: string) => phrase.split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((w) => GENERIC_WORDS.has(w.replace(/\d+$/, "")) || /^(?:\d+|t\d+)$/.test(w));

/** Cắt còn tối đa `PHRASE_MAX` ký tự ở ranh giới từ. */
function clip(text: string): string {
  if (text.length <= PHRASE_MAX) return text;
  const cut = text.slice(0, PHRASE_MAX + 1);
  const space = cut.lastIndexOf(" ");
  return (space >= PHRASE_MIN ? cut.slice(0, space) : text.slice(0, PHRASE_MAX)).replace(EDGE_PUNCT, "");
}

/**
 * Cụm đại diện của một diễn giải chưa nhận ra: bỏ phần "trả tiền vật tư…" ở đầu và phần trong ngoặc / sau dấu chấm
 * lửng và kỳ trả ở cuối. Với khoản không theo cách viết trả NCC thì bỏ cả số hợp đồng; với khoản trả NCC thì giữ số, vì
 * số gói thầu phân biệt công trình. Luôn là một đoạn liền của diễn giải đã chuẩn hóa (nên quy tắc lập từ cụm này bắt
 * lại đúng diễn giải đó); "" khi diễn giải quá ngắn hay chỉ gồm chữ chung, không lập được quy tắc.
 */
export function contentPhraseOf(desc: string): string {
  const d = normalizeDesc(desc);
  const body = d.replace(PAYMENT_PREFIX, "").replace(/\s*(?:\(|\.\.|…).*$/u, "");
  const core = body.replace(classifyScope(desc) === "supplier" ? PERIOD_TAIL : NUMBER_TAIL, "").replace(EDGE_PUNCT, "");
  const phrase = clip(core.length >= PHRASE_MIN ? core : d.replace(EDGE_PUNCT, ""));
  return phrase.length >= PHRASE_MIN && !isGeneric(phrase) ? phrase : "";
}

/** Diễn giải gặp nhiều nhất (hòa thì cái gặp trước) và số cách viết khác; bỏ diễn giải rỗng, so sau khi gộp khoảng trắng. */
export function descTeaserOf(items: readonly Pick<PairItem, "desc">[]): { teaser: string; others: number } {
  const counts = new Map<string, number>();
  for (const it of items) {
    const d = it.desc.replace(/\s+/g, " ").trim();
    if (d !== "") counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let teaser = "";
  for (const [d, n] of counts) if (teaser === "" || n > (counts.get(teaser) ?? 0)) teaser = d;
  return { teaser, others: Math.max(0, counts.size - 1) };
}

const compactCode = (code: string) => code.normalize("NFC").replace(/\s+/g, "").toUpperCase();
/** Nhóm cùng họ: phần mã trước dấu "-", phải có chữ ("2026-01" và "2026-02" không phải cùng họ). */
function familyKeyOf(p: Pick<ProjectRef, "id" | "code">): string {
  const head = compactCode(p.code).split("-")[0];
  return /\p{L}/u.test(head) ? head : `#${p.id}`;
}

/** Các dự án còn sống cùng họ (cùng tiền tố mã) của từng dự án: khoản trả hay bị ghi sang nhau, nên quy tắc cho khớp chéo. */
export function projectFamilies(projects: Readonly<Record<number, ProjectRef>>): Record<number, number[]> {
  const live = Object.values(projects).filter((p) => !p.deleted);
  return Object.fromEntries(live.map((p) => [p.id, live.filter((x) => x.id !== p.id && familyKeyOf(x) === familyKeyOf(p)).map((x) => x.id).sort((a, b) => a - b)]));
}

/** Dự án cùng họ ghi kèm quy tắc khi chủ chọn `picked`, trong giới hạn số dự án của một quy tắc. */
export function relatedOf(picked: readonly number[], extra: readonly number[], families: Readonly<Record<number, readonly number[]>>): number[] {
  const all = [...new Set([...picked.flatMap((id) => families[id] ?? []), ...extra])].filter((id) => !picked.includes(id));
  return all.slice(0, Math.max(0, MAX_RULE_PROJECTS - picked.length));
}

/** Giá trị ô chọn "không thuộc công trình nào": lưu thành quy tắc ngoài phạm vi. */
export const OUT_OF_SCOPE_PICK = "out_of_scope";
const COMPANY_COST_LABEL = "Chi phí công ty";

/** Giá trị ô chọn của các công trình: các id nối bằng "+" ("" khi chưa có công trình nào). */
export const projectPickOf = (projectIds: readonly number[]) => projectIds.join("+");

/** Quy tắc gửi lên server cho một nhóm chủ đã chọn công trình. */
export interface ContentRuleInput {
  anyPhrases: string[];
  allPhrases: string[];
  excludePhrases: string[];
  outcome: "project" | "out_of_scope";
  label: string | null;
  note: string | null;
  projects: { projectId: number; related: boolean }[];
}

/**
 * Quy tắc của các nhóm đã chọn, theo thứ tự sẽ lưu (quy tắc đầu tiên khớp thắng). Cụm đề xuất đứng trước, theo đúng thứ
 * tự đã dùng để xếp nhóm; rồi cụm tự rút từ diễn giải, cụm dài trước cụm ngắn vì cụm ngắn có thể nằm trong diễn giải của
 * nhóm kia.
 */
export function contentRuleInputsOf(
  picks: readonly { group: ContentGroup; pick: string }[], families: Readonly<Record<number, readonly number[]>>, seeds: readonly PhraseSeed[] = PHRASE_SEEDS,
): { group: ContentGroup; input: ContentRuleInput }[] {
  const seedOrder = new Map(seeds.map((s, i) => [seedKeyOf(s), i]));
  const longest = (g: ContentGroup) => Math.max(0, ...g.anyPhrases.map((p) => p.length));
  const ordered = [...picks].sort((a, b) => Number(a.group.kind === "unknown") - Number(b.group.kind === "unknown")
    || (a.group.kind === "unknown" ? longest(b.group) - longest(a.group) : (seedOrder.get(a.group.key) ?? 0) - (seedOrder.get(b.group.key) ?? 0)));
  return ordered.map(({ group, pick }) => {
    const phrases = { anyPhrases: group.anyPhrases, allPhrases: group.allPhrases, excludePhrases: group.excludePhrases };
    if (pick === OUT_OF_SCOPE_PICK) return { group, input: { ...phrases, outcome: "out_of_scope", label: COMPANY_COST_LABEL, note: null, projects: [] } };
    const main = pick.split("+").map(Number);
    // Ghi chú và dự án cùng họ của cụm đề xuất chỉ đúng khi chủ giữ nguyên công trình đề xuất.
    const asProposed = pick === projectPickOf(group.projectIds);
    return {
      group,
      input: {
        ...phrases, outcome: "project", label: null, note: asProposed ? group.note : null,
        projects: [
          ...main.map((projectId) => ({ projectId, related: false })),
          ...relatedOf(main, asProposed ? group.relatedIds : [], families).map((projectId) => ({ projectId, related: true })),
        ],
      },
    };
  });
}

const seedKeyOf = (s: PhraseSeed) => `seed:${s.key}`;
const asRule = (s: PhraseSeed) => ({ anyPhrases: [...s.any], allPhrases: [...s.all], excludePhrases: [...s.exclude] });

export function contentGroupsOf(
  rows: readonly PayableResult[], rules: readonly RuleView[], projects: Readonly<Record<number, ProjectRef>>, seeds: readonly PhraseSeed[] = PHRASE_SEEDS,
): ContentGroups {
  const byCode = new Map(Object.values(projects).filter((p) => !p.deleted).map((p) => [compactCode(p.code), p.id]));
  const idsOf = (codes: readonly string[]) => codes.flatMap((c) => byCode.get(compactCode(c)) ?? []).sort((a, b) => a - b);
  const ruleById = new Map(rules.map((r) => [r.id, r]));
  const out = new Map<string, ContentGroup>();
  const autoOut = { count: 0, amount: 0 };

  const groupOf = (r: PayableResult): Omit<ContentGroup, "count" | "amount" | "oddWording" | "items"> => {
    const desc = normalizeDesc(r.payable.desc);
    // UNC đã ghi từ sổ ngân hàng luôn "trong phạm vi", nên quy tắc ngoài phạm vi bắt nó không hiện ở `ruleId`.
    const rule = r.ruleId === null ? rules.find((x) => !x.skipped && ruleMatches(x, desc)) : ruleById.get(r.ruleId);
    if (rule) {
      return {
        key: `rule:${rule.id}`, kind: "saved", anyPhrases: rule.anyPhrases, allPhrases: rule.allPhrases, excludePhrases: rule.excludePhrases,
        projectIds: rule.projects.filter((p) => !p.related).map((p) => p.projectId), relatedIds: rule.projects.filter((p) => p.related).map((p) => p.projectId),
        outLabel: rule.outcome === "out_of_scope" ? rule.label ?? "Ngoài phạm vi" : null, note: rule.note,
      };
    }
    const hit = seeds.find((s) => ruleMatches(asRule(s), desc));
    if (hit) {
      // Thiếu một trong các công trình của cụm thì không đề xuất phần còn lại: đó là thu hẹp, chủ phải tự chọn.
      const projectIds = idsOf(hit.projectCodes);
      return {
        key: seedKeyOf(hit), kind: "proposed", ...asRule(hit), projectIds: projectIds.length === hit.projectCodes.length ? projectIds : [],
        relatedIds: idsOf(hit.relatedCodes), outLabel: null, note: hit.note,
      };
    }
    const phrase = contentPhraseOf(r.payable.desc);
    return {
      key: `text:${phrase}`, kind: "unknown", anyPhrases: phrase === "" ? [] : [phrase], allPhrases: [], excludePhrases: [],
      projectIds: [], relatedIds: [], outLabel: null, note: null,
    };
  };

  for (const r of rows) {
    const p = r.payable;
    if (r.status === "out_of_scope" && r.ruleId === null) {
      autoOut.count++;
      autoOut.amount += p.amount;
      continue;
    }
    const head = groupOf(r);
    const g = out.get(head.key) ?? { ...head, count: 0, amount: 0, oddWording: 0, items: [] };
    g.count++;
    g.amount += p.amount;
    if (classifyScope(p.desc) !== "supplier") g.oddWording++;
    g.items.push({ row: p.row, date: p.date, voucher: p.voucher, amount: p.amount, desc: p.desc, code: p.objectCode, payee: p.payee });
    out.set(head.key, g);
  }
  for (const g of out.values()) g.items.sort((a, b) => a.date.localeCompare(b.date) || a.row - b.row);
  // Việc còn phải làm lên đầu (đề xuất, rồi chưa rõ), nhóm đã lưu theo thứ tự quy tắc.
  const rank = { proposed: 0, unknown: 1, saved: 2 } as const;
  const order = new Map(rules.map((r, i) => [`rule:${r.id}`, i]));
  const groups = [...out.values()].sort((a, b) => rank[a.kind] - rank[b.kind]
    || (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0) || b.amount - a.amount || a.key.localeCompare(b.key, "vi"));
  return { groups, autoOut };
}
