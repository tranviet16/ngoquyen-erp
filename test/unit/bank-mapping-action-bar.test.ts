import { createElement, type FC, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FloatingDockProvider } from "@/app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-floating-dock";
import { MappingActionBar } from "@/app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-mapping-parts";

/** createElement với phần con truyền như đối số (không qua props), cho component bắt buộc có children. */
const withChild = <P extends { children: ReactNode }>(type: FC<P>, props: Omit<P, "children">, child: ReactNode) =>
  createElement(type, props as P, child);

const button = createElement("button", null, "Lưu");
const bar = (active: boolean) => withChild(MappingActionBar, { active, label: "Bảng 1:" }, button);

describe("bank floating action bars", () => {
  it("puts a fixed dock at the bottom of the screen and leaves room under the page for it", () => {
    const html = renderToStaticMarkup(withChild(FloatingDockProvider, {}, createElement("p", null, "trang")));
    expect(html).toContain('<div class="pb-32"><p>trang</p></div>');
    expect(html).toMatch(/data-floating-dock="" class="[^"]*\bfixed bottom-3 right-3\b/);
  });

  it("shows a ticked mapping table's buttons as a labelled floating bar", () => {
    // Lần dựng đầu chưa có ô nổi nên thanh hiện tại chỗ; trên trình duyệt nó được portal vào ô nổi.
    const html = renderToStaticMarkup(bar(true));
    expect(html).toContain("data-floating-bar");
    expect(html).toContain('<span class="font-medium">Bảng 1:</span><button>Lưu</button>');
  });

  it("keeps the buttons under the table, without the label, while nothing is ticked", () => {
    const html = renderToStaticMarkup(bar(false));
    expect(html).not.toContain("data-floating-bar");
    expect(html).not.toContain("Bảng 1:");
    expect(html).toContain("<button>Lưu</button>");
  });
});
