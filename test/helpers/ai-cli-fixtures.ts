/**
 * Kết quả CLI tổng hợp (`test/fixtures/ai-cli/*.json`) cho test phân lớp của app và của máy đọc. Không có dữ
 * liệu thật. Mỗi tệp: đầu vào một lần chạy (`stdoutJson` được stringify, hoặc `stdoutRaw` nguyên văn) và lớp
 * mong đợi.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface CliFixture {
  name: string;
  input: { exitCode: number | null; timedOut: boolean; authCheckFailed: boolean; stdout: string | null };
  expected: { cls: string; reason: string; infraKind?: string };
}

const DIR = join(process.cwd(), "test", "fixtures", "ai-cli");

export function loadCliFixtures(): CliFixture[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const raw = JSON.parse(readFileSync(join(DIR, f), "utf8"));
      const stdout = raw.input.stdoutJson !== undefined ? JSON.stringify(raw.input.stdoutJson) : raw.input.stdoutRaw ?? null;
      return {
        name: f.replace(/\.json$/, ""),
        input: { exitCode: raw.input.exitCode, timedOut: raw.input.timedOut, authCheckFailed: raw.input.authCheckFailed, stdout },
        expected: raw.expected,
      };
    });
}
