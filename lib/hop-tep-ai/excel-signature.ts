/**
 * Nhận diện mẫu import của một workbook bằng CHỮ KÝ (tên sheet + ô tiêu đề then chốt), không chạy bước parse của
 * adapter. Một lần đọc duy nhất, tối đa 61 dòng đầu mỗi sheet (`sheetRows`), sau khi tệp đã qua `zip-guard` (giải
 * nén thật có trần). Chỉ số dòng tính từ đầu `!ref`, giống cách các adapter đọc.
 *
 * Mỗi mẫu một quy tắc; các quy tắc được chọn chặt để không cặp mẫu nào cùng khớp một tệp (test kiểm). Workbook
 * "Cân đối vật tư" của đội (đủ 10 sheet bắt buộc) loại trừ hai mẫu dự toán / cân đối có sheet trùng tên.
 * Sổ công nợ vật tư (tiêu đề "…NHÀ CUNG CẤP", cột "Tên Vật Tư", đối tác "Nhà Cung Cấp") KHÔNG bao giờ được đề xuất là
 * "Công nợ Nhân công": parse nhân công vẫn chạy được trên tệp đó và sẽ ghi nhầm sổ. Quy tắc nhân công so tiêu đề
 * ĐÚNG NGUYÊN VĂN như parser (không đề xuất tệp mà import sẽ đọc ra rỗng).
 *
 * Không phải file "use server"; dùng ở server.
 */

import * as XLSX from "xlsx";
import { getAdapter } from "@/lib/import/adapters/adapter-registry";
import { PROJECT_CODE as BCD_PROJECT_CODE } from "@/lib/import/adapters/bang-can-doi-vat-tu.adapter";
import { ITEM_HEADERS, PARTY_HEADERS } from "@/lib/import/adapters/cong-no-nhan-cong.adapter";
import { findSheet as findSheetRaw } from "@/lib/import/adapters/cong-no-vat-tu.parse";
import { DT_HD_TT_ADAPTER_NAME } from "@/lib/import/adapters/du-an-dt-hd-tt/dt-hd-tt.adapter";
import { REQUIRED_SHEETS } from "@/lib/import/adapters/du-an-dt-hd-tt/parse-workbook";
import { PROJECT_CODE as DTVT_PROJECT_CODE } from "@/lib/import/adapters/du-toan-tong-hop-vt.adapter";
import { findLabeledValue, normHeader } from "@/lib/import/adapters/excel-utils";
import { classifySheet, parseSheetMonth } from "@/lib/import/adapters/sl-dt-sheet-parsers";
import { normVtName } from "@/lib/text/norm-vt-name";
import type { ExcelTemplateMatch } from "./proposal-resolve";

/** Số dòng đầu mỗi sheet được đọc để nhận diện. */
export const HEAD_ROWS = 61;

export interface WorkbookHead {
  sheetNames: string[];
  /** Workbook chỉ gồm `HEAD_ROWS` dòng đầu mỗi sheet (cũng dùng làm bản tóm tắt CSV). */
  workbook: XLSX.WorkBook;
  /** Ma trận ô (đã định dạng thành chữ) của một sheet; sheet không có → []. */
  matrix(sheet: string): unknown[][];
}

/**
 * Một lần đọc duy nhất, chỉ `HEAD_ROWS` dòng mỗi sheet (SheetJS vẫn giải nén mọi mục, nên không đọc thêm lần
 * `bookSheets` riêng). Nơi gọi phải cho tệp qua `checkXlsxZip` trước.
 */
export function readWorkbookHead(buf: Buffer): WorkbookHead {
  const workbook = XLSX.read(buf, { type: "buffer", sheetRows: HEAD_ROWS });
  const sheetNames = workbook.SheetNames;
  const cache = new Map<string, unknown[][]>();
  return {
    sheetNames,
    workbook,
    matrix(sheet) {
      if (!cache.has(sheet)) {
        const ws = workbook.Sheets[sheet];
        cache.set(sheet, ws ? XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null, raw: false }) : []);
      }
      return cache.get(sheet)!;
    },
  };
}

