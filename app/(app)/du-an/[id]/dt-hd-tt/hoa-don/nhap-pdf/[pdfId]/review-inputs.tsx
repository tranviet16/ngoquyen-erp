"use client";

/**
 * Ô nhập số và thuế suất của trang duyệt. Hiện số kiểu Việt Nam (1.234.567,5); khi rời ô thì đọc lại bằng đúng
 * bộ parse dùng cho kết quả AI. Ô khác giá trị AI đọc được tô vàng (`changed`).
 */

import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { parseNumberText, parseVatRate, type VatRate } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";

const fmt = (v: number | null) => (v === null ? "" : new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 4 }).format(v));

export const fmtRate = (r: VatRate | null) => (r === null ? "" : r.kind === "pct" ? `${fmt(r.pct)}%` : r.label);

const BASE = "h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
export const CHANGED = "bg-amber-50 border-amber-400 dark:bg-amber-500/10";

interface Common {
  label: string;
  changed?: boolean;
  className?: string;
  disabled?: boolean;
}

/**
 * `money`: ô tiền đọc chặt — "275,000" bị từ chối (đọc thành 275 đồng thì tiền nhỏ đi 1000 lần mà gõ lại tổng
 * vẫn khớp), người duyệt gõ 275000 hoặc 275.000.
 */
export function NumberInput({ value, onChange, label, changed, className, disabled, money = false }: Common & {
  value: number | null;
  onChange: (v: number | null) => void;
  money?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  function commit() {
    if (editing === null) return;
    const text = editing;
    setEditing(null);
    if (text === fmt(value)) return; // chỉ vào rồi ra: không đổi (không làm tròn lại số đang có)
    const parsed = parseNumberText(text, "vn", { money });
    if (parsed !== null && Number.isNaN(parsed)) {
      toast.error(`${label}: "${text}" — ${money ? "gõ số tiền không có dấu phẩy, vd. 275000 hoặc 275.000" : "viết kiểu 1.234.567,5"}`);
      return;
    }
    if (parsed !== value) onChange(parsed);
  }
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      disabled={disabled}
      className={cn(BASE, "text-right tabular-nums", changed && CHANGED, className)}
      value={editing ?? fmt(value)}
      onFocus={() => setEditing(fmt(value))}
      onChange={(e) => setEditing(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
    />
  );
}

export function VatRateInput({ value, onChange, label, changed, className, disabled }: Common & { value: VatRate | null; onChange: (v: VatRate | null) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  function commit() {
    if (editing === null) return;
    const parsed = parseVatRate(editing, "vn");
    setEditing(null);
    if (parsed === "invalid") {
      toast.error(`${label}: "${editing}" — nhập 0, 5, 8, 10 hoặc KCT / KKKNT`);
      return;
    }
    if (fmtRate(parsed) !== fmtRate(value)) onChange(parsed);
  }
  return (
    <input
      aria-label={label}
      disabled={disabled}
      className={cn(BASE, "text-right", changed && CHANGED, className)}
      value={editing ?? fmtRate(value)}
      onFocus={() => setEditing(fmtRate(value))}
      onChange={(e) => setEditing(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
    />
  );
}

export function TextInput({ value, onChange, label, changed, className, disabled }: Common & { value: string; onChange: (v: string) => void }) {
  return (
    <input
      aria-label={label}
      disabled={disabled}
      className={cn(BASE, changed && CHANGED, className)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
