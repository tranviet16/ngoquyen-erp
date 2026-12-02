import { requireModuleAccess } from "@/lib/acl/guards";

export default async function HopTepAiLayout({ children }: { children: React.ReactNode }) {
  await requireModuleAccess("hop-tep-ai", { minLevel: "read", scope: "module" });
  return <>{children}</>;
}
