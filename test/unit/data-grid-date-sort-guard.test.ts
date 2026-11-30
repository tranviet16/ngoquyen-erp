/**
 * Guard: một ô DataGrid giữ ngày đã định dạng (`formatDate(` / `formatDateTime(` / `isoToDmy(` hoặc chuỗi
 * `MM/yyyy` dựng bằng `getFullYear()`) là chữ đối với lưới. Nếu cột cùng `id` không khai báo
 * `sortKind: "date"` hoặc `sortAccessor`, lưới xếp theo ngày trong tháng (01/12 trước 05/03).
 * Test quét mọi file `app/` và `components/` có `DataGridColumn` và đòi cột của từng trường như vậy
 * khai báo một trong hai.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCAN_ROOTS = ["app", "components"] as const;

/** `field: <biểu thức không có dấu phẩy> formatDate(` — bắt cả `r.date ? isoToDmy(r.date) : …`. */
const FORMATTED_DATE_FIELD = /\b([A-Za-z_$][\w$]*)\s*:\s*[^,:;\n]*?\b(?:formatDate|formatDateTime|isoToDmy)\(/g;
/** `field: \`…${d.getFullYear()}…\`` — nhãn tháng/năm tự dựng. */
const TEMPLATE_DATE_FIELD = /\b([A-Za-z_$][\w$]*)\s*:\s*`[^`]*\$\{[^`]*getFullYear\(\)[^`]*`/g;
const DATE_SORT_DECLARATION = /\bsortKind\s*:\s*["']date["']|\bsortAccessor\s*:/;

interface DateSortViolation {
  field: string;
  reason: "no-column" | "no-date-sort";
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Object literal `{ … }` bao quanh vị trí `index` (đếm ngoặc, đủ cho khai báo cột một hoặc nhiều dòng). */
function enclosingObject(source: string, index: number): string | null {
  let depth = 0;
  let open = -1;
  for (let i = index; i >= 0; i -= 1) {
    if (source[i] === "}") depth += 1;
    else if (source[i] === "{") {
      if (depth === 0) {
        open = i;
        break;
      }
      depth -= 1;
    }
  }
  if (open < 0) return null;
  depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  return null;
}

/** Khai báo cột (`{ id: "<field>", title, kind, … }`) trong file. */
function columnDeclarations(source: string, field: string): string[] {
  const idPattern = new RegExp(`\\bid\\s*:\\s*["']${escapeRegExp(field)}["']`, "g");
  return [...source.matchAll(idPattern)]
    .map((match) => enclosingObject(source, match.index ?? 0))
    .filter((object): object is string => object !== null && /\btitle\s*:/.test(object) && /\bkind\s*:/.test(object));
}

function formattedDateFields(source: string): string[] {
  const fields = [...source.matchAll(FORMATTED_DATE_FIELD), ...source.matchAll(TEMPLATE_DATE_FIELD)].map((m) => m[1]);
  return [...new Set(fields)];
}

function findDateSortViolations(source: string): DateSortViolation[] {
  return formattedDateFields(source).flatMap((field): DateSortViolation[] => {
    const columns = columnDeclarations(source, field);
    if (columns.length === 0) return [{ field, reason: "no-column" }];
    return columns.every((column) => DATE_SORT_DECLARATION.test(column)) ? [] : [{ field, reason: "no-date-sort" }];
  });
}

function dataGridSources(): { path: string; source: string }[] {
  return SCAN_ROOTS.flatMap((root) =>
    readdirSync(join(process.cwd(), root), { encoding: "utf8", recursive: true })
      .filter((path) => /\.tsx?$/.test(path))
      .map((path) => {
        const relativePath = `${root}/${path.replace(/\\/g, "/")}`;
        return { path: relativePath, source: readFileSync(join(process.cwd(), relativePath), "utf8") };
      })
      .filter(({ source }) => source.includes("DataGridColumn")),
  );
}

describe("DataGrid formatted-date columns sort by time", () => {
  it("flags a formatted date cell whose column sorts as text", () => {
    const source = `
      const rows = data.map((r) => ({ id: r.id, date: formatDate(r.date, ""), name: r.name }));
      const columns: DataGridColumn<Row>[] = [
        { id: "date", title: "Ngày", kind: "text", width: 110, readonly: true },
      ];`;
    expect(findDateSortViolations(source)).toEqual([{ field: "date", reason: "no-date-sort" }]);
  });

  it("reads ternary isoToDmy fields, template month labels and multi-line columns", () => {
    const source = `
      const toGrid = (r) => ({ id: r.id, date: r.date ? isoToDmy(r.date) : r.dateText ?? "", note: r.note });
      const toMonth = (d) => ({ monthLabel: \`\${String(d.getMonth() + 1).padStart(2, "0")}/\${d.getFullYear()}\` });
      const columns = [
        {
          id: "date", title: "Ngày", kind: "text",
          format: (v) => \`\${v}\`,
        },
        { id: "monthLabel", title: "Tháng", kind: "text" },
      ];`;
    expect(findDateSortViolations(source)).toEqual([
      { field: "date", reason: "no-date-sort" },
      { field: "monthLabel", reason: "no-date-sort" },
    ]);
  });

  it("accepts sortKind date or a sortAccessor and reports a formatted field without a column", () => {
    const source = `
      const rows = data.map((r) => ({ id: r.id, dueDate: formatDate(r.dueDate, ""),
        paidDate: r.paidDate ? formatDate(r.paidDate, "") : "", hidden: formatDate(r.x) }));
      const columns = [
        { id: "dueDate", title: "Kỳ hạn", kind: "text", sortKind: "date", width: 120 },
        { id: "paidDate", title: "Ngày trả", kind: "text", sortAccessor: (row) => row.paidIso },
      ];`;
    expect(findDateSortViolations(source)).toEqual([{ field: "hidden", reason: "no-column" }]);
  });

  it("every DataGrid column showing a formatted date declares a date sort", () => {
    const sources = dataGridSources();
    const scannedFields = sources.flatMap(({ source }) => formattedDateFields(source));
    const violations = sources.flatMap(({ path, source }) =>
      findDateSortViolations(source).map(({ field, reason }) =>
        reason === "no-column"
          ? `${path}: trường "${field}" giữ ngày đã định dạng nhưng không tìm thấy cột id "${field}"`
          : `${path}: cột "${field}" giữ ngày đã định dạng nhưng thiếu sortKind: "date" hoặc sortAccessor`,
      ),
    );

    // Không để guard qua vì quét rỗng (đổi thư mục, đổi tên hàm định dạng…).
    expect(sources.length).toBeGreaterThan(0);
    expect(scannedFields.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });
});
