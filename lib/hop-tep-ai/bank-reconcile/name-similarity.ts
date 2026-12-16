/**
 * Gợi ý NCC cho người nhận chưa gán của sổ ngân hàng, theo độ khớp tên. Gợi ý chỉ để ĐIỀN SẴN ô gán kèm nhãn mức
 * khớp: không bao giờ vào `resolveParties`, bộ khớp hay bản Excel, và không bao giờ là "Không phải NCC". Gán chỉ có
 * hiệu lực khi chủ tick rồi lưu.
 *
 * Tên được tách token sau khi bỏ dấu (đ → d), mở vài viết tắt quen dùng ("TM" → thương mại) và bỏ phần pháp lý
 * ("Công ty", "TNHH"…); token hiếm trong danh mục NCC nặng hơn token phổ biến (trọng số IDF). Module thuần.
 */

import { normalizeRecordName } from "@/lib/master-data/name-match";
import { exactSupplierOf, payeeKeyOf } from "./payee-normalize";

/*
 * Ngưỡng của bậc "Vừa". Đây là điểm khởi đầu, hiệu chỉnh trên tệp thật ngoài repo (không đưa tên thật vào repo).
 */
/** Hệ số trùng có trọng số tối thiểu. */
export const MEDIUM_MIN_SCORE = 0.5;
/** Số token chung tối thiểu: chung một token (vd. chỉ trùng tên riêng) chưa đủ để điền sẵn. */
export const MEDIUM_MIN_COMMON = 2;
/** Khoảng cách tối thiểu với ứng viên thứ hai: sát nhau thì không đoán. */
export const MEDIUM_MIN_MARGIN = 0.15;
/** Số NCC gần nhất trả kèm khi không đủ chắc để điền. */
export const MAX_ALTERNATIVES = 3;

/**
 * Viết tắt quen dùng trong tên NCC. KHÔNG mở "vt": vừa là "vật tư" vừa là "vận tải".
 * "cn" ở đây là "công nghệ" (theo cách viết của danh mục NCC).
 */
const ABBREVIATIONS: Readonly<Record<string, readonly string[]>> = {
  tm: ["thuong", "mai"], dv: ["dich", "vu"], xd: ["xay", "dung"], vlxd: ["vat", "lieu", "xay", "dung"],
  vl: ["vat", "lieu"], sx: ["san", "xuat"], kd: ["kinh", "doanh"], dt: ["dau", "tu"], pt: ["phat", "trien"],
  hp: ["hai", "phong"], xl: ["xay", "lap"], tv: ["tu", "van"], cn: ["cong", "nghe"],
};

/** Viết tắt pháp lý và từ nối, bỏ khi là cả một token (kể cả cách viết dính "CtyTNHH"). */
const LEGAL_WORDS = new Set(["cty", "ctcp", "cp", "tnhh", "mtv", "dntn", "hkd", "va", "congty", "ctytnhh", "ctycp", "ctytnhhmtv"]);

/**
 * Cụm từ ngành nghề / địa danh rất phổ biến trong tên NCC: vẫn tính khi so CÙNG TẬP token (bậc Cao), nhưng khi chấm điểm
 * bậc Vừa chỉ nặng `GENERIC_WEIGHT` lần và không được tính là token chung "riêng". Thiếu bước này, hai tên chỉ chung
 * "thương mại xây dựng Hải Phòng" đã đủ điểm Vừa.
 */
const GENERIC_PHRASES: readonly (readonly string[])[] = [
  ["thuong", "mai"], ["xay", "dung"], ["dich", "vu"], ["san", "xuat"], ["kinh", "doanh"], ["dau", "tu"],
  ["phat", "trien"], ["tong", "hop"], ["xuat", "nhap", "khau"], ["van", "tai"], ["vat", "tu"], ["vat", "lieu"],
  ["cong", "nghe"], ["xay", "lap"], ["tu", "van"], ["cong", "trinh"], ["hai", "phong"], ["ha", "noi"], ["viet", "nam"],
];
/** Trọng số của token thuộc cụm phổ biến, so với token riêng. */
export const GENERIC_WEIGHT = 0.25;
/** Token chung duy nhất chỉ đủ cho bậc Vừa khi nó là toàn bộ phần riêng của một bên và dài ít nhất chừng này. */
export const SINGLE_COMMON_MIN_LENGTH = 4;

