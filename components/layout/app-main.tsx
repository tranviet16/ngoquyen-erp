"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";

/**
 * Vùng nội dung của khung ứng dụng, đồng thời là hộp cuộn của trang (khung cao đúng một màn hình nên
 * cửa sổ không cuộn). Nhờ vậy mọi `sticky top-0` trong trang bám ngay dưới topbar, và bảng rộng không
 * có hộp cuộn riêng vẫn cuộn ngang được trong <main>.
 *
 * Khi chuyển trang, Next.js chỉ đưa cửa sổ về đầu (`document.documentElement.scrollTop = 0`), nên
 * <main> phải tự về đầu khi sang trang khác. Không đụng tới khi URL có #neo: Next tự cuộn tới phần
 * tử đó. Đổi query trên cùng trang (bộ lọc dùng `scroll: false`) cũng giữ nguyên vị trí.
 */
export function AppMain({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const pathname = usePathname();

  // Layout effect của trang con (gồm phần cuộn của Next) chạy trước, nên lệnh về đầu này là lệnh cuối.
  useLayoutEffect(() => {
    if (!window.location.hash) ref.current?.scrollTo({ top: 0, left: 0 });
  }, [pathname]);

  // Khoảng đệm nằm ở lớp trong: đệm của chính hộp cuộn sẽ đẩy mọi thanh sticky xuống, chừa một khe
  // dưới topbar cho nội dung lướt qua.
  return (
    <main ref={ref} className="nq-main min-h-0 flex-1 overflow-auto">
      <div className="nq-main-content">{children}</div>
    </main>
  );
}
