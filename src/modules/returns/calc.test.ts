import { describe, expect, it } from "vitest";
import { creditDifference, lineValue, returnable, returnedByRef, returnTotal } from "./calc";
import { CONDITION_BUCKET, suggestedBucket } from "./labels";

describe("Retouren-Rechnung", () => {
  it("begrenzt die zurücknehmbare Menge auf ausgegeben minus bereits zurückgegeben", () => {
    expect(returnable("5", "2")).toBe("3.000");
    expect(returnable("5", "5")).toBe("0.000");
    expect(returnable("2", "3")).toBe("0.000");
    expect(returnable("1.5", "0.25")).toBe("1.250");
  });

  it("rundet Positionswerte kaufmännisch auf Cent und summiert", () => {
    expect(lineValue("3", "3.3333")).toBe("10.00");
    expect(lineValue("0.5", "1.99")).toBe("1.00");
    expect(returnTotal([{ quantity: "2", unitPrice: "189" }, { quantity: "1.5", unitPrice: "4.99" }])).toBe("385.49");
    expect(creditDifference("100.00", "95.50")).toBe("-4.50");
  });

  it("zählt bereits zurückgegebene Mengen je Bezugsposition, ohne die geänderte Position", () => {
    const items = [
      { id: "1", refId: "a", quantity: "1", status: "POSTED" },
      { id: "2", refId: "a", quantity: "2", status: "DRAFT" },
      { id: "3", refId: "a", quantity: "4", status: "CANCELLED" },
      { id: "4", refId: "b", quantity: "1", status: "POSTED" },
      { id: "5", refId: null, quantity: "9", status: "POSTED" },
    ];
    const m = returnedByRef(items, { countStatuses: ["POSTED", "DRAFT"], excludeItemId: "2" });
    expect(m.get("a")?.toFixed(3)).toBe("1.000");
    expect(m.get("b")?.toFixed(3)).toBe("1.000");
    expect(returnedByRef(items, { countStatuses: ["POSTED", "DRAFT"] }).get("a")?.toFixed(3)).toBe("3.000");
  });

  it("bucht je Zustand in die passende Bestandsart und schlägt die Quelle für Rücksendungen vor", () => {
    expect(CONDITION_BUCKET.RESALEABLE).toBe("UNRESTRICTED");
    expect(CONDITION_BUCKET.INSPECT).toBe("BLOCKED");
    expect(CONDITION_BUCKET.DAMAGED).toBe("DAMAGED");
    expect(suggestedBucket("DEFECT")).toBe("DAMAGED");
    expect(suggestedBucket("RECALL")).toBe("BLOCKED");
    expect(suggestedBucket("OVERSTOCK")).toBe("UNRESTRICTED");
  });
});
