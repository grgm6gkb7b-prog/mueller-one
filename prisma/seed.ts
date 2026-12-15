import { randomUUID } from "node:crypto";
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
import { db } from "../src/server/db";
import { ALL_PERMISSIONS } from "../src/server/authz/permissions";
import { createUser, ensurePermissions, ensureRoles } from "../src/server/setup/organization";
import { calculateGtinCheckDigit } from "../src/modules/products/gtin";
import { insertProduct, loadLookups, resolveRefsFromLookups, type ServiceContext } from "../src/modules/products/service";
import { productFieldsSchema } from "../src/modules/products/schema";
import { suggestGross } from "../src/modules/pricing/calc";
import { ensurePricingSetup, loadPriceLists } from "../src/modules/pricing/data";
import { proposePrice, updatePricingParams } from "../src/modules/pricing/service";
import { ensureDefaultTemplate } from "../src/modules/labels/service";
import { createManualPosting } from "../src/modules/inventory/service";
import { createReservation } from "../src/modules/inventory/reservations";
import { addToReceipt, closeShift, completeReceipt, getShift, openShift } from "../src/modules/pos/service";
import { createReceipt, postReceipt, scanReceiptItem } from "../src/modules/receiving/service";
import { createInvoice, getInvoice, removeInvoiceItem, submitInvoice, updateInvoice, updateInvoiceItem } from "../src/modules/purchasing/invoices";
import { createCondition } from "../src/modules/purchasing/conditions";
import { addOrderItem, cancelOrder, confirmOrder, createOrder, markOrdered, submitOrder } from "../src/modules/purchasing/orders";
import { buildSuggestions, createOrdersFromSuggestion } from "../src/modules/purchasing/suggestions";
import { createCustomer } from "../src/modules/sales/customers";
import { addSalesItem, confirmSalesOrder, createSalesOrder, getSalesOrder } from "../src/modules/sales/orders";
import { addCustomerReturnItem, createCustomerReturn, postCustomerReturn } from "../src/modules/returns/customer";
import { addSupplierReturnItem, createSupplierReturn, shipSupplierReturn } from "../src/modules/returns/supplier";
import { addPlacement, createFixture, updateFloor } from "../src/modules/space/service";
import { seedYear } from "./seed-year";

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD ?? "Demo-Passwort-2026!";

export const DEMO_USERS = [
  { email: "admin@demo.mueller-one.local", name: "Anna Admin (Demo)", roles: ["ADMIN"] },
  { email: "stammdaten@demo.mueller-one.local", name: "Stefan Stammdaten (Demo)", roles: ["STAMMDATEN"] },
  { email: "einkauf@demo.mueller-one.local", name: "Eva Einkauf (Demo)", roles: ["EINKAUF"] },
  { email: "lager@demo.mueller-one.local", name: "Lars Lager (Demo)", roles: ["LAGER"] },
  { email: "marktleitung@demo.mueller-one.local", name: "Mira Marktleitung (Demo)", roles: ["MARKTLEITUNG"] },
  { email: "verkauf@demo.mueller-one.local", name: "Vera Verkauf (Demo)", roles: ["VERKAUF"] },
];

function demoGtin(serial: number): string {
  const body = "29" + String(serial).padStart(10, "0");
  return body + calculateGtinCheckDigit(body);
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
    const added = await ensureDemoUsers(existing.id);
    const priced = await seedPricing(existing.id);
    const stocked = await seedInventory(existing.id);
    const ordered = await seedPurchasing(existing.id);
    const invoices = await seedInvoices(existing.id);
    const history = await seedSupplierHistory(existing.id);
    const conditions = await seedConditions(existing.id);
    const sold = await seedSales(existing.id);
    const histories = await seedSalesHistory(existing.id);
    const returns = await seedReturns(existing.id);
    const fixtures = await seedSpace(existing.id);
    const registers = await seedPos(existing.id);
    const posSales = await seedPosSales(existing.id);
    await seedLinks(existing.id);
    const yearBons = process.env.SEED_SKIP_YEAR === "1" ? 0 : await seedYear(existing.id);
    if (yearBons) console.log(`Jahresverlauf ergänzt: ${yearBons} Kassenbons.`);
    console.log(
      `Demo-Mandant „${existing.name}“ ist bereits vorhanden – Artikel bleiben unverändert, Rollen abgeglichen` +
        (added ? `, ${added} Benutzer ergänzt` : "") +
        (priced ? `, Demopreise für ${priced} Artikel angelegt` : "") +
        (stocked ? `, Anfangsbestände für ${stocked} Artikel gebucht` : "") +
        (ordered ? `, ${ordered} Demobestellungen angelegt` : "") +
        (invoices ? `, ${invoices} Demo-Rechnung zur Prüfung angelegt` : "") +
        (history ? `, ${history} Lieferhistorien für die Lieferantenbewertung` : "") +
        (conditions ? `, ${conditions} Einkaufskonditionen angelegt` : "") +
        (sold ? `, ${sold} Demo-Kundenaufträge angelegt` : "") +
        (histories ? `, Absatzhistorie für ${histories} Artikel gebucht` : "") +
        (returns ? `, ${returns} Demo-Retouren angelegt` : "") +
        (fixtures ? `, Marktplan mit ${fixtures} Regalen angelegt` : "") +
        (registers ? `, ${registers} Demokasse angelegt` : "") +
        (posSales ? `, ${posSales} Demo-Tagesabschlüsse gebucht` : "") +
        ".",
    );
    return;
  }

  const org = await db.organization.create({ data: { name: "Baumarkt Müller – DEMODATEN", isDemo: true, legalName: "Baumarkt Müller GmbH (Demo)", street: "Musterstraße 1", postalCode: "12345", city: "Musterstadt", country: "DEU", taxNumber: "12/345/67890", vatId: "DE000000000" } });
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

  const priced = await seedPricing(orgId);
  const stocked = await seedInventory(orgId);
  const ordered = await seedPurchasing(orgId);
  const invoices = await seedInvoices(orgId);
  const history = await seedSupplierHistory(orgId);
  const conditions = await seedConditions(orgId);
  const sold = await seedSales(orgId);
  const histories = await seedSalesHistory(orgId);
  const returns = await seedReturns(orgId);
  const fixtures = await seedSpace(orgId);
  const registers = await seedPos(orgId);
  const posSales = await seedPosSales(orgId);
  await seedLinks(orgId);
  const yearBons = process.env.SEED_SKIP_YEAR === "1" ? 0 : await seedYear(orgId);
  if (yearBons) console.log(`Jahresverlauf: ${yearBons} Kassenbons.`);
  console.log(`Demo-Mandant angelegt: ${PRODUCTS.length} Artikel, ${DEMO_USERS.length} Benutzer, Demopreise für ${priced} Artikel, Anfangsbestand für ${stocked} Artikel, ${ordered} Demobestellungen, ${invoices} Demo-Rechnung zur Prüfung, ${history} rückdatierte Lieferungen, ${conditions} Einkaufskonditionen, ${sold} Demo-Kundenaufträge, Absatzhistorie für ${histories} Artikel, ${returns} Demo-Retouren, Marktplan mit ${fixtures} Regalen, ${registers} Kasse (TSE-Simulation) mit ${posSales} Demo-Tagesabschlüssen.`);
  console.log(`Anmeldung z. B. mit ${DEMO_USERS[0].email} / Passwort aus SEED_DEMO_PASSWORD (Standard: ${DEMO_PASSWORD === "Demo-Passwort-2026!" ? DEMO_PASSWORD : "gesetzt"})`);
}