/** Phần pháp lý viết đủ: bỏ theo CỤM liền nhau, không bỏ từ đơn ("Đức Chi" giữ "chi", chỉ "chi nhánh" bị bỏ). */
const LEGAL_PHRASES: readonly (readonly string[])[] = [
  ["trach", "nhiem", "huu", "han"], ["doanh", "nghiep", "tu", "nhan"], ["mot", "thanh", "vien"], ["ho", "kinh", "doanh"],
  ["cong", "ty"], ["co", "phan"], ["chi", "nhanh"], ["cua", "hang"],
];

/** Token thô của một tên: bỏ dấu (đ → d), chữ thường, mọi ký tự không phải chữ / số (dấu câu, "&") thành khoảng trắng. */
export function nameTokens(name: string): string[] {
  return normalizeRecordName(name).replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(Boolean);
}

/** Mở các viết tắt quen dùng, giữ nguyên thứ tự. */
export function expandAbbreviations(tokens: readonly string[]): string[] {
  return tokens.flatMap((t) => ABBREVIATIONS[t] ?? [t]);
}

const startsWithPhrase = (tokens: readonly string[], at: number, phrase: readonly string[]) =>
  phrase.every((w, k) => tokens[at + k] === w);

/** Bỏ phần pháp lý (cụm viết đủ và viết tắt) và từ nối "và". */
function stripLegal(tokens: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length;) {
    const phrase = LEGAL_PHRASES.find((p) => startsWithPhrase(tokens, i, p));
    if (phrase) {
      i += phrase.length;
      continue;
    }
    if (!LEGAL_WORDS.has(tokens[i])) out.push(tokens[i]);
    i++;
  }
  return out;
}

/** Token lõi để so tên: đã mở viết tắt, đã bỏ phần pháp lý. */
export function coreTokens(name: string): string[] {
  return stripLegal(expandAbbreviations(nameTokens(name)));
}

/** Token lõi KHÔNG thuộc cụm phổ biến nào (theo vị trí trong tên: "phong" của "Hải Phòng" là phổ biến, của "Lâm Phong" thì không). */
export function distinctiveTokens(core: readonly string[]): Set<string> {
  const generic = new Set<number>();
  for (let i = 0; i < core.length; i++) {
    const phrase = GENERIC_PHRASES.find((p) => startsWithPhrase(core, i, p));
    if (phrase) phrase.forEach((_, k) => generic.add(i + k));
  }
  return new Set(core.filter((_, i) => !generic.has(i)));
}

/** Dấu thanh (huyền, sắc, ngã, hỏi, nặng) ở dạng tách NFD; dấu mũ / trăng / móc và "đ" là một phần của chữ. */
const TONE_MARKS = /[̣̀́̃̉]/gu;

/** Cách viết có dấu của một từ, không phụ thuộc chỗ đặt dấu thanh ("thuỵ" = "thụy", "hoà" = "hòa"). */
function accentFormOf(word: string): string {
  const decomposed = word.normalize("NFD");
  const tones = (decomposed.match(TONE_MARKS) ?? []).sort().join("");
  return `${decomposed.replace(TONE_MARKS, "").normalize("NFC")}|${tones}`;
}

/** Các cách viết CÓ DẤU của từng từ trong tên, khóa theo token đã bỏ dấu; từ viết không dấu không vào. */
function accentFormsOf(name: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const word of name.normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    const plain = nameTokens(word)[0];
    if (plain === undefined || plain === word) continue;
    out.set(plain, (out.get(plain) ?? new Set<string>()).add(accentFormOf(word)));
  }
  return out;
}