const norm = (v: unknown) => normHeader(v).toLowerCase().trim();
const rowCells = (row: unknown[] | undefined) => (row ?? []).map(norm);
/** Ô nguyên văn (chỉ bỏ khoảng trắng hai đầu), như parse nhân công so tiêu đề. */
const rawCells = (row: unknown[] | undefined) => (row ?? []).map((v) => String(v ?? "").trim());
/** Đối tác của sổ nhân công (không gồm "Nhà Cung Cấp" / "NCC"). */
const LABOR_ONLY_PARTY: readonly string[] = PARTY_HEADERS.filter((p) => !["Nhà Cung Cấp", "NCC"].includes(p));
const hasCell = (cells: string[], ...wanted: string[]) => wanted.some((w) => cells.includes(w));

/** Tên sheet đầu tiên (theo thứ tự workbook) chứa một trong các gợi ý (so sau `normHeader`). */
function findSheetNorm(names: readonly string[], ...hints: string[]): string | null {
  const want = hints.map(norm);
  for (const n of names) {
    const v = norm(n);
    if (want.some((w) => v.includes(w))) return n;
  }
  return null;
}

type RuleHit = Partial<Omit<ExcelTemplateMatch, "adapter" | "label">>;
type Rule = { adapter: string; test: (h: WorkbookHead) => RuleHit | null };

const FIXED_PROJECT_WARNING = (code: string) => `Mẫu này chỉ nhập cho công trình cố định ${code}`;

/** Dòng "Công trình: …" ở 10 dòng đầu (để chủ đối chiếu với công trình cố định của mẫu). */
const projectLine = (m: unknown[][]): string | null => findLabeledValue(m.slice(0, 10), "cong trinh")?.slice(0, 200) || null;

function isDtHdTt(h: WorkbookHead): boolean {
  return REQUIRED_SHEETS.every((s) => h.sheetNames.includes(s));
}

