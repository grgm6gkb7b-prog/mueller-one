import { db } from "@/server/db";
import { ALL_PERMISSIONS, SYSTEM_ROLES, type PermissionKey } from "@/server/authz/permissions";
import type { ServiceContext } from "@/modules/products/service";
import { ensurePermissions, ensureRoles } from "@/server/setup/organization";

/** Leert alle Tabellen der Testdatenbank (TRUNCATE umgeht die Lösch-Trigger bewusst – nur für Tests). */
export async function resetDatabase() {
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
}

export type TestOrg = {
  id: string;
  units: Record<string, string>;
  taxCodes: Record<string, string>;
  categories: Record<string, string>;
  suppliers: Record<string, string>;
  ctx: (roleKey?: string) => ServiceContext;
};

/** Legt eine Organisation mit Stammdaten-Grundlagen an (synthetische Baumarktdaten). */
export async function createTestOrg(name = "Testmarkt"): Promise<TestOrg> {
  await ensurePermissions();
  const org = await db.organization.create({ data: { name, isDemo: true } });
  await ensureRoles(org.id);

  const units: Record<string, string> = {};
  for (const [code, label] of [["STK", "Stück"], ["SACK", "Sack"], ["PAL", "Palette"], ["M", "Meter"], ["ROL", "Rolle"]]) {
    units[code] = (await db.productUnit.create({ data: { organizationId: org.id, code, name: label } })).id;
  }
  const taxCodes: Record<string, string> = {};
  for (const [key, rate] of [["1", "19.00"], ["2", "7.00"]]) {
    taxCodes[key] = (await db.taxCode.create({ data: { organizationId: org.id, key, description: `USt ${rate}`, ratePercent: rate } })).id;
  }
  const categories: Record<string, string> = {};
  const tools = await db.productCategory.create({ data: { organizationId: org.id, code: "10", name: "Werkzeuge", path: "10" } });
  categories["10"] = tools.id;
  categories["1010"] = (await db.productCategory.create({ data: { organizationId: org.id, parentId: tools.id, code: "1010", name: "Elektrowerkzeuge", path: "10/1010", level: 1 } })).id;
  const building = await db.productCategory.create({ data: { organizationId: org.id, code: "50", name: "Baustoffe", path: "50" } });
  categories["50"] = building.id;
  categories["5010"] = (await db.productCategory.create({ data: { organizationId: org.id, parentId: building.id, code: "5010", name: "Zement", path: "50/5010", level: 1 } })).id;
  const suppliers: Record<string, string> = {};
  for (const nr of ["L1", "L2"]) {
    suppliers[nr] = (await db.supplier.create({ data: { organizationId: org.id, supplierNumber: nr, name: `Lieferant ${nr}` } })).id;
  }

  const ctx = (roleKey = "ADMIN"): ServiceContext => {
    const perms: PermissionKey[] = roleKey === "ADMIN" ? ALL_PERMISSIONS : [...(SYSTEM_ROLES.find((r) => r.key === roleKey)?.permissions ?? [])];
    return { userId: `user-${roleKey.toLowerCase()}`, userName: `Test ${roleKey}`, organizationId: org.id, permissions: new Set(perms) };
  };
  return { id: org.id, units, taxCodes, categories, suppliers, ctx };
}

let gtinSerial = 1;
export function testGtin(): string {
  const body = "29" + String(gtinSerial++).padStart(10, "0");
  let sum = 0;
  for (let i = body.length - 1, pos = 0; i >= 0; i--, pos++) sum += Number(body[i]) * (pos % 2 === 0 ? 3 : 1);
  return body + ((10 - (sum % 10)) % 10);
}

export function productInput(org: TestOrg, overrides: Record<string, unknown> = {}) {
  return {
    articleNumber: "T-" + Math.random().toString(36).slice(2, 9).toUpperCase(),
    name: "Zement CEM II 25 kg",
    shortDescription: "Portlandkompositzement",
    longDescription: "Für Beton und Mörtel",
    brand: "BauStark",
    manufacturer: "BauStark Test",
    manufacturerArticleNumber: "BS-Z25",
    gtin: testGtin(),
    additionalBarcodes: [],
    categoryId: org.categories["5010"],
    taxCodeId: org.taxCodes["1"],
    baseUnitId: org.units.SACK,
    salesUnitId: org.units.SACK,
    purchaseUnitId: org.units.PAL,
    purchaseUnitFactor: "40",
    status: "ACTIVE",
    assortmentType: "CORE",
    minStock: "40",
    safetyStock: "20",
    targetStock: "200",
    replenishmentDays: 3,
    defaultLocation: "Außen-10",
    suppliers: [{ supplierId: org.suppliers.L1, supplierArticleNumber: "Z-25", isPreferred: true, listPurchasePrice: "4.25", minOrderQuantity: null, leadTimeDays: 3 }],
    ...overrides,
  };
}

export type TestLocations = { storeId: string; warehouseId: string; outdoorId: string; A: string; B: string; C: string; OUT: string };

/** Legt einen Markt mit Verkaufsfläche (Lagerplätze A, B, C) und Außenlager (OUT) an. */
export async function createTestLocations(org: TestOrg): Promise<TestLocations> {
  const store = await db.store.create({ data: { organizationId: org.id, code: "M01", name: "Testmarkt" } });
  const wh = await db.warehouse.create({ data: { storeId: store.id, code: "VK", name: "Verkaufsfläche" } });
  const out = await db.warehouse.create({ data: { storeId: store.id, code: "AL", name: "Außenlager" } });
  const loc = async (warehouseId: string, code: string) => (await db.warehouseLocation.create({ data: { warehouseId, code } })).id;
  return { storeId: store.id, warehouseId: wh.id, outdoorId: out.id, A: await loc(wh.id, "A-01"), B: await loc(wh.id, "B-01"), C: await loc(wh.id, "C-01"), OUT: await loc(out.id, "Außen-10") };
}

let keySerial = 0;
/** Eindeutiger Idempotenzschlüssel für Tests */
export function key(prefix = "k"): string {
  return `${prefix}-${Date.now().toString(36)}-${(keySerial++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