/** Hai tên có một từ mà cả hai bên đều viết có dấu và không cách viết nào trùng ("Hưng" ≠ "Hùng"). */
function accentConflict(a: ReadonlyMap<string, Set<string>>, b: ReadonlyMap<string, Set<string>>): boolean {
  for (const [plain, forms] of a) {
    const other = b.get(plain);
    if (other !== undefined && ![...forms].some((f) => other.has(f))) return true;
  }
  return false;
}

/**
 * Hai cách viết người nhận có phải cùng một công ty không: cùng tập token lõi ("Cty TNHH A" / "Công ty TNHH A", có dấu /
 * không dấu) và không lệch dấu ở từ nào cả hai bên viết có dấu ("Hưng" / "Hùng" là hai công ty). Tên chỉ có phần pháp
 * lý thì phải trùng hẳn.
 */
export function sameCompanyName(a: string, b: string): boolean {
  const [x, y] = [new Set(coreTokens(a)), new Set(coreTokens(b))];
  if (x.size === 0 || y.size === 0) return payeeKeyOf(a) === payeeKeyOf(b);
  return sameSet(x, y) && !accentConflict(accentFormsOf(a), accentFormsOf(b));
}

export interface SupplierRef {
  id: number;
  name: string;
}

export type MatchTier = "exact" | "high" | "medium" | "tie" | "none";

export interface SupplierSuggestion {
  /** exact: trùng tên · high: cùng tập token, không lệch dấu · medium: lệch dấu, hay trùng nhiều token hiếm · tie: có ứng viên, chưa đủ chắc · none. */
  tier: MatchTier;
  /** NCC điền sẵn (bậc exact / high / medium); null khi không điền. */
  supplierId: number | null;
  /** Bậc tie: tối đa `MAX_ALTERNATIVES` NCC gần nhất để chủ chọn nhanh; các bậc khác rỗng. */
  alternatives: number[];
}

interface NameShape {
  /** Token lõi (đã mở viết tắt, bỏ pháp lý). */
  tokens: Set<string>;
  /** Phần riêng: token lõi không thuộc cụm phổ biến. */
  distinct: Set<string>;
}

function shapeOf(name: string): NameShape {
  const core = coreTokens(name);
  return { tokens: new Set(core), distinct: distinctiveTokens(core) };
}

interface SupplierIndex {
  entries: ({ id: number; name: string; accents: Map<string, Set<string>> } & NameShape)[];
  df: Map<string, number>;
  n: number;
}

/** Chỉ mục dựng một lần cho mỗi danh sách NCC (theo tham chiếu mảng), dùng cho mọi người nhận của tệp. */
const indexCache = new WeakMap<readonly SupplierRef[], SupplierIndex>();

function indexOf(suppliers: readonly SupplierRef[]): SupplierIndex {
  const cached = indexCache.get(suppliers);
  if (cached) return cached;
  const entries = suppliers.map((s) => ({ id: s.id, name: s.name, accents: accentFormsOf(s.name), ...shapeOf(s.name) }));
  const df = new Map<string, number>();
  for (const e of entries) for (const t of e.tokens) df.set(t, (df.get(t) ?? 0) + 1);
  const index = { entries, df, n: suppliers.length };
  indexCache.set(suppliers, index);
  return index;
}

/** Trọng số IDF trên danh mục NCC: `ln(1 + N / df)`; token không có trong danh mục lấy `ln(1 + N)`. */
function weightOf(index: SupplierIndex, token: string): number {
  return Math.log(1 + index.n / (index.df.get(token) ?? 1));
}

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((t) => b.has(t));

const NONE: SupplierSuggestion = { tier: "none", supplierId: null, alternatives: [] };

/** Đủ phần riêng chung để điền bậc Vừa: ≥ 2 token riêng chung, hoặc 1 token dài là toàn bộ phần riêng của một bên. */
function enoughDistinct(common: readonly string[], payee: NameShape, supplier: NameShape): boolean {
  if (common.length >= MEDIUM_MIN_COMMON) return true;
  if (common.length !== 1 || common[0].length < SINGLE_COMMON_MIN_LENGTH) return false;
  return payee.distinct.size === 1 || supplier.distinct.size === 1;
}

