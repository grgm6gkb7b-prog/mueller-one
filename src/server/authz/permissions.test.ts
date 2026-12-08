import { describe, expect, it } from "vitest";
import { requirePermission } from "./guard";
import { ALL_PERMISSIONS, PERMISSIONS, SYSTEM_ROLES, permissionsForRoles } from "./permissions";
import { ForbiddenError } from "../errors";

describe("Berechtigungskonzept", () => {
  it("verwendet in allen Rollen nur definierte Rechte", () => {
    for (const role of SYSTEM_ROLES) for (const p of role.permissions) expect(PERMISSIONS).toHaveProperty(p);
  });

  it("gibt der Administration alle Rechte", () => {
    expect([...permissionsForRoles(["ADMIN"])].sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it("erlaubt Lager und Verkauf nur das Lesen von Artikeln", () => {
    expect([...permissionsForRoles(["LAGER"])]).toEqual(["product.read"]);
    expect([...permissionsForRoles(["VERKAUF"])]).toEqual(["product.read"]);
  });

  it("erlaubt dem Einkauf Pflege, aber keine Statusänderung und keinen Import", () => {
    const p = permissionsForRoles(["EINKAUF"]);
    expect(p.has("product.update")).toBe(true);
    expect(p.has("product.status")).toBe(false);
    expect(p.has("product.import")).toBe(false);
  });

  it("vereinigt Rechte mehrerer Rollen", () => {
    const p = permissionsForRoles(["LAGER", "EINKAUF"]);
    expect(p.has("product.update")).toBe(true);
  });

  it("wirft eine verständliche Fehlermeldung bei fehlendem Recht", () => {
    expect(() => requirePermission({ permissions: new Set(["product.read"]) }, "product.create")).toThrow(ForbiddenError);
    expect(() => requirePermission({ permissions: new Set(["product.read"]) }, "product.create")).toThrow(/Artikel anlegen/);
  });
});