async function ensureDemoUsers(orgId: string): Promise<number> {
  let added = 0;
  for (const u of DEMO_USERS) {
    if (!(await db.user.findUnique({ where: { email: u.email } }))) {
      await createUser(orgId, u.email, u.name, DEMO_PASSWORD, u.roles);
      added++;
    }
  }
  return added;
}

/** Grundpreisangaben (Füllmenge je Verkaufseinheit) für Demoartikel */
const CONTENT: Record<string, [string, "KG" | "L" | "M" | "M2"]> = {
  "500001": ["25", "KG"],
  "500002": ["25", "KG"],
  "400010": ["40", "L"],
  "400011": ["10", "KG"],
  "400002": ["25", "M"],
  "500020": ["5", "M2"],
};

/**
 * DEMODATEN Preise: Normalpreise aus Einstand und Zielspanne, eine geplante Preiserhöhung,
 * eine laufende Aktion und ein Freigabeantrag mit negativer Marge (Vier-Augen-Prinzip).
 * Läuft nur, wenn der Mandant noch keine Preise hat.
 */
async function seedPricing(orgId: string): Promise<number> {
  if (await db.price.count({ where: { organizationId: orgId } })) return 0;
  await ensurePricingSetup(orgId);
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const byRole = (key: string) => users.find((u) => u.roles.some((r) => r.role.key === key))!;
  const admin = byRole("ADMIN");
  const purchasing = byRole("EINKAUF");
  const ctxFor = (u: typeof admin): ServiceContext => ({ userId: u.id, userName: u.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) });
  await ensureDefaultTemplate(orgId, { userId: admin.id, userName: admin.name });
  const { central } = await loadPriceLists(orgId);
  const products = await db.product.findMany({
    where: { organizationId: orgId, status: "ACTIVE" },
    include: { taxCode: true, supplierProducts: { where: { isActive: true, isPreferred: true } } },
    orderBy: { articleNumber: "asc" },
  });

  let count = 0;
  for (const p of products) {
    const ek = p.supplierProducts[0]?.listPurchasePrice?.toString();
    if (!ek || !p.taxCode) continue;
    const content = CONTENT[p.articleNumber];
    if (content) await updatePricingParams(ctxFor(admin), p.id, { contentQuantity: content[0], contentUnit: content[1], conditions: [] });
    const gross = suggestGross(ek, p.assortmentType === "SEASONAL" ? "40" : "35", p.taxCode.ratePercent.toString(), "NINE");
    await proposePrice(ctxFor(admin), p.id, { priceListId: central.id, type: "REGULAR", grossPrice: gross, reason: "Erstpreis (Demodaten)" });
    count++;
  }

  const find = (nr: string) => products.find((p) => p.articleNumber === nr);
  const inDays = (days: number, hour = 6) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + days);
    d.setUTCHours(hour, 0, 0, 0);
    return d.toISOString();
  };
  // Geplante Preiserhöhung (Zement, +4 %) in einer Woche
  const cement = find("500001");
  if (cement) await proposePrice(ctxFor(purchasing), cement.id, { priceListId: central.id, type: "REGULAR", grossPrice: "8.09", validFrom: inDays(7), reason: "Lieferant erhöht EK (Demodaten)" });
  // Laufende Aktion (Akku-Bohrschrauber) für 14 Tage
  const drill = find("100001");
  if (drill) await proposePrice(ctxFor(admin), drill.id, { priceListId: central.id, type: "PROMOTION", grossPrice: "119.00", validTo: inDays(14, 23), reason: "Winteraktion (Demodaten)" });
  // Abverkauf unter Einstand → Freigabeantrag des Einkaufs, Entscheidung durch die Marktleitung
  const hose = find("400002");
  if (hose) await proposePrice(ctxFor(purchasing), hose.id, { priceListId: central.id, type: "REGULAR", grossPrice: "12.99", reason: "Abverkauf Saisonende (Demodaten)" });
  return count;
}

/**
 * DEMODATEN Bestand: fehlende Lagerplätze aus den Standardlagerplätzen der Artikel, Anfangsbestände
 * (einige bewusst unter Mindestbestand), eine Reservierung und ein Wareneingang in Erfassung.
 * Läuft nur, wenn der Mandant noch keine Bestandsbuchungen hat.
 */
