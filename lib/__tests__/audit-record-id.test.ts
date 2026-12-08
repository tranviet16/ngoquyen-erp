import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditRecordId, NON_ID_PRIMARY_KEYS } from "@/lib/audit-record-id";

function readSchema(): string {
  return readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8").replace(/\r\n/g, "\n");
}

/** Primary-key columns of every model in prisma/schema.prisma, in key order. */
function primaryKeysFromSchema(schema: string): Map<string, string[]> {
  const keys = new Map<string, string[]>();
  for (const [, model, body] of schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)) {
    const compound = body.match(/^\s*@@id\(\[([^\]]+)\]/m);
    const fields = compound
      ? compound[1].split(",").map((field) => field.trim())
      : [...body.matchAll(/^\s+(\w+)\s+\S+[^\n]*\s@id\b/gm)].map((m) => m[1]);
    keys.set(model, fields);
  }
  return keys;
}

describe("auditRecordId", () => {
  it("lists exactly the schema models whose primary key is not `id`", () => {
    const schema = readSchema();
    const fromSchema = primaryKeysFromSchema(schema);
    // Every `model X` header must be parsed; a header the parser misses would hide its key.
    expect(fromSchema.size).toBe(schema.match(/^model\s+\w+/gm)?.length);
    expect(fromSchema.size).toBeGreaterThan(0);
    for (const [model, fields] of fromSchema) {
      expect(fields.length, `${model} has no primary key`).toBeGreaterThan(0);
    }
    const nonId = Object.fromEntries(
      [...fromSchema].filter(([, fields]) => fields.join() !== "id"),
    );
    expect(NON_ID_PRIMARY_KEYS).toEqual(nonId);
  });

  it("uses `id` for ordinary models", () => {
    expect(auditRecordId("Project", { id: 7, name: "x" })).toBe("7");
    expect(auditRecordId("Role", { id: "role-a" })).toBe("role-a");
  });

  it("uses the bare value of a single non-id key", () => {
    expect(auditRecordId("ProjectSettings", { projectId: 42, vatPct: "0.1" })).toBe("42");
  });

  it("joins composite key values with ':' in key order", () => {
    expect(
      auditRecordId("ModulePermission", { level: "read", moduleKey: "du-an", userId: "u1" }),
    ).toBe("u1:du-an");
    expect(auditRecordId("ProjectPermission", { projectId: 3, userId: "u1" })).toBe("u1:3");
    expect(auditRecordId("BankDescriptionRuleProject", { related: false, projectId: 9, ruleId: 4 })).toBe("4:9");
  });

  it("returns null when a key part is missing", () => {
    expect(auditRecordId("Project", { name: "no id selected" })).toBeNull();
    expect(auditRecordId("ModulePermission", { userId: "u1" })).toBeNull();
    expect(auditRecordId("Project", null)).toBeNull();
  });
});
