import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * React gọi giá trị một effect trả về như hàm dọn dẹp khi gỡ component hoặc chạy lại effect. Thân hàm không có ngoặc
 * nhọn sẽ trả luôn giá trị của biểu thức: `useEffect(() => el?.scrollIntoView())` trả Promise trên Chrome mới, và React
 * ném "is not a function" làm sập cả trang. Effect `async` luôn trả Promise nên cũng hỏng như vậy.
 * Được phép: thân trong ngoặc nhọn, hoặc effect chỉ trả hàm dọn dẹp (`() => () => {...}`).
 */
const ROOTS = ["app", "components", "lib"];
const EFFECT = /\buse(?:Layout|Insertion)?Effect\(\s*(async\s*)?\(\s*\)\s*=>\s*/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name.startsWith(".") ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Các effect trả về giá trị không phải hàm dọn dẹp, dạng "đường/dẫn:dòng". */
export function effectsReturningValues(source: string, file: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(EFFECT)) {
    const rest = source.slice(match.index + match[0].length);
    const ok = match[1] === undefined && (rest.startsWith("{") || /^\(\s*\)\s*=>/.test(rest));
    if (!ok) found.push(`${file}:${source.slice(0, match.index).split("\n").length}`);
  }
  return found;
}

describe("React effects return only a cleanup function or nothing", () => {
  it("flags expression bodies and async effects, accepts blocks and cleanup-only effects", () => {
    const sample = [
      "useEffect(() => ref.current?.scrollIntoView(), [a]);",
      "useEffect(async () => { await load(); }, []);",
      "useEffect(() => { ref.current?.scrollIntoView(); }, [a]);",
      "useEffect(() => () => { abort(); }, []);",
      "useLayoutEffect(() => setX(1));",
    ].join("\n");
    expect(effectsReturningValues(sample, "x.tsx")).toEqual(["x.tsx:1", "x.tsx:2", "x.tsx:5"]);
  });

  it("has no such effect in the app", () => {
    const root = process.cwd();
    const offenders = ROOTS.flatMap((dir) => sourceFiles(join(root, dir)))
      .flatMap((file) => effectsReturningValues(readFileSync(file, "utf8"), relative(root, file).replaceAll("\\", "/")));
    expect(offenders).toEqual([]);
  }, 30_000); // đọc hết mã nguồn: lần chạy đầu trên đĩa lạnh mất vài giây
});
