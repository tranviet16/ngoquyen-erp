/**
 * Parse số, thuế suất và ngày đúng như in trên hóa đơn (chuỗi AI chép lại). Không đoán: chuỗi không khớp
 * định dạng thì trả `NaN` / `invalid` để phép kiểm chặn.
 *
 * - Kiểu Việt Nam (mặc định): `.` ngăn nghìn, `,` thập phân — `1.234.567,5`.
 * - Kiểu Anh: `,` ngăn nghìn, `.` thập phân — `1,234,567.5`. Chỉ dùng khi cách đọc mặc định trượt phép kiểm
 *   số học mà cách này qua hết (`draft-from-extraction.ts`).
 * - Dấu `-` ở đầu hoặc ngoặc đơn bao ngoài là số âm. Bỏ khoảng trắng và đơn vị tiền (đ, VND, VNĐ…).
 *
 * Module thuần, dùng được ở client và server.
 */

export type NumberStyle = "vn" | "en";

const CURRENCY_SUFFIX = /(vnđ|vnd|đồng|đ)$/i;

const PATTERNS: Record<NumberStyle, { grouped: RegExp; plain: RegExp; thousands: RegExp; decimal: string }> = {
  vn: { grouped: /^\d{1,3}(\.\d{3})+(,\d+)?$/, plain: /^\d+(,\d+)?$/, thousands: /\./g, decimal: "," },
  en: { grouped: /^\d{1,3}(,\d{3})+(\.\d+)?$/, plain: /^\d+(\.\d+)?$/, thousands: /,/g, decimal: "." },
};

/** Chuỗi trống / chỉ có khoảng trắng / dấu gạch thay ô trống. */
function isBlank(s: string): boolean {
  return /^[\s\-–—]*$/.test(s);
}

/**
 * Tiền VND kiểu Việt Nam mà phần sau dấu phẩy có đúng 3 chữ số (`275,000`) gần như chắc chắn là dấu phẩy
 * ngăn nghìn của kiểu Anh, không phải 275 đồng. Đọc thành 275 thì mọi phép kiểm số học vẫn khớp (tiền co
 * giãn đều) và tiền ghi sổ nhỏ đi 1000 lần — nên coi là không đọc được.
 */
const AMBIGUOUS_VN_MONEY = /,\d{3}$/;

/**
 * Số in trên hóa đơn → number. `null` khi không in (null / trống); `NaN` khi có chữ mà không đọc được số
 * theo `style`. `money`: ô tiền — kiểu Việt Nam từ chối dạng `…,ddd` (xem `AMBIGUOUS_VN_MONEY`).
 */
export function parseNumberText(raw: string | null | undefined, style: NumberStyle = "vn", opts: { money?: boolean } = {}): number | null {
  if (raw == null || isBlank(raw)) return null;
  let s = raw.replace(/\s+/g, "").replace(CURRENCY_SUFFIX, "");
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-") || s.startsWith("−")) {
    negative = !negative;
    s = s.slice(1);
  }
  const p = PATTERNS[style];
  if (!p.grouped.test(s) && !p.plain.test(s)) return Number.NaN;
  if (opts.money && style === "vn" && AMBIGUOUS_VN_MONEY.test(s)) return Number.NaN;
  const normalized = s.replace(p.thousands, "").replace(p.decimal, ".");
  const value = Number(normalized);
  if (!Number.isFinite(value)) return Number.NaN;
  return negative && value !== 0 ? -value : value;
}

export type VatRate =
  | { kind: "pct"; pct: number } // pct dạng phần trăm: 10 = 10 %
  | { kind: "exempt"; label: "KCT" | "KKKNT" };

/**
 * Thuế suất in trên hóa đơn. `null` khi không in; `"invalid"` khi có chữ mà không hiểu.
 * Nhận "10%", "10 %", "8", "0%", "KCT" / "Không chịu thuế", "KKKNT" / "Không kê khai, tính nộp thuế".
 */
export function parseVatRate(raw: string | null | undefined, style: NumberStyle = "vn"): VatRate | null | "invalid" {
  if (raw == null || isBlank(raw)) return null;
  const s = raw.trim();
  const folded = foldVietnamese(s).replace(/[^a-z]/g, "");
  if (folded === "kct" || folded.startsWith("khongchiuthue")) return { kind: "exempt", label: "KCT" };
  if (folded === "kkknt" || folded.startsWith("khongkekhai")) return { kind: "exempt", label: "KKKNT" };
  const pct = parseNumberText(s.replace(/%$/, "").trim(), style);
  if (pct === null || Number.isNaN(pct) || pct < 0 || pct > 100) return "invalid";
  return { kind: "pct", pct };
}

/** Bỏ dấu tiếng Việt, viết thường. */
export function foldVietnamese(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
}

export type ParsedDate = { iso: string } | null | "invalid";

function isoOf(day: number, month: number, year: number): string | "invalid" {
  if (year < 1900 || year > 2999 || month < 1 || month > 12 || day < 1 || day > 31) return "invalid";
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : "invalid";
}

/**
 * Ngày in trên hóa đơn → ISO `YYYY-MM-DD`. Nhận `dd/mm/yyyy` (cả `-` và `.`) và "Ngày dd tháng mm năm yyyy".
 * `null` khi không in; `"invalid"` khi không hiểu hoặc ngày không có thật.
 */
export function parseDateText(raw: string | null | undefined): ParsedDate {
  if (raw == null || isBlank(raw)) return null;
  // Hóa đơn song ngữ: "Ngày (Date) 15 tháng (Month) 03 năm (Year) 2026" — bỏ phần trong ngoặc.
  const s = foldVietnamese(raw).replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const numeric = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const words = s.match(/^ngay (\d{1,2}) thang (\d{1,2}) nam (\d{4})$/);
  const m = numeric ?? words;
  if (!m) return "invalid";
  const iso = isoOf(Number(m[1]), Number(m[2]), Number(m[3]));
  return iso === "invalid" ? "invalid" : { iso };
}

/** Ngày hôm nay theo giờ Việt Nam (Asia/Bangkok, UTC+7), dạng ISO. */
export function todayInVietnam(now: Date = new Date()): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}
