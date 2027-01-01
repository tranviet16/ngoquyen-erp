"use client";

import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface Question {
  id: number;
  message: string;
  resolve: (yes: boolean) => void;
}

/**
 * Hộp hỏi trước khi ghi một khoản có thể trùng. Không dùng `window.confirm`: ở lưới, câu hỏi hiện ra khi người nhập đã gõ
 * sang ô kế tiếp, phím Enter sẽ bấm OK và ghi trùng. Ở đây con trỏ đứng sẵn ở "Không lưu", và Esc hay bấm ra ngoài cũng là
 * không lưu. Nhiều câu hỏi cùng lúc thì hỏi lần lượt.
 */
export function useAskBeforeSaveDialog({ title, confirmLabel }: { title: string; confirmLabel: string }) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const nextId = useRef(0);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const ask = useCallback((message: string) => new Promise<boolean>((resolve) => {
    nextId.current += 1;
    const question = { id: nextId.current, message, resolve };
    setQuestions((cur) => [...cur, question]);
  }), []);

  const current = questions[0];
  const answer = (yes: boolean) => {
    if (!current) return;
    current.resolve(yes);
    setQuestions((cur) => cur.filter((q) => q.id !== current.id));
  };

  const dialog = current ? (
    <Dialog key={current.id} open onOpenChange={(open) => { if (!open) answer(false); }}>
      <DialogContent initialFocus={cancelRef} showCloseButton={false} className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogDescription className="max-h-[60vh] overflow-y-auto whitespace-pre-line text-foreground">{current.message}</DialogDescription>
        <DialogFooter>
          <Button variant="outline" onClick={() => answer(true)}>{confirmLabel}</Button>
          <Button ref={cancelRef} onClick={() => answer(false)}>Không lưu</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ) : null;

  return { ask, dialog };
}