async function seedInventory(orgId: string): Promise<number> {
  if (await db.stockPosting.count({ where: { organizationId: orgId } })) return 0;
  const warehouses = await db.warehouse.findMany({ where: { store: { organizationId: orgId } } });
  const sales = warehouses.find((w) => w.code === "VK");
  const outdoor = warehouses.find((w) => w.code === "AL");
  if (!sales || !outdoor) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const admin = users.find((u) => u.roles.some((r) => r.role.key === "ADMIN")) ?? users[0];
  const ctx: ServiceContext = { userId: admin.id, userName: admin.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };

  const products = await db.product.findMany({ where: { organizationId: orgId, status: "ACTIVE" }, orderBy: { articleNumber: "asc" } });
  const codes = [...new Set(products.map((p) => p.defaultLocation).filter((c): c is string => Boolean(c)))];
  const existing = await db.warehouseLocation.findMany({ where: { warehouseId: { in: [sales.id, outdoor.id] } } });
  for (const code of codes) {
    if (existing.some((l) => l.code === code)) continue;
    const indoor = /^[A-D]-/.test(code);
    await db.warehouseLocation.create({ data: { warehouseId: indoor ? sales.id : outdoor.id, code, zone: indoor ? "Verkauf" : "Außenbereich" } });
  }
  const locations = await db.warehouseLocation.findMany({ where: { warehouseId: { in: [sales.id, outdoor.id] } } });
  const locId = (code: string | null) => locations.find((l) => l.code === code)?.id ?? locations[0].id;

  let n = 0;
  for (const p of products) {
    const target = Number(p.targetStock ?? 10);
    // Jeder vierte Artikel liegt unter dem Mindestbestand – zeigt den Filter „Unter Mindestbestand“
    const qty = n % 4 === 3 ? Math.max(1, Math.floor(Number(p.minStock ?? 2) / 2)) : Math.max(1, Math.round(target * 0.7));
    await createManualPosting(ctx, { type: "OPENING_BALANCE", idempotencyKey: `seed-opening-${p.id}`, productId: p.id, locationId: locId(p.defaultLocation), quantity: String(qty), reason: "Anfangsbestand (Demodaten)" });
    n++;
  }

  const drill = products.find((p) => p.articleNumber === "100001");
  if (drill) {
    await createReservation(ctx, { idempotencyKey: "seed-reservation-1", productId: drill.id, locationId: locId(drill.defaultLocation), quantity: "2", reference: "Kunde Mustermann, Abholung Freitag (Demodaten)", expiresAt: null });
  }

  const supplier = await db.supplier.findFirst({ where: { organizationId: orgId, supplierNumber: "L1001" } });
  if (supplier) {
    const receipt = await createReceipt(ctx, { supplierId: supplier.id, deliveryNoteNumber: "LS-DEMO-4711", deliveryNoteDate: null, purchaseOrderReference: "B-DEMO-0815", locationId: locId("A-01-03"), note: "Demodaten" });
    for (const [nr, qty, damaged] of [["100010", "12", false], ["100020", "24", false], ["100011", "1", true]] as const) {
      await scanReceiptItem(ctx, receipt.id, { code: nr, quantity: qty, damaged });
    }
  }
  return n;
}

const SUPPLIER_CONDITIONS: Record<string, { contactPerson: string; orderEmail: string; customerNumber: string; minOrderValue: string; freeFreightFrom: string; leadTimeDays: number; paymentTerms: string }> = {
  L1001: { contactPerson: "Frau Beispiel", orderEmail: "bestellung@werkzeug-nord.example", customerNumber: "K-20417", minOrderValue: "150.00", freeFreightFrom: "500.00", leadTimeDays: 5, paymentTerms: "30 Tage netto, 14 Tage 2 % Skonto" },
  L1002: { contactPerson: "Herr Muster", orderEmail: "auftrag@sanitaer-sued.example", customerNumber: "4711-08", minOrderValue: "100.00", freeFreightFrom: "400.00", leadTimeDays: 7, paymentTerms: "30 Tage netto" },
  L1003: { contactPerson: "Frau Probe", orderEmail: "order@elektro-west.example", customerNumber: "EW-1203", minOrderValue: "75.00", freeFreightFrom: "300.00", leadTimeDays: 4, paymentTerms: "14 Tage netto" },
  L1004: { contactPerson: "Herr Test", orderEmail: "bestellung@garten-ost.example", customerNumber: "GO-55", minOrderValue: "250.00", freeFreightFrom: "750.00", leadTimeDays: 10, paymentTerms: "Valuta 60 Tage" },
  L1005: { contactPerson: "Frau Demo", orderEmail: "dispo@baustoff-mitte.example", customerNumber: "BM-9001", minOrderValue: "300.00", freeFreightFrom: "1000.00", leadTimeDays: 3, paymentTerms: "30 Tage netto, 10 Tage 3 % Skonto" },
};

/**
 * DEMODATEN Einkauf: Lieferantenkonditionen, Mindestbestellmengen, etwas Absatz für den
 * Tagesbedarf und drei Bestellungen (in Lieferung mit Auftragsbestätigung, wartet auf Freigabe
 * durch die Marktleitung, Entwurf aus dem Bestellvorschlag). Läuft nur ohne vorhandene Bestellungen.
 */
