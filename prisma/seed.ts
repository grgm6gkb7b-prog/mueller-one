/**
 * MÜLLER ONE – Demodaten (synthetisch)
 *
 * Legt einen klar gekennzeichneten DEMO-Mandanten an. Alle Namen, Marken, Lieferanten und
 * Artikel sind frei erfunden. GTINs verwenden das GS1-Präfix 29 (nur für den internen Gebrauch
 * reserviert), damit sie nicht mit realen Produkten kollidieren.
 *
 * Aufruf: npm run db:seed   (idempotent: ein vorhandener Demo-Mandant wird nicht verändert)
 */
import "dotenv/config";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { db } from "../src/server/db";
import { PERMISSIONS, SYSTEM_ROLES, ALL_PERMISSIONS } from "../src/server/authz/permissions";
import { calculateGtinCheckDigit } from "../src/modules/products/gtin";
import { insertProduct, loadLookups, resolveRefsFromLookups, type ServiceContext } from "../src/modules/products/service";
import { productFieldsSchema } from "../src/modules/products/schema";

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD ?? "Demo-Passwort-2026!";

export const DEMO_USERS = [
  { email: "admin@demo.mueller-one.local", name: "Anna Admin (Demo)", roles: ["ADMIN"] },
  { email: "stammdaten@demo.mueller-one.local", name: "Stefan Stammdaten (Demo)", roles: ["STAMMDATEN"] },
  { email: "einkauf@demo.mueller-one.local", name: "Eva Einkauf (Demo)", roles: ["EINKAUF"] },
  { email: "lager@demo.mueller-one.local", name: "Lars Lager (Demo)", roles: ["LAGER"] },
];

function demoGtin(serial: number): string {
  const body = "29" + String(serial).padStart(10, "0");
  return body + calculateGtinCheckDigit(body);
}

export async function ensurePermissions() {
  for (const [key, def] of Object.entries(PERMISSIONS)) {
    await db.permission.upsert({
      where: { key },
      create: { key, module: def.module, description: def.description },
      update: { module: def.module, description: def.description },
    });
  }
}

/** Legt die Systemrollen einer Organisation an bzw. gleicht ihre Rechte ab. */
export async function ensureRoles(organizationId: string) {
  const permissions = await db.permission.findMany({ where: { key: { in: ALL_PERMISSIONS } } });
  const byKey = new Map(permissions.map((p) => [p.key, p.id]));
  for (const role of SYSTEM_ROLES) {
    const r = await db.role.upsert({
      where: { organizationId_key: { organizationId, key: role.key } },
      create: { organizationId, key: role.key, name: role.name, description: role.description, isSystem: true },
      update: { name: role.name, description: role.description },
    });
    await db.rolePermission.deleteMany({ where: { roleId: r.id } });
    await db.rolePermission.createMany({ data: role.permissions.map((p) => ({ roleId: r.id, permissionId: byKey.get(p)! })) });
  }
}

export async function createUser(organizationId: string, email: string, name: string, password: string, roleKeys: string[]) {
  const id = randomUUID();
  await db.user.create({ data: { id, email, name, emailVerified: true, organizationId } });
  await db.account.create({
    data: { id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: await hashPassword(password) },
  });
  const roles = await db.role.findMany({ where: { organizationId, key: { in: roleKeys } } });
  await db.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) });
  return id;
}

type DemoProduct = {
  nr: string;
  name: string;
  cat: string;
  unit: string;
  brand: string;
  tax?: string;
  status?: "DRAFT" | "ACTIVE";
  assortment?: "CORE" | "SUPPLEMENTARY" | "SEASONAL" | "SPECIAL_ORDER";
  season?: string;
  short?: string;
  long?: string;
  mpn?: string;
  supplier?: string;
  supplierNr?: string;
  ek?: string;
  min?: string;
  target?: string;
  safety?: string;
  wbz?: number;
  loc?: string;
  gtin?: boolean;
  purchaseUnit?: string;
  factor?: string;
  serial?: boolean;
  abc?: "A" | "B" | "C";
};

