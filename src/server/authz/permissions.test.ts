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

  it("erlaubt dem Lager Buchungen und Zählung, aber keine Stornos, Regeln oder Inventurbuchung", () => {
    expect([...permissionsForRoles(["LAGER"])].sort()).toEqual([
      "customer.read",
      "inventory.post",
      "inventory.read",
      "inventory.reserve",
      "label.print",
      "order.fulfill",
      "order.read",
      "price.read",
      "product.read",
      "purchase.read",
      "receiving.process",
      "return.customer",
      "return.read",
      "return.supplier",
      "space.read",
      "stocktaking.count",
    ]);
    expect([...permissionsForRoles(["VERKAUF"])].sort()).toEqual(["customer.manage", "customer.read", "inventory.read", "inventory.reserve", "label.print", "order.fulfill", "order.manage", "order.read", "pos.read", "pos.sell", "price.read", "product.read", "return.customer", "return.read", "space.read"]);
  });

  it("trennt Inventurzählung und Inventurbuchung", () => {
    expect(permissionsForRoles(["LAGER"]).has("stocktaking.manage")).toBe(false);
    expect(permissionsForRoles(["MARKTLEITUNG"]).has("stocktaking.manage")).toBe(true);
    expect(permissionsForRoles(["MARKTLEITUNG"]).has("inventory.reverse")).toBe(true);
  });

  it("trennt Preisantrag und Preisfreigabe (Vier-Augen-Prinzip)", () => {
    const einkauf = permissionsForRoles(["EINKAUF"]);
    expect(einkauf.has("price.manage")).toBe(true);
    expect(einkauf.has("price.approve")).toBe(false);
    expect(permissionsForRoles(["MARKTLEITUNG"]).has("price.approve")).toBe(true);
    expect(permissionsForRoles(["STAMMDATEN"]).has("price.manage")).toBe(false);
  });

  it("trennt Bestellung und Bestellfreigabe (Vier-Augen-Prinzip)", () => {
    const einkauf = permissionsForRoles(["EINKAUF"]);
    expect(einkauf.has("purchase.order")).toBe(true);
    expect(einkauf.has("supplier.manage")).toBe(true);
    expect(einkauf.has("purchase.approve")).toBe(false);
    expect(einkauf.has("purchase.settings")).toBe(false);
    expect(permissionsForRoles(["MARKTLEITUNG"]).has("purchase.approve")).toBe(true);
    expect(permissionsForRoles(["LAGER"]).has("purchase.order")).toBe(false);
    expect(permissionsForRoles(["VERKAUF"]).has("purchase.read")).toBe(false);
  });

  it("lässt den Verkauf Aufträge führen, aber keine Ware beim Lieferanten bestellen", () => {
    const verkauf = permissionsForRoles(["VERKAUF"]);
    expect(verkauf.has("order.manage")).toBe(true);
    expect(verkauf.has("order.fulfill")).toBe(true);
    expect(verkauf.has("purchase.order")).toBe(false);
    const einkauf = permissionsForRoles(["EINKAUF"]);
    expect(einkauf.has("order.read")).toBe(true);
    expect(einkauf.has("order.manage")).toBe(false);
    expect(permissionsForRoles(["LAGER"]).has("order.manage")).toBe(false);
    expect(permissionsForRoles(["STAMMDATEN"]).has("customer.read")).toBe(false);
  });

  it("lässt Einkauf und Marktleitung ABC/XYZ-Klassen übernehmen, die Stammdatenpflege nur lesen", () => {
    expect(permissionsForRoles(["EINKAUF"]).has("assortment.manage")).toBe(true);
    expect(permissionsForRoles(["MARKTLEITUNG"]).has("assortment.manage")).toBe(true);
    expect(permissionsForRoles(["STAMMDATEN"]).has("assortment.read")).toBe(true);
    expect(permissionsForRoles(["STAMMDATEN"]).has("assortment.manage")).toBe(false);
    expect(permissionsForRoles(["LAGER"]).has("assortment.read")).toBe(false);
    expect(permissionsForRoles(["VERKAUF"]).has("assortment.read")).toBe(false);
  });

  it("Retouren: Verkauf nimmt Kundenretouren an, Einkauf sendet an Lieferanten zurück, Lager beides", () => {
    expect(permissionsForRoles(["VERKAUF"]).has("return.customer")).toBe(true);
    expect(permissionsForRoles(["VERKAUF"]).has("return.supplier")).toBe(false);
    expect(permissionsForRoles(["EINKAUF"]).has("return.supplier")).toBe(true);
    expect(permissionsForRoles(["EINKAUF"]).has("return.customer")).toBe(false);
    expect(permissionsForRoles(["LAGER"]).has("return.customer")).toBe(true);
    expect(permissionsForRoles(["LAGER"]).has("return.supplier")).toBe(true);
    expect(permissionsForRoles(["STAMMDATEN"]).has("return.read")).toBe(false);
  });

  it("Flächen: alle Fachrollen sehen den Marktplan, planen dürfen Marktleitung und Einkauf", () => {
    for (const r of ["MARKTLEITUNG", "STAMMDATEN", "EINKAUF", "LAGER", "VERKAUF"]) expect(permissionsForRoles([r]).has("space.read")).toBe(true);
    expect(permissionsForRoles(["MARKTLEITUNG"]).has("space.manage")).toBe(true);
    expect(permissionsForRoles(["EINKAUF"]).has("space.manage")).toBe(true);
    expect(permissionsForRoles(["LAGER"]).has("space.manage")).toBe(false);
    expect(permissionsForRoles(["VERKAUF"]).has("space.manage")).toBe(false);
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

  it("Kasse: Verkauf kassiert, nur Marktleitung und Administration verwalten Kassen", () => {
    expect(permissionsForRoles(["VERKAUF"]).has("pos.sell")).toBe(true);
    expect(permissionsForRoles(["VERKAUF"]).has("pos.manage")).toBe(false);
    expect(permissionsForRoles(["MARKTLEITUNG"]).has("pos.manage")).toBe(true);
    expect(permissionsForRoles(["MARKTLEITUNG"]).has("pos.export")).toBe(true);
    expect(permissionsForRoles(["VERKAUF"]).has("pos.export")).toBe(false);
    for (const r of ["MARKTLEITUNG", "EINKAUF", "ADMIN"]) expect(permissionsForRoles([r]).has("report.read")).toBe(true);
    for (const r of ["VERKAUF", "LAGER", "STAMMDATEN"]) expect(permissionsForRoles([r]).has("report.read")).toBe(false);
    for (const r of ["STAMMDATEN", "EINKAUF", "LAGER"]) expect(permissionsForRoles([r]).has("pos.sell")).toBe(false);
  });
});