async function seedPurchasing(orgId: string): Promise<number> {
  if (await db.purchaseOrder.count({ where: { organizationId: orgId } })) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const buyer = users.find((u) => u.roles.some((r) => r.role.key === "EINKAUF")) ?? users[0];
  const ctx: ServiceContext = { userId: buyer.id, userName: buyer.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };

  const suppliers = await db.supplier.findMany({ where: { organizationId: orgId } });
  const sup = (nr: string) => suppliers.find((s) => s.supplierNumber === nr);
  for (const s of suppliers) {
    const c = SUPPLIER_CONDITIONS[s.supplierNumber];
    if (c && s.leadTimeDays === null) await db.supplier.update({ where: { id: s.id }, data: { ...c, version: { increment: 1 } } });
  }
  const products = await db.product.findMany({ where: { organizationId: orgId }, include: { supplierProducts: true } });
  const find = (nr: string) => products.find((p) => p.articleNumber === nr);
  for (const [nr, moq] of [["500001", "40"], ["300010", "100"], ["400010", "20"]] as const) {
    const link = find(nr)?.supplierProducts.find((sp) => sp.isPreferred);
    if (link && link.minOrderQuantity === null) await db.supplierProduct.update({ where: { id: link.id }, data: { minOrderQuantity: moq } });
  }

  // Etwas Absatz der A-Artikel, damit der Bestellvorschlag einen Tagesbedarf zeigt
  const balances = await db.stockBalance.findMany({ where: { organizationId: orgId, bucket: "UNRESTRICTED", quantity: { gt: 0 } } });
  for (const nr of ["100010", "100020", "300010", "400010", "500001"]) {
    const p = find(nr);
    const b = p && balances.find((x) => x.productId === p.id);
    if (!p || !b) continue;
    const qty = Math.floor(Number(b.quantity) * 0.3);
    if (qty < 1) continue;
    await createManualPosting(ctx, { type: "SALE", idempotencyKey: `seed-sale-${p.id}`, productId: p.id, locationId: b.locationId, quantity: String(qty), reason: "Verkauf (Demodaten)" });
  }

  let n = 0;
  const location = await db.warehouseLocation.findFirst({ where: { warehouse: { store: { organizationId: orgId } }, code: "WE-01" } })
    ?? (await db.warehouseLocation.findFirst({ where: { warehouse: { store: { organizationId: orgId } }, isActive: true }, orderBy: { createdAt: "asc" } }));
  if (!location) return 0;
  const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

  // 1) Elektro: aus dem Bestellvorschlag, unter der Freigabeschwelle → automatisch freigegeben, übermittelt, bestätigt
  const elektro = sup("L1003");
  if (elektro) {
    const s = await buildSuggestions(ctx, { supplierId: elektro.id });
    const lines = s.groups.flatMap((g) => g.lines.map((l) => ({ productId: l.productId, supplierId: elektro.id, quantity: l.quantity })));
    if (lines.length) {
      const [created] = await createOrdersFromSuggestion(ctx, { lines, deliveryLocationId: location.id });
      const submitted = await submitOrder(ctx, created.id);
      if (submitted.status === "APPROVED") {
        await markOrdered(ctx, created.id);
        await confirmOrder(ctx, created.id, { confirmationNumber: "AB-DEMO-2207", confirmedDeliveryDate: inDays(3) });
      }
      n++;
    }
  }
  // 2) Baustoffe: Holzbestellung über der Freigabeschwelle → wartet auf die Marktleitung
  const bau = sup("L1005");
  const osb = find("500010");
  const kvh = find("500011");
  if (bau && osb && kvh) {
    const order = await createOrder(ctx, { supplierId: bau.id, deliveryLocationId: location.id, expectedDeliveryDate: inDays(7), note: "Bitte mit Ladekran anliefern (Demodaten)" });
    await addOrderItem(ctx, order.id, { productId: osb.id, orderQuantity: "100", orderUnitId: null, unitPrice: null, note: null });
    await addOrderItem(ctx, order.id, { productId: kvh.id, orderQuantity: "60", orderUnitId: null, unitPrice: null, note: null });
    await submitOrder(ctx, order.id);
    n++;
  }
  // 3) Garten: Entwurf aus dem Bestellvorschlag zur weiteren Bearbeitung
  const garten = sup("L1004");
  if (garten) {
    const s = await buildSuggestions(ctx, { supplierId: garten.id });
    const lines = s.groups.flatMap((g) => g.lines.slice(0, 2).map((l) => ({ productId: l.productId, supplierId: garten.id, quantity: l.quantity })));
    if (lines.length) {
      await createOrdersFromSuggestion(ctx, { lines, deliveryLocationId: location.id });
      n++;
    }
  }
  return n;
}

/**
 * DEMODATEN Rechnungsprüfung: Sanitärbestellung, vollständig geliefert. Eine Rechnung über die
 * Brausegarnituren mit höherem Preis als bestellt wartet auf die Freigabe durch die Marktleitung;
 * die Pressfittings sind noch nicht berechnet. Läuft nur ohne vorhandene Rechnungen.
 */
