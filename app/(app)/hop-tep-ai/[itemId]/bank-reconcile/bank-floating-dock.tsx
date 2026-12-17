"use client";

/**
 * Thanh nút nổi ở góc dưới phải màn hình cho trang đối chiếu ngân hàng (thanh «Ghi vào sổ công nợ» và hàng nút của hai
 * bảng gán).
 *
 * Không dùng `sticky`: khung ứng dụng để cả tài liệu cuộn, còn `main` khai báo `overflow-auto` (mà không bao giờ tự cuộn),
 * nên phần tử `sticky` bên trong bám theo `main` và không bao giờ dính vào màn hình — thanh nằm yên ở chỗ của nó, có khi
 * tận cuối trang. Ở đây các thanh được portal vào một ô `fixed` chung, xếp theo cột nên nhiều thanh cùng hiện không đè
 * nhau. Nút trong thanh rời khỏi `<fieldset disabled>` của bảng, nên nơi dùng phải tự khóa nút khi đang chạy.
 */
import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const DockContext = createContext<HTMLElement | null>(null);

/** Bao trang: chừa khoảng trống cuối trang để thanh nổi không che nội dung cuối, và đặt ô nổi. */
export function FloatingDockProvider({ children }: { children: ReactNode }) {
  const [dock, setDock] = useState<HTMLElement | null>(null);
  return (
    <DockContext.Provider value={dock}>
      <div className="pb-32">{children}</div>
      <div
        ref={setDock} data-floating-dock=""
        className="pointer-events-none fixed bottom-3 right-3 z-40 flex max-w-[min(64rem,calc(100vw-1.5rem))] flex-col items-end gap-2 *:pointer-events-auto"
      />
    </DockContext.Provider>
  );
}

/** Một thanh nổi. Chưa có ô nổi (lần dựng đầu, hoặc dùng ngoài `FloatingDockProvider`) thì hiện ngay tại chỗ. */
export function FloatingBar({ label, children }: { label?: ReactNode; children: ReactNode }) {
  const dock = useContext(DockContext);
  const bar = (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-background p-3 text-sm shadow-lg" data-floating-bar="">
      {label && <span className="font-medium">{label}</span>}
      {children}
    </div>
  );
  return dock ? createPortal(bar, dock) : bar;
}
