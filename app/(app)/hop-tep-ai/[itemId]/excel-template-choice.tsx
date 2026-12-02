"use client";

/**
 * Phần thẻ xác nhận của bảng Excel khớp mẫu import: chọn mẫu (khi khớp nhiều mẫu, chỉ trong các mẫu đã khớp) và
 * điều cần biết của mẫu — công trình cố định (chủ phải tick xác nhận, đối chiếu dòng "Công trình:" trong tệp và dự
 * án người tải gợi ý), mã công trình đọc trong tệp, có thể tạo dữ liệu nền mới.
 */

import type { ExcelTemplateMatch } from "@/lib/hop-tep-ai/proposal-resolve";

interface Props {
  matches: ExcelTemplateMatch[];
  value: string;
  onChange: (adapter: string) => void;
  /** Dự án người tải gợi ý, dạng "MÃ — tên" (dữ liệu, có thể sai). */
  hintProject: string | null;
  fixedConfirmed: boolean;
  onFixedConfirmed: (ok: boolean) => void;
}

export function ExcelTemplateChoice({ matches, value, onChange, hintProject, fixedConfirmed, onFixedConfirmed }: Props) {
  const chosen = matches.find((m) => m.adapter === value) ?? null;
  const fixed = chosen?.fixedProjectCode ?? null;
  const hintCode = hintProject?.split(" — ")[0]?.trim() ?? null;
  return (
    <fieldset className="space-y-2 text-sm">
      <legend className="font-medium">
        Mẫu import {matches.length > 1 && <span className="text-amber-800">— khớp {matches.length} mẫu, chọn đúng mẫu</span>}
      </legend>
      {matches.map((m) => (
        <label key={m.adapter} className="flex items-center gap-2">
          <input type="radio" name="excel-template" checked={value === m.adapter} onChange={() => { onChange(m.adapter); onFixedConfirmed(false); }} />
          {m.label}
        </label>
      ))}
      {chosen?.fileProjectCode && <p>Mã công trình trong tệp: <span className="font-medium">{chosen.fileProjectCode}</span>.</p>}
      {chosen?.warning && <p className="text-amber-800">{chosen.warning}</p>}
      {fixed && (
        <div className="space-y-1 rounded-md border border-amber-300 p-2">
          <p>Công trình ghi trong tệp: <span className="font-medium">{chosen?.fileProjectName ?? "(không đọc được)"}</span></p>
          {hintCode && hintCode !== fixed && (
            <p className="text-amber-800">Người tải gợi ý dự án {hintProject} — khác công trình cố định {fixed} của mẫu.</p>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={fixedConfirmed} onChange={(e) => onFixedConfirmed(e.target.checked)} />
            Tệp này đúng là của công trình {fixed}
          </label>
        </div>
      )}
      <p className="text-muted-foreground">Xác nhận sẽ tạo bản xem trước ở màn import; chưa ghi dữ liệu nào cho tới khi duyệt và ghi ở đó.</p>
    </fieldset>
  );
}