async function seedInvoices(orgId: string): Promise<number> {
  if (await db.supplierInvoice.count({ where: { organizationId: orgId } })) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const buyer = users.find((u) => u.roles.some((r) => r.role.key === "EINKAUF"));
  const supplier = await db.supplier.findFirst({ where: { organizationId: orgId, supplierNumber: "L1002" } });
  const products = await db.product.findMany({ where: { organizationId: orgId, articleNumber: { in: ["200002", "200012"] } } });
  const shower = products.find((p) => p.articleNumber === "200002");
  const fitting = products.find((p) => p.articleNumber === "200012");
  const location = await db.warehouseLocation.findFirst({ where: { warehouse: { store: { organizationId: orgId } }, code: "B-01-01" } });
  if (!buyer || !supplier || !shower || !fitting || !location) return 0;
  const ctx: ServiceContext = { userId: buyer.id, userName: buyer.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

  const order = await createOrder(ctx, { supplierId: supplier.id, deliveryLocationId: location.id, expectedDeliveryDate: day(-3), note: null });
  await addOrderItem(ctx, order.id, { productId: shower.id, orderQuantity: "10", orderUnitId: null, unitPrice: null, note: null });
  await addOrderItem(ctx, order.id, { productId: fitting.id, orderQuantity: "50", orderUnitId: null, unitPrice: null, note: null });
  if ((await submitOrder(ctx, order.id)).status !== "APPROVED") return 0;
  await markOrdered(ctx, order.id);
  const receipt = await createReceipt(ctx, { supplierId: supplier.id, deliveryNoteNumber: "LS-DEMO-SAN-31", deliveryNoteDate: day(-2), purchaseOrderId: order.id, locationId: location.id, note: "Demodaten" });
  await scanReceiptItem(ctx, receipt.id, { productId: shower.id, quantity: "10" });
  await scanReceiptItem(ctx, receipt.id, { productId: fitting.id, quantity: "50" });
  await postReceipt(ctx, receipt.id);

  const inv = await createInvoice(ctx, { purchaseOrderId: order.id, supplierInvoiceNumber: "RE-SAN-2026-0815", invoiceDate: day(-1), dueDate: day(29), note: "Demodaten" });
  const showerLine = inv.lines.find((l) => l.productId === shower.id)!;
  const fittingLine = inv.lines.find((l) => l.productId === fitting.id);
  if (fittingLine) await removeInvoiceItem(ctx, inv.id, fittingLine.id);
  await updateInvoiceItem(ctx, inv.id, showerLine.id, { quantity: "10", unitPrice: "25.90", note: null });
  const draft = await getInvoice(ctx, inv.id);
  await updateInvoice(ctx, inv.id, { supplierInvoiceNumber: "RE-SAN-2026-0815", invoiceDate: day(-1), dueDate: day(29), printedGrossTotal: draft.match.gross, surchargeNet: null, note: "Demodaten", version: draft.version });
  await submitInvoice(ctx, inv.id);
  return 1;
}

/**
 * DEMODATEN Lieferantenbewertung: rückdatierte, vollständig gelieferte Bestellungen der letzten Monate.
 * Elektro liefert pünktlich und genau, Baustoffe einmal verspätet und einmal zu wenig, Garten verspätet
 * und mit beschädigter Ware. Läuft nur, solange es diese Bestellungen noch nicht gibt.
 */
const RATING_NOTE = "Demodaten Lieferantenbewertung";
type HistoryOrder = { supplier: string; daysAgo: number; lateDays: number; lines: [string, number, number, number][] };
// [Artikelnummer, bestellt, geliefert einwandfrei, geliefert beschädigt]
const RATING_HISTORY: HistoryOrder[] = [
  { supplier: "L1003", daysAgo: 160, lateDays: 0, lines: [["300011", 20, 20, 0], ["300012", 10, 10, 0]] },
  { supplier: "L1003", daysAgo: 95, lateDays: -1, lines: [["300011", 20, 20, 0]] },
  { supplier: "L1003", daysAgo: 40, lateDays: 0, lines: [["300012", 10, 10, 0]] },
  { supplier: "L1005", daysAgo: 150, lateDays: 0, lines: [["500011", 30, 30, 0], ["500020", 50, 50, 0]] },
  { supplier: "L1005", daysAgo: 75, lateDays: 2, lines: [["500011", 30, 30, 0]] },
  { supplier: "L1005", daysAgo: 25, lateDays: 0, lines: [["500020", 50, 45, 0]] },
  { supplier: "L1004", daysAgo: 120, lateDays: 5, lines: [["400003", 10, 8, 2], ["400002", 20, 20, 0]] },
  { supplier: "L1004", daysAgo: 50, lateDays: 3, lines: [["400003", 10, 10, 0]] },
];

async function seedSupplierHistory(orgId: string): Promise<number> {
  if (await db.purchaseOrder.count({ where: { organizationId: orgId, note: RATING_NOTE } })) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const buyer = users.find((u) => u.roles.some((r) => r.role.key === "EINKAUF"));
  const location = await db.warehouseLocation.findFirst({ where: { warehouse: { store: { organizationId: orgId } }, code: "WE-01" } })
    ?? (await db.warehouseLocation.findFirst({ where: { warehouse: { store: { organizationId: orgId } }, isActive: true }, orderBy: { createdAt: "asc" } }));
  if (!buyer || !location) return 0;
  const ctx: ServiceContext = { userId: buyer.id, userName: buyer.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  const suppliers = await db.supplier.findMany({ where: { organizationId: orgId } });
  const products = await db.product.findMany({ where: { organizationId: orgId, articleNumber: { in: [...new Set(RATING_HISTORY.flatMap((h) => h.lines.map((l) => l[0])))] } } });
  const at = (daysAgo: number, hour: number) => new Date(Date.now() - daysAgo * 86_400_000 + (hour - 12) * 3_600_000);
  const dayOf = (d: Date) => d.toISOString().slice(0, 10);
  let n = 0;
  for (const h of RATING_HISTORY) {
    const supplier = suppliers.find((s) => s.supplierNumber === h.supplier);
    const lines = h.lines.map(([nr, ordered, ok, damaged]) => ({ product: products.find((p) => p.articleNumber === nr), ordered, ok, damaged }));
    if (!supplier || lines.some((l) => !l.product)) continue;
    const orderedAt = { now: at(h.daysAgo + 7, 9) };
    const delivered = at(h.daysAgo, 10);
    const due = dayOf(at(h.daysAgo + h.lateDays, 12));
    const order = await createOrder(ctx, { supplierId: supplier.id, deliveryLocationId: location.id, expectedDeliveryDate: due, note: RATING_NOTE }, orderedAt);
    for (const l of lines) await addOrderItem(ctx, order.id, { productId: l.product!.id, orderQuantity: String(l.ordered), orderUnitId: null, unitPrice: null, note: null }, orderedAt);
    if ((await submitOrder(ctx, order.id, orderedAt)).status !== "APPROVED") continue;
    await markOrdered(ctx, order.id, orderedAt);
    const receipt = await createReceipt(ctx, { supplierId: supplier.id, deliveryNoteNumber: `LS-DEMO-${h.supplier}-${h.daysAgo}`, deliveryNoteDate: dayOf(delivered), purchaseOrderId: order.id, locationId: location.id, note: RATING_NOTE }, { now: delivered });
    // Mengen der Liste sind Bestelleinheiten; der Wareneingang zählt in Basiseinheiten
    const factors = new Map((await db.purchaseOrderItem.findMany({ where: { orderId: order.id } })).map((i) => [i.productId, Number(i.orderUnitFactor)]));
    for (const l of lines) {
      const f = factors.get(l.product!.id) ?? 1;
      if (l.ok) await scanReceiptItem(ctx, receipt.id, { productId: l.product!.id, quantity: String(l.ok * f) });
      if (l.damaged) await scanReceiptItem(ctx, receipt.id, { productId: l.product!.id, quantity: String(l.damaged * f), damaged: true });
    }
    await postReceipt(ctx, receipt.id, { now: delivered });
    // Unterlieferung: Rückstand wird nicht nachgeliefert, Bestellung mit Restmenge abschließen
    if (lines.some((l) => l.ok + l.damaged < l.ordered)) await cancelOrder(ctx, order.id, { reason: "Rückstand storniert (Demodaten)" }, { now: delivered });
    n++;
  }
  return n;
}

/**
 * DEMODATEN Konditionen: Zementstaffel und ein Monats-Aktionspreis für Fliesenkleber beim Baustoffhandel,
 * dazu eine zweistufige Jahresbonusstaffel. Läuft nur, solange es noch keine Konditionen gibt.
 */
async function seedConditions(orgId: string): Promise<number> {
  if (await db.supplierCondition.count({ where: { organizationId: orgId } })) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const buyer = users.find((u) => u.roles.some((r) => r.role.key === "EINKAUF"));
  const supplier = await db.supplier.findFirst({ where: { organizationId: orgId, supplierNumber: "L1005" } });
  const products = await db.product.findMany({ where: { organizationId: orgId, articleNumber: { in: ["500001", "500002"] } } });
  const cement = products.find((p) => p.articleNumber === "500001");
  const glue = products.find((p) => p.articleNumber === "500002");
  if (!buyer || !supplier || !cement || !glue) return 0;
  const ctx: ServiceContext = { userId: buyer.id, userName: buyer.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  const next = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const year = today.slice(0, 4);
  const items = [
    { kind: "TIER_PRICE", productId: cement.id, minQuantity: "200", netPrice: "4.05", note: "Staffel ab 5 Paletten (Demodaten)" },
    { kind: "TIER_PRICE", productId: cement.id, minQuantity: "400", netPrice: "3.95", note: "Staffel ab 10 Paletten (Demodaten)" },
    { kind: "TIER_PRICE", productId: glue.id, minQuantity: "0", netPrice: "9.20", validFrom: monthStart, validTo: next, note: "Aktionspreis Fliesenkleber (Demodaten)" },
    { kind: "BONUS", thresholdAmount: "1000", percent: "1", validFrom: `${year}-01-01`, validTo: `${year}-12-31`, note: "Jahresbonus (Demodaten)" },
    { kind: "BONUS", thresholdAmount: "5000", percent: "2", validFrom: `${year}-01-01`, validTo: `${year}-12-31`, note: "Jahresbonus (Demodaten)" },
  ];
  for (const i of items) await createCondition(ctx, supplier.id, i);
  return items.length;
}

/**
 * DEMODATEN Verkauf: drei erfundene Kunden, ein Angebot, ein bestätigter Auftrag mit Reservierung
 * und ein Auftrag in Erfassung. Läuft nur, solange der Mandant noch keine Kunden hat.
 */
async function seedSales(orgId: string): Promise<number> {
  if (await db.customer.count({ where: { organizationId: orgId } })) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const seller = users.find((u) => u.roles.some((r) => r.role.key === "VERKAUF")) ?? users[0];
  const ctx: ServiceContext = { userId: seller.id, userName: seller.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  const products = await db.product.findMany({ where: { organizationId: orgId, status: { in: ["ACTIVE", "PHASE_OUT"] } } });
  const find = (nr: string) => products.find((p) => p.articleNumber === nr);
  const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  // Positionen ohne Verkaufspreis überspringen, damit der Seed auch mit unvollständigen Demopreisen läuft
  const add = async (orderId: string, nr: string, quantity: string, discountPercent = "0") => {
    const p = find(nr);
    if (!p) return;
    await addSalesItem(ctx, orderId, { productId: p.id, quantity, discountPercent }).catch(() => undefined);
  };

  const dach = await createCustomer(ctx, { type: "BUSINESS", name: "Dachdeckerei Beispiel GmbH (Demo)", contactPerson: "Herr Probe", phone: "0000 123456", email: "dach@example.invalid", street: "Musterweg 1", postalCode: "00000", city: "Demostadt", vatId: "DE000000000", note: "Demodaten" });
  const erika = await createCustomer(ctx, { type: "PRIVATE", name: "Erika Beispiel (Demo)", phone: "0000 654321", street: "Gartenstraße 5", postalCode: "00000", city: "Demostadt", note: "Demodaten" });
  const max = await createCustomer(ctx, { type: "PRIVATE", name: "Max Probe (Demo)", email: "max@example.invalid", city: "Demodorf", note: "Demodaten" });

  // 1) Gewerbekunde: bestätigter Auftrag mit Rabatt, reserviert soweit Bestand frei ist
  const o1 = await createSalesOrder(ctx, { customerId: dach.id, fulfillment: "PICKUP", requestedDate: inDays(2), customerReference: "Baustelle Lindenweg (Demo)" });
  await add(o1.id, "500001", "20", "5");
  await add(o1.id, "500010", "10", "5");
  if ((await getSalesOrder(ctx, o1.id)).items.length) await confirmSalesOrder(ctx, o1.id);
  // 2) Privatkundin: Angebot für die Gartensaison
  const o2 = await createSalesOrder(ctx, { customerId: erika.id, kind: "QUOTE", fulfillment: "DELIVERY", requestedDate: inDays(10), note: "Lieferung bitte vormittags (Demodaten)" });
  await add(o2.id, "400010", "15");
  await add(o2.id, "400011", "4");
  // 3) Auftrag in Erfassung
  const o3 = await createSalesOrder(ctx, { customerId: max.id });
  await add(o3.id, "300010", "6");
  return 3;
}

/**
 * DEMODATEN Absatzhistorie für die Sortimentsanalyse: zwölf Perioden zu 30 Tagen rückwirkend gebucht
 * (Index 0 = jüngste Periode). Ein rückdatierter Anfangsbestand in gleicher Höhe sorgt dafür, dass der
 * heutige Bestand unverändert bleibt. Läuft nur einmal je Mandant (Idempotenzschlüssel).
 */
const SALES_HISTORY: Record<string, number[]> = {
  "500001": [42, 38, 45, 40, 44, 39, 41, 43, 40, 38, 42, 44], // Zement: gleichmäßig, hoher Umsatz
  "100020": [25, 22, 27, 24, 26, 23, 25, 28, 24, 22, 26, 25], // Schrauben: gleichmäßig
  "300010": [80, 95, 70, 85, 90, 75, 88, 92, 78, 84, 86, 80], // Mantelleitung: gleichmäßig
  "300001": [30, 34, 26, 31, 28, 25, 22, 27, 33, 29, 31, 35], // LED E27
  "100001": [6, 9, 3, 4, 2, 5, 3, 4, 6, 2, 3, 8], // Akkuschrauber: schwankend, Weihnachtsgeschäft
  "500010": [12, 0, 30, 8, 0, 25, 0, 14, 40, 0, 6, 0], // OSB: Projektgeschäft, unregelmäßig
  "500011": [0, 10, 0, 20, 5, 0, 30, 0, 0, 15, 0, 0], // KVH: unregelmäßig
  "400010": [0, 0, 5, 20, 40, 60, 90, 120, 80, 10, 0, 0], // Blumenerde: Saison
  "400011": [0, 0, 0, 5, 10, 15, 25, 40, 30, 5, 0, 0], // Rasendünger: Saison
  "400001": [0, 0, 0, 1, 2, 4, 6, 5, 2, 0, 0, 0], // Rasenmäher: Saison
  "100011": [8, 7, 9, 6, 8, 7, 9, 8, 7, 8, 6, 9], // Zollstock
  "200010": [4, 6, 5, 3, 5, 4, 6, 5, 4, 5, 3, 4], // HT-Rohr
};

async function seedSalesHistory(orgId: string): Promise<number> {
  if (await db.stockPosting.count({ where: { organizationId: orgId, idempotencyKey: { startsWith: "M:seed-hist-" } } })) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId } });
  const ctx: ServiceContext = { userId: users[0].id, userName: users[0].name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  const products = await db.product.findMany({ where: { organizationId: orgId, articleNumber: { in: Object.keys(SALES_HISTORY) } } });
  const fallback = await db.warehouseLocation.findFirst({ where: { warehouse: { store: { organizationId: orgId } }, isActive: true }, orderBy: { createdAt: "asc" } });
  const now = Date.now();
  let n = 0;
  for (const p of products) {
    const series = SALES_HISTORY[p.articleNumber];
    const balance = await db.stockBalance.findFirst({ where: { organizationId: orgId, productId: p.id, bucket: "UNRESTRICTED" }, orderBy: { quantity: "desc" } });
    const locationId = balance?.locationId ?? fallback?.id;
    if (!locationId) continue;
    const total = series.reduce((a, b) => a + b, 0);
    const at = (days: number) => ({ now: new Date(now - days * 86_400_000) });
    await createManualPosting(ctx, { type: "OPENING_BALANCE", idempotencyKey: `seed-hist-ob-${p.id}`, productId: p.id, locationId, quantity: String(total), reason: "Demodaten: Vorjahresbestand für die Absatzhistorie" }, at(372));
    for (const [i, q] of series.entries()) {
      if (q <= 0) continue;
      await createManualPosting(ctx, { type: "SALE", idempotencyKey: `seed-hist-${p.id}-${i}`, productId: p.id, locationId, quantity: String(q), reason: "Verkauf (Demodaten)" }, at(i * 30 + 10));
    }
    n++;
  }
  return n;
}

/**
 * DEMODATEN Retouren: eine gebuchte Kundenretoure (defekter Akkuschrauber, gesperrt zur Prüfung) und
 * eine versendete Lieferantenretoure für genau dieses Gerät. Läuft nur, solange es keine Retouren gibt.
 */
async function seedReturns(orgId: string): Promise<number> {
  if (await db.customerReturn.count({ where: { organizationId: orgId } })) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const clerk = users.find((u) => u.roles.some((r) => r.role.key === "LAGER")) ?? users[0];
  const ctx: ServiceContext = { userId: clerk.id, userName: clerk.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  const drill = await db.product.findFirst({ where: { organizationId: orgId, articleNumber: "100001" }, include: { supplierProducts: { where: { isActive: true }, orderBy: { isPreferred: "desc" } } } });
  if (!drill) return 0;
  let n = 0;
  const cr = await createCustomerReturn(ctx, { customerName: "Laufkundschaft (Demo)", note: "Kassenbon 0815 (Demodaten)" });
  n++;
  const added = await addCustomerReturnItem(ctx, cr.id, { productId: drill.id, quantity: "1", reason: "DEFECT", condition: "INSPECT", note: "Akku lädt nicht (Demodaten)" }).catch(() => null);
  if (!added) return n;
  await postCustomerReturn(ctx, cr.id);
  const supplierId = drill.supplierProducts[0]?.supplierId;
  if (!supplierId) return n;
  const sr = await createSupplierReturn(ctx, { supplierId, rmaNumber: "RMA-DEMO-1", note: "Garantiefall (Demodaten)" });
  n++;
  await addSupplierReturnItem(ctx, sr.id, { productId: drill.id, quantity: "1", reason: "DEFECT", bucket: "BLOCKED", locationId: added.items[0].locationId });
  await shipSupplierReturn(ctx, sr.id);
  return n;
}

/**
 * DEMODATEN Marktplan: Grundfläche 48 × 30 m mit Gondeln je Warengruppe, Kopfregal, Gartenfläche und
 * Palettenplatz. Facings bewusst teils zu knapp bzw. zu großzügig, damit die Hinweise sichtbar sind.
 * Läuft nur, solange der Markt keine Regale hat.
 */
type SeedFixture = { code: string; name: string; type: "SHELF" | "GONDOLA" | "END_CAP" | "TABLE" | "PALLET" | "OUTDOOR"; category: string | null; x: number; y: number; widthCm: number; depthCm: number; rotation?: 0 | 90; shelfCount: number; items: [string, number, number, number, number | null][] };
const SPACE_PLAN: SeedFixture[] = [
  // [Artikelnummer, Boden, Facings, Stück je Facing, Breite je Facing]
  { code: "R-01", name: "Elektrowerkzeuge", type: "GONDOLA", category: "1010", x: 600, y: 600, widthCm: 500, depthCm: 120, shelfCount: 5, items: [["100001", 3, 2, 3, 40], ["100002", 3, 1, 2, 45], ["100003", 2, 1, 3, 40], ["100010", 4, 2, 6, 25], ["100012", 1, 1, 5, 65]] },
  { code: "R-02", name: "Messen und Befestigen", type: "GONDOLA", category: "1030", x: 600, y: 900, widthCm: 500, depthCm: 120, shelfCount: 5, items: [["100011", 4, 1, 4, 20], ["100020", 3, 3, 20, 15], ["100021", 3, 2, 20, 15]] },
  { code: "R-03", name: "Sanitär und Installation", type: "GONDOLA", category: "2010", x: 1400, y: 600, widthCm: 500, depthCm: 120, shelfCount: 5, items: [["200001", 4, 2, 2, 30], ["200002", 3, 1, 2, 60], ["200010", 1, 2, 10, 40], ["200011", 1, 1, 20, 50], ["200012", 2, 2, 25, 20]] },
  { code: "R-04", name: "Elektroinstallation und Licht", type: "GONDOLA", category: "3010", x: 1400, y: 900, widthCm: 500, depthCm: 120, shelfCount: 5, items: [["300001", 4, 1, 12, 15], ["300002", 4, 1, 6, 15], ["300010", 1, 1, 6, 50], ["300011", 3, 1, 10, 25], ["300012", 2, 2, 4, 35]] },
  { code: "K-01", name: "Kopfregal Aktion", type: "END_CAP", category: null, x: 1100, y: 600, widthCm: 120, depthCm: 60, rotation: 90, shelfCount: 4, items: [["100001", 3, 1, 4, 40]] },
  { code: "G-01", name: "Gartenfläche", type: "OUTDOOR", category: "4010", x: 3000, y: 300, widthCm: 1200, depthCm: 600, shelfCount: 1, items: [["400001", 1, 2, 2, 60], ["400002", 1, 2, 5, 50], ["400003", 1, 1, 6, 30], ["400010", 1, 3, 30, 80], ["400011", 1, 2, 20, 60], ["400020", 1, 4, 3, 60]] },
  { code: "P-01", name: "Palettenplatz Baustoffe", type: "PALLET", category: "5010", x: 3000, y: 1500, widthCm: 240, depthCm: 120, shelfCount: 1, items: [["500001", 1, 2, 40, 120]] },
];

async function seedSpace(orgId: string): Promise<number> {
  const store = await db.store.findFirst({ where: { organizationId: orgId, isActive: true }, orderBy: { code: "asc" } });
  if (!store || (await db.spaceFixture.count({ where: { storeId: store.id } }))) return 0;
  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const planner = users.find((u) => u.roles.some((r) => r.role.key === "MARKTLEITUNG")) ?? users[0];
  const ctx: ServiceContext = { userId: planner.id, userName: planner.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  await updateFloor(ctx, store.id, { floorWidthCm: 4800, floorDepthCm: 3000 });
  const products = await db.product.findMany({ where: { organizationId: orgId } });
  const categories = await db.productCategory.findMany({ where: { organizationId: orgId } });
  let n = 0;
  for (const f of SPACE_PLAN) {
    const created = await createFixture(ctx, { storeId: store.id, code: f.code, name: f.name, type: f.type, categoryId: categories.find((c) => c.code === f.category)?.id ?? null, x: f.x, y: f.y, widthCm: f.widthCm, depthCm: f.depthCm, rotation: f.rotation ?? 0, shelfCount: f.shelfCount, note: "Demodaten" });
    n++;
    for (const [nr, shelfNo, facings, unitsPerFacing, facingWidthCm] of f.items) {
      const p = products.find((x) => x.articleNumber === nr);
      if (p) await addPlacement(ctx, created.id, { productId: p.id, shelfNo, facings, unitsPerFacing, facingWidthCm }).catch(() => undefined);
    }
  }
  return n;
}

/** DEMODATEN Kasse: eine Kasse K1 im ersten Markt (geschlossen; wird in der Oberfläche mit Wechselgeld geöffnet). */
async function seedPos(orgId: string): Promise<number> {
  if (await db.cashRegister.count({ where: { organizationId: orgId } })) return 0;
  const store = await db.store.findFirst({ where: { organizationId: orgId, isActive: true }, orderBy: { code: "asc" } });
  if (!store) return 0;
  await db.cashRegister.create({ data: { organizationId: orgId, storeId: store.id, code: "K1", name: "Hauptkasse (Demo)", tseClientId: randomUUID() } });
  return 1;
}

/**
 * DEMODATEN Kassenbons für die Kennzahlen: vier Tagesabschlüsse an Kasse K1 in den letzten vier Wochen
 * (TSE-Simulation, Trainingsbelege). Die Erstpreise werden dafür auf 60 Tage vor heute zurückdatiert.
 * Läuft nur, wenn es noch keinen Bon gibt.
 */
async function seedPosSales(orgId: string): Promise<number> {
  if (await db.posReceipt.count({ where: { organizationId: orgId } })) return 0;
  const register = await db.cashRegister.findFirst({ where: { organizationId: orgId, code: "K1" } });
  const seller = await db.user.findFirst({ where: { organizationId: orgId, email: { startsWith: "verkauf@" } } });
  if (!register || !seller) return 0;
  const now = Date.now();
  const back = new Date(now - 60 * 86_400_000);
  // Preise sind revisionssicher und nicht rückwirkend änderbar: für die Absatzhistorie wird je
  // Normalpreis ein gleich hoher, bereits abgelaufener Vorpreis angelegt (endet mit Beginn des Erstpreises).
  const current = await db.price.findMany({ where: { organizationId: orgId, type: "REGULAR", status: "APPROVED", validFrom: { gt: back, lte: new Date(now) }, validTo: null } });
  for (const p of current) {
    await db.price.create({
      data: {
        organizationId: orgId, priceListId: p.priceListId, productId: p.productId, type: "REGULAR", status: "APPROVED",
        grossPrice: p.grossPrice, netPrice: p.netPrice, taxRatePercent: p.taxRatePercent, validFrom: back, validTo: p.validFrom,
        effectiveFrom: back, activatedAt: back, endProcessedAt: p.validFrom, reason: "Vorpreis (Demodaten, Absatzhistorie)",
        landedCost: p.landedCost, marginPercent: p.marginPercent, markupPercent: p.markupPercent,
        createdById: p.createdById, createdByName: p.createdByName, createdAt: back,
      },
    });
  }
  const ctx: ServiceContext = { userId: seller.id, userName: seller.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) };
  // Nur Artikel mit Regalplatz und ohne Bezug zu den Inventur-Demos (300001), damit die übrigen Demos stimmen
  const BASKETS: [string, string][][] = [
    [["500001", "4"], ["100021", "1"]],
    [["100001", "1"], ["100010", "1"]],
    [["300012", "2"], ["100011", "1"]],
    [["400010", "3"]],
    [["100020", "2"], ["100011", "1"], ["100012", "1"]],
    [["500001", "3"], ["100012", "1"]],
  ];
  let shifts = 0;
  for (const [n, daysAgo] of [25, 18, 11, 4].entries()) {
    const at = (hour: number) => {
      const d = new Date(now - daysAgo * 86_400_000);
      d.setUTCHours(hour, 0, 0, 0);
      return { now: d };
    };
    const shift = await openShift(ctx, register.id, { openingFloat: "150" }, at(7));
    for (const [i, basket] of BASKETS.entries()) {
      if ((i + n) % 5 === 4) continue; // nicht jeden Tag jeder Bon
      let receiptId = "";
      let total = "0.00";
      for (const [nr, quantity] of basket) {
        try {
          const view = await addToReceipt(ctx, register.id, { code: nr, quantity }, at(8 + i));
          receiptId = view.id;
          total = view.total;
        } catch {
          // Artikel ohne Preis oder gesperrt: in den Demodaten überspringen
        }
      }
      if (!receiptId) continue;
      await completeReceipt(ctx, receiptId, { payments: [{ method: i % 3 === 1 ? "CARD" : "CASH", amount: total }] }, at(8 + i));
    }
    const x = await getShift(ctx, shift.id);
    await closeShift(ctx, shift.id, { countedCash: x.report.expectedCash }, at(18));
    shifts++;
  }
  return shifts;
}

/** DEMODATEN Bezüge: Alternativen und Zubehör an Elektrowerkzeugen. Läuft nur ohne vorhandene Bezüge. */
async function seedLinks(orgId: string): Promise<void> {
  if (await db.productRelation.count({ where: { product: { organizationId: orgId } } })) return;
  const products = await db.product.findMany({ where: { organizationId: orgId, articleNumber: { in: ["100001", "100002", "100010", "100021"] } } });
  const id = (nr: string) => products.find((p) => p.articleNumber === nr)?.id;
  const links: [string, string, "ALTERNATIVE" | "ACCESSORY"][] = [["100001", "100002", "ALTERNATIVE"], ["100001", "100010", "ACCESSORY"], ["100002", "100021", "ACCESSORY"]];
  for (const [a, b, type] of links) {
    const productId = id(a);
    const relatedProductId = id(b);
    if (productId && relatedProductId) await db.productRelation.create({ data: { productId, relatedProductId, type } });
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