/**
 * NCC gợi ý cho một người nhận, xét lần lượt: trùng tên (như `exactSupplierOf`) → cùng tập token lõi và không lệch
 * dấu, duy nhất (bậc Cao, được nút tick hàng loạt tick) → cùng tập token lõi nhưng lệch dấu ở một từ cả hai bên viết có
 * dấu ("Hưng" / "Hùng": có thể là công ty khác), duy nhất → chỉ bậc Vừa → điểm `W(chung) / √(W(A)·W(B))` (token thuộc
 * cụm phổ biến nhẹ `GENERIC_WEIGHT` lần) đủ cao, đủ phần riêng chung và hơn hẳn ứng viên thứ hai → còn ứng viên thì
 * không điền, trả vài NCC gần nhất. Chỉ NCC có ít nhất một token RIÊNG chung mới là ứng viên: chung mỗi "thương mại
 * xây dựng Hải Phòng" không phải dấu hiệu. Người nhận viết không dấu khớp hai NCC chỉ khác dấu thì cùng điểm nên ra
 * `tie` (không đoán).
 */
export function suggestSupplier(payeeLabel: string, suppliers: readonly SupplierRef[]): SupplierSuggestion {
  const exact = exactSupplierOf(payeeKeyOf(payeeLabel), suppliers);
  if (exact !== null) return { tier: "exact", supplierId: exact, alternatives: [] };

  const index = indexOf(suppliers);
  const payee = shapeOf(payeeLabel);
  if (payee.tokens.size === 0) return NONE;

  const same = index.entries.filter((e) => sameSet(payee.tokens, e.tokens));
  const payeeAccents = accentFormsOf(payeeLabel);
  const sameAccents = same.filter((e) => !accentConflict(payeeAccents, e.accents));
  if (sameAccents.length === 1) return { tier: "high", supplierId: sameAccents[0].id, alternatives: [] };
  if (sameAccents.length === 0 && same.length === 1) return { tier: "medium", supplierId: same[0].id, alternatives: [] };

  /** Trọng số của token trong một tên: IDF, nhẹ đi nếu token thuộc cụm phổ biến của chính tên đó. */
  const tokenWeight = (t: string, shape: NameShape) => weightOf(index, t) * (shape.distinct.has(t) ? 1 : GENERIC_WEIGHT);
  const nameWeight = (shape: NameShape) => [...shape.tokens].reduce((sum, t) => sum + tokenWeight(t, shape), 0);
  const payeeWeight = nameWeight(payee);
  const scored = index.entries
    .map((e) => {
      const common = [...e.tokens].filter((t) => payee.tokens.has(t));
      const commonDistinct = common.filter((t) => payee.distinct.has(t) && e.distinct.has(t));
      const shared = common.reduce((sum, t) => sum + Math.min(tokenWeight(t, payee), tokenWeight(t, e)), 0);
      const score = shared / Math.sqrt(payeeWeight * nameWeight(e));
      return { id: e.id, name: e.name, commonDistinct, enough: enoughDistinct(commonDistinct, payee, e), score };
    })
    .filter((c) => c.commonDistinct.length > 0)
    .sort((a, b) => b.score - a.score || b.commonDistinct.length - a.commonDistinct.length || a.name.localeCompare(b.name, "vi") || a.id - b.id);
  if (scored.length === 0) return NONE;

  const [best, second] = scored;
  const margin = best.score - (second?.score ?? 0);
  // Sai số dấu phẩy động: 0,65 − 0,5 không ra đúng 0,15.
  if (best.score >= MEDIUM_MIN_SCORE && best.enough && margin >= MEDIUM_MIN_MARGIN - 1e-9) {
    return { tier: "medium", supplierId: best.id, alternatives: [] };
  }
  return { tier: "tie", supplierId: null, alternatives: scored.slice(0, MAX_ALTERNATIVES).map((c) => c.id) };
}
