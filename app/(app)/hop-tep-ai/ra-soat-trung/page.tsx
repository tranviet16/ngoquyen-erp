import Link from "next/link";
import { notFound } from "next/navigation";
import { requireModuleAccess } from "@/lib/acl/guards";
import { isAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { getDuplicateReview } from "@/lib/hop-tep-ai/duplicate-review-data";
import { DuplicateReview } from "./duplicate-review";

/**
 * Rà soát trùng: mọi tờ phiếu giao hàng có mặt ở nhiều ảnh, để chủ xác nhận sau khi nhập xong một đợt; rồi đánh dấu các ảnh
 * «Đã kiểm tra và duyệt». Chỉ chủ; người khác nhận 404.
 */
export default async function DuplicateReviewPage() {
  const { userId } = await requireModuleAccess("hop-tep-ai", { minLevel: "read", scope: "module" });
  if (!(await isAiOwner(userId))) notFound();
  const model = await getDuplicateReview();
  return (
    <div className="space-y-4">
      <Link href="/hop-tep-ai" className="text-sm text-muted-foreground hover:underline">← Hộp tệp AI</Link>
      <div>
        <h1 className="text-xl font-semibold">Rà soát trùng</h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          Mỗi thẻ là một tờ phiếu giao hàng có thể đã được chụp ở nhiều ảnh. Xác nhận rồi phần mềm giữ một bản và xử lý các bản thừa.
          {model.waitingFiles > 0 && ` Còn ${model.waitingFiles} ảnh chưa duyệt ở tab «Chờ xác nhận»: ghi xong hết thì danh sách này mới đủ.`}
        </p>
      </div>
      <DuplicateReview model={model} />
    </div>
  );
}
