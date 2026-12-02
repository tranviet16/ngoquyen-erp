import { describe, expect, it } from "vitest";
import { formatDate, formatDateTime } from "../format";

// Production runs in UTC; these must hold whatever time zone the test runner uses.
describe("date formatting in Vietnam time", () => {
  it("shows a timestamp in Vietnam time, not the server's UTC", () => {
    const out = formatDateTime("2026-12-02T02:09:00Z");
    expect(out).toContain("09:09");
    expect(out).toContain("02/12/2026");
  });

  it("moves an evening UTC timestamp to the next Vietnamese day", () => {
    expect(formatDateTime("2026-12-01T18:30:00Z")).toContain("01:30");
    expect(formatDateTime("2026-12-01T18:30:00Z")).toContain("02/12/2026");
    expect(formatDate("2026-12-01T18:30:00Z")).toBe("02/12/2026");
  });

  it("keeps business dates stored at UTC midnight on the same day", () => {
    expect(formatDate(new Date("2026-02-10T00:00:00Z"))).toBe("10/02/2026");
    expect(formatDate("2026-02-10")).toBe("10/02/2026");
  });
});