const RULES: Rule[] = [
  {
    adapter: DT_HD_TT_ADAPTER_NAME,
    test: (h) => (isDtHdTt(h) ? { fixedProjectCode: null, fileProjectCode: null, warning: "Dự án được chọn ở bước xem trước của màn import" } : null),
  },
  {
    adapter: "bang-can-doi-vat-tu",
    test: (h) => {
      if (isDtHdTt(h) || h.sheetNames.length === 0) return null;
      const m = h.matrix(h.sheetNames[0]);
      const hasHm = m.some((r) => /^hm\s*:/i.test(String(r?.[0] ?? "").trim()));
      const hasHeader = m.some((r) => { const c = rowCells(r); return c[0] === "stt" && c[3] === "du toan" && c[6] === "hoa don"; });
      return hasHm && hasHeader
        ? { fixedProjectCode: BCD_PROJECT_CODE, fileProjectName: projectLine(m), warning: FIXED_PROJECT_WARNING(BCD_PROJECT_CODE) }
        : null;
    },
  },
  {
    adapter: "du-toan-tong-hop-vt",
    test: (h) => {
      if (isDtHdTt(h)) return null;
      const sheet = h.sheetNames.find((n) => normVtName(n).includes("tong hop vt"));
      if (!sheet) return null;
      const m = h.matrix(sheet);
      const ok = m.slice(0, 15).some((r) => {
        const c = rowCells(r);
        return c[0] === "stt" && c[2] === "ten vat tu" && c[4] === "khoi luong" && (c[7] ?? "").startsWith("gia t.b");
      });
      return ok ? { fixedProjectCode: DTVT_PROJECT_CODE, fileProjectName: projectLine(m), warning: FIXED_PROJECT_WARNING(DTVT_PROJECT_CODE) } : null;
    },
  },
  {
    adapter: "cong-no-nhan-cong",
    test: (h) => {
      const warning = "Mẫu này có thể tạo đội, chủ thể hoặc công trình mới khi tên trong tệp chưa có trong ERP";
      // Có chữ "nhà cung cấp" ở 5 dòng đầu (tiêu đề, cột) là sổ công nợ vật tư, không phải nhân công.
      const mentionsSupplier = (m: unknown[][]) => m.slice(0, 5).some((r) => rowCells(r).some((v) => v.includes("nha cung cap")));
      const tx = findSheetRaw(h.workbook, "nhập liệu", "nhap lieu");
      if (tx) {
        const m = h.matrix(tx);
        const c = rawCells(m[2]);
        const ok = (c.includes("Ngày GD") || c.includes("Ngày")) && c.some((v) => v.startsWith("Tổng TT"))
          && c.some((v) => PARTY_HEADERS.includes(v) || ITEM_HEADERS.includes(v))
          && !hasCell(rowCells(m[2]), "ten vat tu") && !norm(m[0]?.[0]).includes("nha cung cap");
        return ok ? { fixedProjectCode: null, fileProjectCode: null, warning } : null;
      }
      // Chỉ có sheet số dư: đối tác phải là đội / nhân công (không nhận "Nhà Cung Cấp" / "NCC" như parse vẫn cho).
      const open = findSheetRaw(h.workbook, "số dư ban đầu", "so du ban dau");
      if (!open) return null;
      const m = h.matrix(open);
      const c = rawCells(m[4]);
      const ok = c.some((v) => v.startsWith("Chủ Thể")) && c.some((v) => v.startsWith("Số Dư TT"))
        && c.some((v) => LABOR_ONLY_PARTY.includes(v)) && !mentionsSupplier(m);
      return ok ? { fixedProjectCode: null, fileProjectCode: null, warning } : null;
    },
  },
  {
    adapter: "du-an-xay-dung",
    test: (h) => {
      const estimate = h.sheetNames.find((n) => { const v = norm(n); return v.includes("du toan") && !v.includes("dieu chinh"); });
      if (!estimate || !h.matrix(estimate).some((r) => hasCell(rowCells(r), "ma item", "ma vt"))) return null;
      const tx = findSheetNorm(h.sheetNames, "giao dich");
      if (!tx || !h.matrix(tx).some((r) => { const c = rowCells(r); return c.includes("ngay") && c.includes("loai giao dich"); })) return null;
      const settings = findSheetNorm(h.sheetNames, "cai dat", "setting", "readme");
      const m = settings ? h.matrix(settings) : [];
      const code = findLabeledValue(m, "ma da") ?? findLabeledValue(m, "ma du an") ?? findLabeledValue(m, "code");
      return {
        fixedProjectCode: null,
        fileProjectCode: code,
        warning: `Mẫu này có thể tạo công trình mới — mã công trình trong tệp: ${code ?? "không đọc được (import dùng mã mặc định DA001)"}`,
      };
    },
  },
  {
    adapter: "tai-chinh-nq",
    test: (h) => {
      const loan = findSheetNorm(h.sheetNames, "hop dong vay") ?? findSheetNorm(h.sheetNames, "loan") ?? findSheetNorm(h.sheetNames, "vay");
      const loanOk = loan !== null && hasCell(rowCells(h.matrix(loan)[0]), "ma hop dong") && hasCell(rowCells(h.matrix(loan)[0]), "ten doi tac");
      const journal = findSheetNorm(h.sheetNames, "so nhat ky", "nhat ky", "journal");
      const jc = journal ? rowCells(h.matrix(journal)[0]) : [];
      const journalOk = ["ngay", "loai", "noi dung", "so tien"].every((w) => jc.includes(w));
      return loanOk || journalOk ? { fixedProjectCode: null, fileProjectCode: null, warning: null } : null;
    },
  },
  {
    adapter: "sl-dt",
    test: (h) => {
      const ok = h.sheetNames.some((n) => {
        const cat = classifySheet(n);
        return (cat === "san_luong" || cat === "doanh_thu" || cat === "chi_tieu") && parseSheetMonth(n) !== null;
      });
      return ok ? { fixedProjectCode: null, fileProjectCode: null, warning: null } : null;
    },
  },
];

/** Mọi mẫu khớp với workbook (thường 0 hoặc 1). */
export function matchTemplates(h: WorkbookHead): ExcelTemplateMatch[] {
  const out: ExcelTemplateMatch[] = [];
  for (const rule of RULES) {
    const hit = rule.test(h);
    if (hit) {
      out.push({
        adapter: rule.adapter, label: getAdapter(rule.adapter)?.label ?? rule.adapter,
        fixedProjectCode: null, fileProjectCode: null, fileProjectName: null, warning: null, ...hit,
      });
    }
  }
  return out;
}

/** Tên các mẫu có quy tắc nhận diện (để test đối chiếu với registry). */
export const SIGNATURE_ADAPTERS = RULES.map((r) => r.adapter);
