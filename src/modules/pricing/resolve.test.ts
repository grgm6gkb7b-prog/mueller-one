import { describe, expect, it } from "vitest";
import { pickPrice, type PriceCandidate } from "./resolve";

const C = "central";
const S = "store";
const t = (iso: string) => new Date(iso);
let n = 0;
const price = (p: Partial<PriceCandidate>): PriceCandidate => ({
  id: `p${++n}`,
  priceListId: C,
  type: "REGULAR",
  status: "APPROVED",
  grossPrice: "1.00",
  effectiveFrom: t("2026-01-01T00:00:00Z"),
  validTo: null,
  createdAt: t("2026-01-01T00:00:00Z"),
  ...p,
});

describe("Gültiger Preis zu einem Zeitpunkt", () => {
  const old = price({ grossPrice: "9.99" });
  const next = price({ grossPrice: "10.99", effectiveFrom: t("2026-12-15T06:00:00Z"), createdAt: t("2026-12-08T10:00:00Z") });

  it("wechselt genau zum Gültigkeitsbeginn", () => {
    expect(pickPrice([old, next], t("2026-12-15T05:59:59.999Z"), C).effective?.grossPrice).toBe("9.99");
    expect(pickPrice([old, next], t("2026-12-15T06:00:00.000Z"), C).effective?.grossPrice).toBe("10.99");
  });

  it("ignoriert nicht freigegebene und zurückgezogene Preise", () => {
    const pending = price({ grossPrice: "1.11", status: "PENDING_APPROVAL", effectiveFrom: null, createdAt: t("2026-02-01T00:00:00Z") });
    const cancelled = price({ grossPrice: "2.22", status: "CANCELLED", effectiveFrom: t("2026-02-01T00:00:00Z") });
    expect(pickPrice([old, pending, cancelled], t("2026-06-01T00:00:00Z"), C).effective?.grossPrice).toBe("9.99");
  });

  it("Aktionspreis gilt nur im Zeitraum, danach wieder der Normalpreis", () => {
    const promo = price({ type: "PROMOTION", grossPrice: "7.99", effectiveFrom: t("2026-03-01T00:00:00Z"), validTo: t("2026-03-08T00:00:00Z") });
    expect(pickPrice([old, promo], t("2026-02-28T23:59:59Z"), C).effective?.grossPrice).toBe("9.99");
    const during = pickPrice([old, promo], t("2026-03-05T00:00:00Z"), C);
    expect(during.effective?.grossPrice).toBe("7.99");
    expect(during.regular?.grossPrice).toBe("9.99");
    expect(pickPrice([old, promo], t("2026-03-08T00:00:00Z"), C).effective?.grossPrice).toBe("9.99");
  });

  it("bei gleichem Beginn gewinnt der zuletzt angelegte Preis", () => {
    const a = price({ grossPrice: "5.00", createdAt: t("2026-01-01T00:00:00Z") });
    const b = price({ grossPrice: "6.00", createdAt: t("2026-01-02T00:00:00Z") });
    expect(pickPrice([b, a], t("2026-05-01T00:00:00Z"), C).effective?.grossPrice).toBe("6.00");
  });

  it("lokaler Preis übersteuert den zentralen, Aktion übersteuert beide", () => {
    const local = price({ priceListId: S, grossPrice: "8.49" });
    expect(pickPrice([old, local], t("2026-05-01T00:00:00Z"), C, S)).toMatchObject({ effective: { grossPrice: "8.49" }, isLocal: true });
    expect(pickPrice([old, local], t("2026-05-01T00:00:00Z"), C).effective?.grossPrice).toBe("9.99");
    const promo = price({ type: "PROMOTION", grossPrice: "6.99", validTo: t("2027-01-01T00:00:00Z") });
    expect(pickPrice([old, local, promo], t("2026-05-01T00:00:00Z"), C, S)).toMatchObject({ effective: { grossPrice: "6.99" }, isLocal: false });
  });

  it("liefert null ohne gültigen Preis", () => {
    expect(pickPrice([next], t("2026-01-01T00:00:00Z"), C).effective).toBeNull();
  });
});
