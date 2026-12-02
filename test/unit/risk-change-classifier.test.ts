import { describe, expect, it } from "vitest";
import { classifyRiskChange, readSourceFromDisk, type SourceReader } from "@/scripts/risk-change-classifier";

const sources = (files: Record<string, string>): SourceReader => (path) => files[path];

describe("risk change classifier", () => {
  it("selects strict lanes for API, ACL, schema, and permission changes", () => {
    for (const path of ["app/api/export/excel/route.ts", "lib/acl/effective.ts", "prisma/schema.prisma", "app/(app)/admin/permissions/actions.ts", ".github/workflows/test.yml", "scripts/verify-risk-manifest.ts", "test/risk-manifest.ts", "e2e/security/authz-matrix.spec.ts"]) {
      expect(classifyRiskChange([path])).toMatchObject({ securityContract: true, e2eSecurity: true });
    }
  });

  it("selects strict lanes for an unknown server action", () => {
    expect(classifyRiskChange(["app/(app)/new-domain/actions.ts"])).toMatchObject({ securityContract: true, e2eSecurity: true });
  });

  it("selects strict lanes for a file that declares \"use server\" whatever its name or folder", () => {
    const path = "lib/hop-tep-ai/inbox-service.ts";
    const readSource = sources({ [path]: '"use server";\n\nexport async function commitEstimates() {}\n' });

    expect(classifyRiskChange([path], readSource)).toEqual({
      baseline: true,
      securityContract: true,
      e2eSecurity: true,
      reason: `unclassified server action: ${path}`,
    });
  });

  it("selects strict lanes for an inline \"use server\" directive and for single-quoted directives", () => {
    const inline = "components/new-form.tsx";
    const singleQuoted = "lib/new-domain/service.ts";
    const readSource = sources({
      [inline]: "export function Form() {\n  async function save() {\n    \"use server\";\n  }\n  return null;\n}\n",
      [singleQuoted]: "'use server'\nexport async function run() {}\n",
    });

    expect(classifyRiskChange([inline], readSource)).toMatchObject({ securityContract: true, e2eSecurity: true });
    expect(classifyRiskChange([singleQuoted], readSource)).toMatchObject({ securityContract: true, e2eSecurity: true });
  });

  it("selects both strict lanes for a \"use server\" file under an e2e-only screen path", () => {
    const path = "lib/du-an/dt-hd-tt/payment-service.ts";
    expect(classifyRiskChange([path], sources({ [path]: '"use server";\n' }))).toMatchObject({
      securityContract: true,
      e2eSecurity: true,
      reason: `unclassified server action: ${path}`,
    });
  });

  it("keeps lib files without the directive, deleted files, and non-TypeScript files on their path rules", () => {
    const readSource = sources({
      "lib/format-number.ts": "// Mentions \"use server\" only in prose.\nexport const x = 1;\n",
      "docs/notes.md": '"use server";\n',
    });

    for (const path of ["lib/format-number.ts", "lib/deleted-service.ts", "docs/notes.md"]) {
      expect(classifyRiskChange([path], readSource)).toEqual({ baseline: true, securityContract: false, e2eSecurity: false, reason: "no P0-like paths" });
    }
  });

  it("reads changed files from the checkout the way the CI classify job runs it", () => {
    expect(classifyRiskChange(["lib/master-data/entity-service.ts"], readSourceFromDisk)).toMatchObject({
      securityContract: true,
      e2eSecurity: true,
      reason: "unclassified server action: lib/master-data/entity-service.ts",
    });
    expect(classifyRiskChange(["lib/master-data/project-query.ts"], readSourceFromDisk)).toMatchObject({
      securityContract: false,
      e2eSecurity: false,
    });
    expect(readSourceFromDisk("lib/no-such-file-deleted-by-this-change.ts")).toBeUndefined();
  });

  it("runs the e2e suite without the security contract for screens only e2e specs pin", () => {
    for (const path of ["e2e/du-an-hd-tt-edit.spec.ts", "e2e/fixtures/db.ts", "playwright.config.ts", "components/du-an/dt-hd-tt/hd-tt-screen.tsx", "lib/du-an/dt-hd-tt/hd-tt-edit-model.ts", "app/(app)/du-an/[id]/dt-hd-tt/hd-tt/page.tsx"]) {
      expect(classifyRiskChange([path])).toEqual({ baseline: true, securityContract: false, e2eSecurity: true, reason: `e2e path: ${path}` });
    }
  });

  it("keeps the strict lanes when an e2e path comes with a P0 path", () => {
    expect(classifyRiskChange(["components/du-an/dt-hd-tt/hd-tt-screen.tsx", "lib/acl/effective.ts"])).toMatchObject({ securityContract: true, e2eSecurity: true });
  });

  it("keeps ordinary UI-only changes on the baseline lane", () => {
    expect(classifyRiskChange(["components/button.tsx"])).toEqual({
      baseline: true,
      securityContract: false,
      e2eSecurity: false,
      reason: "no P0-like paths",
    });
  });
});
