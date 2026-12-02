import { describe, expect, it } from "vitest";
import { discoverRiskSurfaces, discoverServerActions, findManifestErrors } from "@/scripts/verify-risk-manifest";
import { RISK_MANIFEST } from "@/test/risk-manifest";
import { action, defined } from "@/test/risk-manifest-server-actions";

const read = (files: Record<string, string>) => async (path: string) => files[path];

describe("risk manifest verifier", () => {
  it("discovers \"use server\" files outside app/, skipping other files and ones missing from the checkout", async () => {
    const files = {
      "app/(app)/x/actions.ts": '"use server";\n',
      "lib/hop-tep-ai/inbox-service.ts": '"use server";\nexport async function commitEstimates() {}\n',
      "components/inline-form.tsx": "async function save() {\n  'use server'\n}\n",
      "lib/plain-helper.ts": "export const x = 1;\n",
      "docs/readme.md": '"use server";\n',
    };

    await expect(discoverServerActions([...Object.keys(files), "lib/deleted-service.ts"], read(files))).resolves.toEqual([
      "app/(app)/x/actions.ts",
      "components/inline-form.tsx",
      "lib/hop-tep-ai/inbox-service.ts",
    ]);
  });

  it("fails when a lib server action has no manifest record, and passes once it has one", () => {
    const path = "lib/hop-tep-ai/inbox-service.ts";
    const record = action("lib-inbox", path, "P1", "operations", defined("hop-tep-ai module access"));

    expect(findManifestErrors([], [path], [])).toEqual([`unclassified server action: ${path}`]);
    expect(findManifestErrors([], [path], [record])).toEqual([]);
    expect(findManifestErrors([], [], [record])).toEqual([`stale server action: ${path}`]);
  });

  it("keeps the P0 policy and test-contract rules for lib records", () => {
    const record = action("lib-p0", "lib/x-service.ts", "P0", "finance", { reference: "tbd", status: "pending" });
    const withoutAudit = { ...record, authorization: defined("x"), requiredTests: record.requiredTests.filter((test) => test !== "audit") };

    expect(findManifestErrors([], [record.path], [record])).toEqual(["P0 authorization policy pending: lib-p0"]);
    expect(findManifestErrors([], [record.path], [withoutAudit])).toEqual(["P0 test contract missing audit: lib-p0"]);
  });

  it("classifies every server-action file in the repository, including lib/ services", async () => {
    const { routes, actions } = await discoverRiskSurfaces();

    expect(actions).toEqual(expect.arrayContaining([
      "app/(app)/thanh-toan/actions.ts",
      "lib/master-data/entity-service.ts",
      "lib/vat-tu-ncc/reconciliation-derive-service.ts",
    ]));
    expect(actions.filter((path) => path.startsWith("lib/")).length).toBeGreaterThan(0);
    expect(findManifestErrors(routes, actions, RISK_MANIFEST)).toEqual([]);
  });
});