const PRODUCTS: DemoProduct[] = [
  // Werkzeuge
  { nr: "100001", name: "Akku-Bohrschrauber 18 V, 2 Akkus", cat: "1010", unit: "STK", brand: "ProFix", short: "18-V-Bohrschrauber mit 2 × 2,0 Ah Akku und Ladegerät", long: "Zweigang-Getriebe, 21 Drehmomentstufen, LED-Arbeitslicht, im Transportkoffer.", mpn: "PF-BS18-2", supplier: "L1001", supplierNr: "WGN-44811", ek: "79.90", min: "4", target: "12", safety: "2", wbz: 5, loc: "A-01-03", serial: true, abc: "A" },
  { nr: "100002", name: "Schlagbohrmaschine 750 W", cat: "1010", unit: "STK", brand: "ProFix", short: "Schlagbohrmaschine mit Tiefenanschlag", mpn: "PF-SB750", supplier: "L1001", supplierNr: "WGN-44812", ek: "42.50", min: "3", target: "8", wbz: 5, loc: "A-01-04", serial: true, abc: "B" },
  { nr: "100003", name: "Winkelschleifer 125 mm, 900 W", cat: "1010", unit: "STK", brand: "ProFix", mpn: "PF-WS125", supplier: "L1001", ek: "38.00", min: "3", target: "10", wbz: 5, loc: "A-01-05", abc: "B" },
  { nr: "100010", name: "Bit-Set 32-teilig", cat: "1020", unit: "STK", brand: "ProFix", short: "Bits PH/PZ/TX/Schlitz mit Magnethalter", supplier: "L1001", ek: "6.20", min: "10", target: "30", wbz: 5, loc: "A-02-01", abc: "A" },
  { nr: "100011", name: "Zollstock Holz 2 m", cat: "1020", unit: "STK", brand: "MessFix", supplier: "L1001", ek: "2.10", min: "15", target: "40", wbz: 5, loc: "A-02-02" },
  { nr: "100012", name: "Wasserwaage Aluminium 60 cm", cat: "1020", unit: "STK", brand: "MessFix", supplier: "L1001", ek: "8.40", min: "5", target: "15", wbz: 7, loc: "A-02-03" },
  { nr: "100020", name: "Universalschrauben 4 × 40 mm, 200 Stück", cat: "1030", unit: "PAK", brand: "BauStark", short: "Teilgewinde, verzinkt, Torx 20", supplier: "L1001", ek: "3.95", min: "20", target: "60", wbz: 5, loc: "A-03-01", abc: "A" },
  { nr: "100021", name: "Dübel Nylon 8 mm, 100 Stück", cat: "1030", unit: "PAK", brand: "BauStark", supplier: "L1001", ek: "2.80", min: "15", target: "50", wbz: 5, loc: "A-03-02" },
  // Sanitär
  { nr: "200001", name: "Einhebel-Waschtischarmatur Chrom", cat: "2010", unit: "STK", brand: "AquaLine", short: "Keramikkartusche, inkl. Ablaufgarnitur", supplier: "L1002", supplierNr: "SG-7781", ek: "34.90", min: "2", target: "6", wbz: 10, loc: "B-01-01", abc: "B" },
  { nr: "200002", name: "Brausegarnitur mit Stange 90 cm", cat: "2010", unit: "STK", brand: "AquaLine", supplier: "L1002", ek: "24.50", min: "2", target: "6", wbz: 10, loc: "B-01-02" },
  { nr: "200010", name: "HT-Rohr DN 50, 1 m", cat: "2020", unit: "STK", brand: "RohrTec", supplier: "L1002", ek: "2.15", min: "20", target: "60", wbz: 7, loc: "B-02-01", abc: "A" },
  { nr: "200011", name: "Kupferrohr 15 mm, Meterware", cat: "2020", unit: "M", brand: "RohrTec", short: "Halbharte Stange, Zuschnitt auf Wunsch", supplier: "L1002", ek: "6.80", min: "25", target: "100", wbz: 7, loc: "B-02-03", purchaseUnit: "STK", factor: "5" },
  { nr: "200012", name: "Pressfitting Bogen 90°, 15 mm", cat: "2020", unit: "STK", brand: "RohrTec", supplier: "L1002", ek: "1.95", min: "20", target: "80", wbz: 7, loc: "B-02-04" },
  // Elektro
  { nr: "300001", name: "LED-Leuchtmittel E27, 8,5 W, warmweiß", cat: "3010", unit: "STK", brand: "VoltPlus", short: "Ersetzt 60 W, 806 lm, 2700 K", supplier: "L1003", supplierNr: "EV-1203", ek: "1.45", min: "30", target: "120", wbz: 4, loc: "C-01-01", abc: "A" },
  { nr: "300002", name: "LED-Leuchtmittel GU10, 4,9 W, 3er-Pack", cat: "3010", unit: "PAK", brand: "VoltPlus", supplier: "L1003", ek: "3.60", min: "15", target: "50", wbz: 4, loc: "C-01-02" },
  { nr: "300010", name: "Mantelleitung NYM-J 3 × 1,5 mm², Meterware", cat: "3020", unit: "M", brand: "VoltPlus", supplier: "L1003", ek: "0.62", min: "100", target: "500", wbz: 4, loc: "C-02-01", purchaseUnit: "ROL", factor: "100", abc: "A" },
  { nr: "300011", name: "Schalterdose Unterputz, 10 Stück", cat: "3020", unit: "PAK", brand: "VoltPlus", supplier: "L1003", ek: "2.30", min: "10", target: "40", wbz: 4, loc: "C-02-02" },
  { nr: "300012", name: "Steckdosenleiste 6-fach mit Schalter", cat: "3020", unit: "STK", brand: "VoltPlus", supplier: "L1003", ek: "7.90", min: "5", target: "20", wbz: 4, loc: "C-02-03" },
  // Garten
  { nr: "400001", name: "Rasenmäher Elektro 1.600 W, 38 cm", cat: "4010", unit: "STK", brand: "GartenGlück", assortment: "SEASONAL", season: "Frühjahr", short: "Schnitthöhe 6-fach verstellbar, 45 l Fangkorb", supplier: "L1004", supplierNr: "GG-RM38", ek: "119.00", min: "2", target: "8", wbz: 14, loc: "D-01-01", serial: true, abc: "B" },
  { nr: "400002", name: "Gartenschlauch 1/2 Zoll, 25 m", cat: "4010", unit: "STK", brand: "GartenGlück", assortment: "SEASONAL", season: "Frühjahr", supplier: "L1004", ek: "14.20", min: "5", target: "20", wbz: 14, loc: "D-01-02" },
  { nr: "400003", name: "Astschere Bypass 70 cm", cat: "4010", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "16.80", min: "3", target: "10", wbz: 14, loc: "D-01-03" },
  { nr: "400010", name: "Blumenerde torfreduziert, 40 l", cat: "4020", unit: "SACK", brand: "GrünWerk", tax: "2", short: "Für Balkon- und Kübelpflanzen", supplier: "L1004", ek: "3.10", min: "40", target: "160", wbz: 7, loc: "Außen-01", abc: "A" },
  { nr: "400011", name: "Rasendünger mit Langzeitwirkung, 10 kg", cat: "4020", unit: "SACK", brand: "GrünWerk", assortment: "SEASONAL", season: "Frühjahr", supplier: "L1004", ek: "17.50", min: "10", target: "40", wbz: 7, loc: "Außen-02" },
  { nr: "400020", name: "Thuja 'Smaragd', 80–100 cm, im Topf", cat: "4030", unit: "STK", brand: "GrünWerk", tax: "2", assortment: "SEASONAL", season: "Frühjahr", supplier: "L1004", ek: "6.90", min: "20", target: "80", wbz: 7, loc: "Gärtnerei" },
  // Baustoffe
  { nr: "500001", name: "Zement CEM II 32,5 R, 25 kg", cat: "5010", unit: "SACK", brand: "BauStark", short: "Portlandkompositzement für Beton und Mörtel", supplier: "L1005", supplierNr: "BSH-Z25", ek: "4.25", min: "40", target: "200", safety: "20", wbz: 3, loc: "Außen-10", purchaseUnit: "PAL", factor: "40", abc: "A" },
  { nr: "500002", name: "Fliesenkleber flexibel, 25 kg", cat: "5010", unit: "SACK", brand: "BauStark", supplier: "L1005", ek: "9.80", min: "20", target: "80", wbz: 3, loc: "Außen-11" },
  { nr: "500010", name: "OSB-Platte 18 mm, 2.500 × 1.250 mm", cat: "5020", unit: "STK", brand: "HolzKontor", supplier: "L1005", ek: "21.40", min: "20", target: "60", wbz: 5, loc: "Holzhalle-01", abc: "B" },
  { nr: "500011", name: "Konstruktionsvollholz 60 × 80 mm, 3 m", cat: "5020", unit: "STK", brand: "HolzKontor", supplier: "L1005", ek: "9.60", min: "30", target: "120", wbz: 5, loc: "Holzhalle-02" },
  { nr: "500020", name: "Mineralwolle Klemmfilz WLG 035, 120 mm", cat: "5030", unit: "M2", brand: "DämmPro", short: "Rolle mit 5,0 m²", supplier: "L1005", ek: "4.10", min: "50", target: "200", wbz: 5, loc: "Halle-03", purchaseUnit: "ROL", factor: "5" },
  // Bewusst unvollständige Datensätze (zeigen den Data Quality Score)
  { nr: "900001", name: "Kabelbinder sortiert", cat: "", unit: "PAK", brand: "", tax: "", status: "DRAFT", gtin: false },
  { nr: "900002", name: "Gartenstuhl Klappbar", cat: "4010", unit: "STK", brand: "GartenGlück", status: "DRAFT", assortment: "SEASONAL", min: "10", target: "5" },
];

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.SEED_ALLOW_PRODUCTION !== "1") {
    throw new Error("Demodaten werden in Produktion nicht angelegt (SEED_ALLOW_PRODUCTION=1 zum Erzwingen).");
  }
  await ensurePermissions();

  const existing = await db.organization.findFirst({ where: { isDemo: true } });
  if (existing) {
    await ensureRoles(existing.id);
    console.log(`Demo-Mandant „${existing.name}“ ist bereits vorhanden – Artikel bleiben unverändert, Rollen abgeglichen.`);
    return;
  }

  const org = await db.organization.create({ data: { name: "Baumarkt Müller – DEMODATEN", isDemo: true } });
  const orgId = org.id;

  const store = await db.store.create({ data: { organizationId: orgId, code: "M01", name: "Hauptmarkt (Demo)", street: "Musterstraße 1", postalCode: "12345", city: "Musterstadt" } });
  const sales = await db.warehouse.create({ data: { storeId: store.id, code: "VK", name: "Verkaufsfläche" } });
  const outdoor = await db.warehouse.create({ data: { storeId: store.id, code: "AL", name: "Außenlager / Baustoffhof" } });
  await db.warehouseLocation.createMany({
    data: [
      { warehouseId: sales.id, code: "A-01-03", zone: "Werkzeug" },
      { warehouseId: sales.id, code: "B-01-01", zone: "Sanitär" },
      { warehouseId: sales.id, code: "C-01-01", zone: "Elektro" },
      { warehouseId: outdoor.id, code: "Außen-10", zone: "Baustoffe" },
    ],
  });

  await ensureRoles(orgId);
  const userIds: string[] = [];
  for (const u of DEMO_USERS) userIds.push(await createUser(orgId, u.email, u.name, DEMO_PASSWORD, u.roles));

  await db.taxCode.createMany({
    data: [
      { organizationId: orgId, key: "1", description: "Regelsteuersatz", ratePercent: "19.00" },
      { organizationId: orgId, key: "2", description: "Ermäßigter Steuersatz", ratePercent: "7.00" },
      { organizationId: orgId, key: "0", description: "Steuerfrei", ratePercent: "0.00" },
    ],
  });

  await db.productUnit.createMany({
    data: [
      { organizationId: orgId, code: "STK", name: "Stück", uneceCode: "H87" },
      { organizationId: orgId, code: "PAK", name: "Packung", uneceCode: "PK" },
      { organizationId: orgId, code: "SACK", name: "Sack", uneceCode: "BG" },
      { organizationId: orgId, code: "KAR", name: "Karton", uneceCode: "CT" },
      { organizationId: orgId, code: "PAL", name: "Palette", uneceCode: "PF" },
      { organizationId: orgId, code: "ROL", name: "Rolle", uneceCode: "RO" },
      { organizationId: orgId, code: "M", name: "Meter", uneceCode: "MTR", decimals: 2 },
      { organizationId: orgId, code: "M2", name: "Quadratmeter", uneceCode: "MTK", decimals: 2 },
      { organizationId: orgId, code: "M3", name: "Kubikmeter", uneceCode: "MTQ", decimals: 3 },
      { organizationId: orgId, code: "KG", name: "Kilogramm", uneceCode: "KGM", decimals: 3 },
      { organizationId: orgId, code: "L", name: "Liter", uneceCode: "LTR", decimals: 3 },
    ],
  });

  const tree: [string, string, [string, string][]][] = [
    ["10", "Werkzeuge", [["1010", "Elektrowerkzeuge"], ["1020", "Handwerkzeuge"], ["1030", "Befestigungstechnik"]]],
    ["20", "Sanitär", [["2010", "Armaturen"], ["2020", "Rohre und Fittings"]]],
    ["30", "Elektro", [["3010", "Leuchtmittel"], ["3020", "Installationsmaterial"]]],
    ["40", "Garten", [["4010", "Gartengeräte und -bedarf"], ["4020", "Erden und Dünger"], ["4030", "Pflanzen"]]],
    ["50", "Baustoffe", [["5010", "Zement und Mörtel"], ["5020", "Holz und Platten"], ["5030", "Dämmstoffe"]]],
  ];
  for (const [code, name, children] of tree) {
    const parent = await db.productCategory.create({ data: { organizationId: orgId, code, name, path: code, level: 0 } });
    for (const [childCode, childName] of children) {
      await db.productCategory.create({ data: { organizationId: orgId, parentId: parent.id, code: childCode, name: childName, path: `${code}/${childCode}`, level: 1 } });
    }
  }

  await db.supplier.createMany({
    data: [
      { organizationId: orgId, supplierNumber: "L1001", name: "Werkzeug-Großhandel Nord (Demo)", city: "Musterhafen" },
      { organizationId: orgId, supplierNumber: "L1002", name: "Sanitär-Großhandel Süd (Demo)", city: "Beispielheim" },
      { organizationId: orgId, supplierNumber: "L1003", name: "Elektro-Vertrieb West (Demo)", city: "Teststadt" },
      { organizationId: orgId, supplierNumber: "L1004", name: "Gartenbedarf Ost (Demo)", city: "Grünhausen" },
      { organizationId: orgId, supplierNumber: "L1005", name: "Baustoffhandel Mitte (Demo)", city: "Steinfeld" },
    ],
  });

  const lookups = await loadLookups(orgId);
  const ctx: ServiceContext = { userId: userIds[0], userName: "Demodaten-Seed", organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  const unitId = (code: string) => lookups.units.find((u) => u.code === code)?.id ?? null;

  let serial = 1;
  for (const p of PRODUCTS) {
    const supplier = p.supplier ? lookups.suppliers.find((s) => s.supplierNumber === p.supplier) : undefined;
    const fields = productFieldsSchema.parse({
      articleNumber: p.nr,
      name: p.name,
      shortDescription: p.short ?? null,
      longDescription: p.long ?? null,
      brand: p.brand || null,
      manufacturer: p.brand ? `${p.brand} Demo-Hersteller` : null,
      manufacturerArticleNumber: p.mpn ?? null,
      gtin: p.gtin === false ? null : demoGtin(serial++),
      additionalBarcodes: [],
      categoryId: p.cat ? lookups.categories.find((c) => c.code === p.cat)?.id ?? null : null,
      taxCodeId: p.tax === "" ? null : lookups.taxCodes.find((t) => t.key === (p.tax ?? "1"))?.id ?? null,
      baseUnitId: unitId(p.unit),
      salesUnitId: unitId(p.unit),
      purchaseUnitId: p.purchaseUnit ? unitId(p.purchaseUnit) : unitId(p.unit),
      purchaseUnitFactor: p.factor ?? "1",
      status: p.status ?? "ACTIVE",
      assortmentType: p.assortment ?? "CORE",
      season: p.season ?? null,
      serialNumberRequired: p.serial ?? false,
      minStock: p.min ?? null,
      safetyStock: p.safety ?? null,
      targetStock: p.target ?? null,
      replenishmentDays: p.wbz ?? null,
      defaultLocation: p.loc ?? null,
      abcClass: p.abc ?? null,
      suppliers: supplier
        ? [{ supplierId: supplier.id, supplierArticleNumber: p.supplierNr ?? null, isPreferred: true, listPurchasePrice: p.ek ?? null, minOrderQuantity: null, leadTimeDays: p.wbz ?? null }]
        : [],
    });
    const { refs } = resolveRefsFromLookups(lookups, fields);
    await db.$transaction((tx) => insertProduct(tx, ctx, fields, refs!));
  }

  console.log(`Demo-Mandant angelegt: ${PRODUCTS.length} Artikel, ${DEMO_USERS.length} Benutzer.`);
  console.log(`Anmeldung z. B. mit ${DEMO_USERS[0].email} / Passwort aus SEED_DEMO_PASSWORD (Standard: ${DEMO_PASSWORD === "Demo-Passwort-2026!" ? DEMO_PASSWORD : "gesetzt"})`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
