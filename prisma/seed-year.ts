/**
 * MÜLLER ONE – DEMODATEN: ein typisches Geschäftsjahr (synthetisch)
 *
 * Spielt die letzten 12 Monate eines kleinen Baumarkts nach, Tag für Tag und über die normalen
 * Fachfunktionen (Kasse, Einkauf, Wareneingang, Kundenaufträge, Retouren, Inventur):
 *
 * - zusätzliche Saisonartikel (Garten, Grill, Herbst, Winter, Weihnachten, Farben, Kleinteile)
 * - Kassenverkäufe Montag bis Samstag mit Saisonverlauf (Frühjahr Garten, Sommer Grill,
 *   Herbst Laub und Kaminholz, Winter Streusalz, Dezember Weihnachtsgeschäft) und Samstagsspitze
 * - wöchentliche Nachbestellung je Lieferant mit Freigabe und Wareneingang nach Lieferzeit
 * - Kundenaufträge von Gewerbe- und Privatkunden mit Ausgabe und Bezahlung an der Kasse
 * - Kundenretouren und eine Teilinventur mit kleinen Differenzen
 *
 * Alle Daten sind frei erfunden. Läuft je Mandant nur einmal und ist fortsetzbar: Wird der Lauf
 * unterbrochen (z. B. Neustart des Servers), macht der nächste Start am Tag nach dem letzten
 * Tagesabschluss der Kasse „K2“ weiter. Fertig ist er, wenn die Kasse „K2“ den Namen DONE_NAME trägt.
 */
import { db } from "../src/server/db";
import { ALL_PERMISSIONS } from "../src/server/authz/permissions";
import { calculateGtinCheckDigit } from "../src/modules/products/gtin";
import { insertProduct, loadLookups, resolveRefsFromLookups, type ServiceContext } from "../src/modules/products/service";
import { productFieldsSchema } from "../src/modules/products/schema";
import { suggestGross } from "../src/modules/pricing/calc";
import { loadPriceLists } from "../src/modules/pricing/data";
import { proposePrice } from "../src/modules/pricing/service";
import { createManualPosting } from "../src/modules/inventory/service";
import { addToReceipt, closeShift, completeReceipt, getShift, openShift, voidReceipt } from "../src/modules/pos/service";
import { createReceipt, postReceipt, scanReceiptItem } from "../src/modules/receiving/service";
import { addOrderItem, createOrder, decideOrder, markOrdered, submitOrder } from "../src/modules/purchasing/orders";
import { createCustomer } from "../src/modules/sales/customers";
import { addSalesItem, confirmSalesOrder, createSalesOrder, getSalesOrder, handoverSalesOrder } from "../src/modules/sales/orders";
import { addCustomerReturnItem, createCustomerReturn, postCustomerReturn } from "../src/modules/returns/customer";
import { createSession, getSession, postSession, recordCount } from "../src/modules/stocktaking/service";

const DAY = 86_400_000;
const YEAR_REGISTER = "K2";
const BUILDING_NAME = "Kasse 2 (Demo, Jahresverlauf wird aufgebaut)";
const DONE_NAME = "Kasse 2 (Demo, Jahresverlauf)";
const OB_KEY = "M:seed-year-ob-";

// ─────────────────────────────────────────────────────────────
// Saisonkurven (Faktor je Monat, Januar = Index 0)
// ─────────────────────────────────────────────────────────────

type Curve = "BASE" | "BUILD" | "GARDEN" | "GRILL" | "AUTUMN" | "WINTER" | "XMAS" | "PAINT";
const CURVES: Record<Curve, number[]> = {
  BASE: [0.8, 0.85, 1.0, 1.15, 1.15, 1.05, 1.0, 1.0, 1.0, 0.95, 0.95, 0.95],
  BUILD: [0.5, 0.6, 1.0, 1.3, 1.4, 1.3, 1.2, 1.2, 1.1, 1.0, 0.7, 0.5],
  GARDEN: [0.1, 0.2, 0.9, 2.0, 2.3, 1.6, 1.2, 0.9, 0.7, 0.4, 0.15, 0.1],
  GRILL: [0, 0, 0.2, 0.8, 1.7, 2.3, 2.4, 1.8, 0.6, 0.1, 0, 0],
  AUTUMN: [0.15, 0.1, 0.3, 0.4, 0.2, 0.1, 0.1, 0.2, 0.9, 2.1, 1.7, 0.5],
  WINTER: [2.3, 1.7, 0.6, 0.1, 0, 0, 0, 0, 0.1, 0.6, 1.5, 2.4],
  XMAS: [0.05, 0, 0, 0, 0, 0, 0, 0, 0, 0.3, 2.3, 3.6],
  PAINT: [0.7, 0.8, 1.2, 1.4, 1.3, 1.1, 1.0, 1.0, 1.1, 1.0, 0.8, 0.65],
};
/** Kundenfrequenz je Wochentag (So = 0, geschlossen) */
const WEEKDAY = [0, 0.9, 0.85, 0.9, 1.0, 1.15, 1.6];

/** Verkaufsrate (Stück je Tag bei Faktor 1) und Saisonkurve der vorhandenen Demoartikel */
const RATES: Record<string, [number, Curve]> = {
  "100001": [0.35, "XMAS"], "100002": [0.15, "BASE"], "100003": [0.2, "BASE"],
  "100010": [0.5, "BASE"], "100011": [0.5, "BASE"], "100012": [0.3, "BASE"],
  "100020": [1.4, "BUILD"], "100021": [1.2, "BUILD"],
  "200001": [0.12, "BASE"], "200002": [0.15, "BASE"], "200010": [0.6, "BUILD"], "200011": [1.5, "BUILD"], "200012": [1.2, "BUILD"],
  "300001": [1.8, "WINTER"], "300002": [0.8, "BASE"], "300010": [3.0, "BUILD"], "300011": [0.4, "BUILD"], "300012": [0.6, "BASE"],
  "400001": [0.25, "GARDEN"], "400002": [0.35, "GARDEN"], "400003": [0.2, "AUTUMN"],
  "400010": [3.2, "GARDEN"], "400011": [0.9, "GARDEN"], "400020": [0.6, "GARDEN"],
  "500001": [2.2, "BUILD"], "500002": [0.7, "BUILD"], "500010": [0.9, "BUILD"], "500011": [1.2, "BUILD"], "500020": [1.5, "AUTUMN"],
};

// ─────────────────────────────────────────────────────────────
// Zusätzliche Saisonartikel
// ─────────────────────────────────────────────────────────────

type YearProduct = { nr: string; name: string; cat: string; unit: string; brand: string; supplier: string; ek: string; rate: number; curve: Curve; loc: string; tax?: "1" | "2"; seasonal?: boolean };
const YEAR_PRODUCTS: YearProduct[] = [
  // Garten
  { nr: "410001", name: "Rasensamen Sport und Spiel, 1 kg", cat: "4020", unit: "PAK", brand: "GartenGlück", supplier: "L1004", ek: "5.40", rate: 1.2, curve: "GARDEN", loc: "Gärtnerei", seasonal: true },
  { nr: "410002", name: "Rindenmulch, 60 l", cat: "4020", unit: "SACK", brand: "GartenGlück", supplier: "L1004", ek: "3.10", rate: 1.6, curve: "GARDEN", loc: "Außen-01", seasonal: true },
  { nr: "410003", name: "Pflanzkübel rund, 40 cm, anthrazit", cat: "4010", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "5.90", rate: 0.6, curve: "GARDEN", loc: "Gärtnerei" },
  { nr: "410004", name: "Gartenschere Bypass", cat: "4010", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "7.50", rate: 0.4, curve: "GARDEN", loc: "Gärtnerei" },
  { nr: "410005", name: "Viereckregner, 200 m²", cat: "4010", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "8.40", rate: 0.3, curve: "GRILL", loc: "Gärtnerei", seasonal: true },
  { nr: "410006", name: "Schneckenkorn, 1 kg", cat: "4020", unit: "PAK", brand: "GartenGlück", supplier: "L1004", ek: "4.20", rate: 0.5, curve: "GARDEN", loc: "Gärtnerei", seasonal: true },
  { nr: "410007", name: "Geranie stehend, 12er-Topf", cat: "4030", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "1.35", rate: 4.0, curve: "GARDEN", loc: "Gärtnerei", tax: "2", seasonal: true },
  { nr: "410008", name: "Tomatenpflanze veredelt, 12er-Topf", cat: "4030", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "1.60", rate: 2.0, curve: "GARDEN", loc: "Gärtnerei", tax: "2", seasonal: true },
  // Grill
  { nr: "410020", name: "Grillholzkohle Buche, 10 kg", cat: "4010", unit: "SACK", brand: "GlutMeister", supplier: "L1004", ek: "6.90", rate: 1.8, curve: "GRILL", loc: "Außen-02", seasonal: true },
  { nr: "410021", name: "Grillanzünder Holzwolle, 32 Stück", cat: "4010", unit: "PAK", brand: "GlutMeister", supplier: "L1004", ek: "1.20", rate: 1.5, curve: "GRILL", loc: "Außen-02", seasonal: true },
  { nr: "410022", name: "Holzkohlegrill Kugel, 47 cm", cat: "4010", unit: "STK", brand: "GlutMeister", supplier: "L1004", ek: "39.00", rate: 0.2, curve: "GRILL", loc: "Außen-02", seasonal: true },
  // Herbst
  { nr: "410030", name: "Laubrechen verstellbar", cat: "4010", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "5.80", rate: 0.6, curve: "AUTUMN", loc: "Gärtnerei", seasonal: true },
  { nr: "410031", name: "Gartenabfallsack, 120 l, 5 Stück", cat: "4010", unit: "PAK", brand: "GartenGlück", supplier: "L1004", ek: "3.20", rate: 1.2, curve: "AUTUMN", loc: "Gärtnerei", seasonal: true },
  { nr: "410032", name: "Kaminholz Buche, 15 kg", cat: "5020", unit: "SACK", brand: "HolzKontor", supplier: "L1005", ek: "5.90", rate: 1.4, curve: "WINTER", loc: "Holzhalle-02", seasonal: true },
  // Winter und Weihnachten
  { nr: "410040", name: "Streusalz, 10 kg", cat: "5010", unit: "SACK", brand: "BauStark", supplier: "L1005", ek: "3.40", rate: 2.5, curve: "WINTER", loc: "Außen-10", seasonal: true },
  { nr: "410041", name: "Schneeschieber Kunststoff, 50 cm", cat: "4010", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "9.90", rate: 0.5, curve: "WINTER", loc: "Außen-01", seasonal: true },
  { nr: "410042", name: "Frostschutzvlies, 2 × 10 m", cat: "4010", unit: "PAK", brand: "GartenGlück", supplier: "L1004", ek: "3.80", rate: 0.6, curve: "AUTUMN", loc: "Gärtnerei", seasonal: true },
  { nr: "410043", name: "Heizlüfter 2.000 W", cat: "3020", unit: "STK", brand: "VoltPro", supplier: "L1003", ek: "11.50", rate: 0.4, curve: "WINTER", loc: "C-02-03", seasonal: true },
  { nr: "410044", name: "LED-Lichterkette außen, 100 LED", cat: "3010", unit: "STK", brand: "VoltPro", supplier: "L1003", ek: "6.40", rate: 1.0, curve: "XMAS", loc: "C-02-02", seasonal: true },
  { nr: "410045", name: "Christbaumständer bis 2,5 m", cat: "4010", unit: "STK", brand: "GartenGlück", supplier: "L1004", ek: "12.90", rate: 0.3, curve: "XMAS", loc: "Außen-01", seasonal: true },
  { nr: "410046", name: "Eiskratzer mit Handschuh", cat: "1020", unit: "STK", brand: "MessFix", supplier: "L1001", ek: "1.90", rate: 0.6, curve: "WINTER", loc: "A-03-02", seasonal: true },
  // Farben und Renovierung
  { nr: "600001", name: "Wandfarbe weiß matt, 10 l", cat: "6010", unit: "STK", brand: "FarbFroh", supplier: "L1005", ek: "19.80", rate: 1.1, curve: "PAINT", loc: "D-01-01" },
  { nr: "600002", name: "Malerrollen-Set 25 cm, 3-teilig", cat: "6020", unit: "STK", brand: "FarbFroh", supplier: "L1005", ek: "3.90", rate: 0.9, curve: "PAINT", loc: "D-01-02" },
  { nr: "600003", name: "Abdeckfolie 4 × 5 m", cat: "6020", unit: "STK", brand: "FarbFroh", supplier: "L1005", ek: "1.10", rate: 1.0, curve: "PAINT", loc: "D-01-02" },
  { nr: "600004", name: "Malerkrepp 30 mm × 50 m", cat: "6020", unit: "ROL", brand: "FarbFroh", supplier: "L1005", ek: "1.40", rate: 1.3, curve: "PAINT", loc: "D-01-02" },
  { nr: "600005", name: "Holzlasur teak, 2,5 l", cat: "6010", unit: "STK", brand: "FarbFroh", supplier: "L1005", ek: "14.50", rate: 0.4, curve: "GARDEN", loc: "D-01-03" },
  { nr: "600006", name: "Sanitär-Silikon transparent, 310 ml", cat: "6020", unit: "STK", brand: "FarbFroh", supplier: "L1005", ek: "2.60", rate: 0.9, curve: "BASE", loc: "D-01-03" },
  // Kleinteile das ganze Jahr
  { nr: "100030", name: "Arbeitshandschuhe Nitril, Gr. 9", cat: "1020", unit: "STK", brand: "MessFix", supplier: "L1001", ek: "1.60", rate: 1.4, curve: "BUILD", loc: "A-03-01" },
  { nr: "100031", name: "Cuttermesser 18 mm", cat: "1020", unit: "STK", brand: "MessFix", supplier: "L1001", ek: "1.80", rate: 0.7, curve: "BASE", loc: "A-03-01" },
  { nr: "100032", name: "Gewebeband silber, 50 mm × 25 m", cat: "1030", unit: "ROL", brand: "BauStark", supplier: "L1001", ek: "2.90", rate: 0.8, curve: "BASE", loc: "A-02-03" },
  { nr: "300020", name: "Batterien Mignon AA, 8 Stück", cat: "3020", unit: "PAK", brand: "VoltPro", supplier: "L1003", ek: "2.40", rate: 1.3, curve: "XMAS", loc: "C-01-02" },
];

const NEW_CATEGORIES: [string, string, [string, string][]][] = [["60", "Farben und Renovierung", [["6010", "Farben und Lasuren"], ["6020", "Malerbedarf und Dichtstoffe"]]]];

// ─────────────────────────────────────────────────────────────
// Kunden und Aufträge
// ─────────────────────────────────────────────────────────────

const CUSTOMERS = [
  { type: "BUSINESS", name: "Malerbetrieb Farbenfroh GmbH (Demo)", city: "Demostadt", mix: ["600001", "600002", "600003", "600004", "600006"] },
  { type: "BUSINESS", name: "Hausmeisterservice Klar (Demo)", city: "Demodorf", mix: ["100020", "100021", "300001", "410040", "410031", "100030"] },
  { type: "BUSINESS", name: "Garten- und Landschaftsbau Grün (Demo)", city: "Grünhausen", mix: ["400010", "410002", "400020", "410001", "400011"] },
  { type: "BUSINESS", name: "Elektro Funke KG (Demo)", city: "Teststadt", mix: ["300010", "300011", "300012", "300002"] },
  { type: "BUSINESS", name: "Trockenbau Meyer (Demo)", city: "Steinfeld", mix: ["500010", "500011", "500020", "100020", "500002"] },
  { type: "PRIVATE", name: "Familie Sommer (Demo)", city: "Demostadt", mix: ["400020", "410003", "400010", "410007"] },
  { type: "PRIVATE", name: "Jonas Werkmann (Demo)", city: "Demodorf", mix: ["500001", "500010", "100001", "100002"] },
] as const;

// ─────────────────────────────────────────────────────────────
// Hilfsfunktionen
// ─────────────────────────────────────────────────────────────

/** Reproduzierbarer Zufall (mulberry32) */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(lambda: number, rand: () => number): number {
  if (lambda <= 0) return 0;
  const l = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rand();
  } while (p > l && k < 200);
  return k - 1;
}

const atHour = (day: Date, hour: number, minute = 0) => {
  const d = new Date(day);
  // Uhrzeit in Europe/Berlin (Winterzeit +1, Sommerzeit +2) grob über die UTC-Stunde abbilden
  const summer = d.getUTCMonth() >= 3 && d.getUTCMonth() <= 9;
  d.setUTCHours(hour - (summer ? 2 : 1), minute, 0, 0);
  return d;
};
const ymd = (d: Date) => d.toISOString().slice(0, 10);

function log(msg: string) {
  console.log(`[Jahresverlauf] ${msg}`);
}

// ─────────────────────────────────────────────────────────────
// Ablauf
// ─────────────────────────────────────────────────────────────

/**
 * Legt den Jahresverlauf an. Gibt die Zahl der Kassenbons zurück (0 = war bereits vorhanden).
 * Mit SEED_YEAR_DAYS lässt sich der Zeitraum für Tests verkürzen (Standard 365).
 */
export async function seedYear(orgId: string): Promise<number> {
  const existingRegister = await db.cashRegister.findFirst({ where: { organizationId: orgId, code: YEAR_REGISTER } });
  if (existingRegister?.name === DONE_NAME) return 0;
  const started = Date.now();

  const users = await db.user.findMany({ where: { organizationId: orgId }, include: { roles: { include: { role: true } } } });
  const byRole = (key: string) => users.find((u) => u.roles.some((r) => r.role.key === key)) ?? users[0];
  const ctxOf = (u: (typeof users)[number]): ServiceContext => ({ userId: u.id, userName: u.name, organizationId: orgId, permissions: new Set(ALL_PERMISSIONS) });
  const admin = ctxOf(byRole("ADMIN"));
  const buyer = ctxOf(byRole("EINKAUF"));
  const manager = ctxOf(byRole("MARKTLEITUNG"));
  const clerk = ctxOf(byRole("LAGER"));
  const seller = ctxOf(byRole("VERKAUF"));

  const store = await db.store.findFirst({ where: { organizationId: orgId, isActive: true }, orderBy: { code: "asc" } });
  if (!store) return 0;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  // Beginn des Jahres: bei einer Fortsetzung aus dem Anfangsbestand, sonst heute vor SEED_YEAR_DAYS Tagen
  const ob = await db.stockPosting.findFirst({ where: { organizationId: orgId, idempotencyKey: { startsWith: OB_KEY } }, orderBy: { postedAt: "asc" } });
  const start = ob ? new Date(ob.postedAt.getTime() + DAY) : new Date(today.getTime() - (Number(process.env.SEED_YEAR_DAYS) || 365) * DAY);
  start.setUTCHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - start.getTime()) / DAY);
  const rand = rng(20261215 + Math.floor(Date.now() / DAY));

  // 1) Warengruppen und Saisonartikel
  for (const [code, name, children] of NEW_CATEGORIES) {
    let parent = await db.productCategory.findFirst({ where: { organizationId: orgId, code } });
    parent ??= await db.productCategory.create({ data: { organizationId: orgId, code, name, path: code, level: 0 } });
    for (const [childCode, childName] of children) {
      if (!(await db.productCategory.findFirst({ where: { organizationId: orgId, code: childCode } }))) {
        await db.productCategory.create({ data: { organizationId: orgId, parentId: parent.id, code: childCode, name: childName, path: `${code}/${childCode}`, level: 1 } });
      }
    }
  }
  const lookups = await loadLookups(orgId);
  const unitId = (code: string) => lookups.units.find((u) => u.code === code)?.id ?? null;
  let gtinSerial = 5000;
  let added = 0;
  for (const p of YEAR_PRODUCTS) {
    if (await db.product.findFirst({ where: { organizationId: orgId, articleNumber: p.nr } })) continue;
    const supplier = lookups.suppliers.find((s) => s.supplierNumber === p.supplier);
    const body = "29" + String(gtinSerial++).padStart(10, "0");
    const fields = productFieldsSchema.parse({
      articleNumber: p.nr, name: p.name, shortDescription: null, longDescription: null, brand: p.brand, manufacturer: `${p.brand} Demo-Hersteller`, manufacturerArticleNumber: null,
      gtin: body + calculateGtinCheckDigit(body), additionalBarcodes: [],
      categoryId: lookups.categories.find((c) => c.code === p.cat)?.id ?? null,
      taxCodeId: lookups.taxCodes.find((t) => t.key === (p.tax ?? "1"))?.id ?? null,
      baseUnitId: unitId(p.unit), salesUnitId: unitId(p.unit), purchaseUnitId: unitId(p.unit), purchaseUnitFactor: "1",
      status: "ACTIVE", assortmentType: p.seasonal ? "SEASONAL" : "CORE", season: null, serialNumberRequired: false,
      minStock: String(Math.max(2, Math.round(p.rate * 4))), safetyStock: String(Math.max(1, Math.round(p.rate * 2))), targetStock: String(Math.max(5, Math.round(p.rate * 14))),
      replenishmentDays: 4, defaultLocation: p.loc, abcClass: null,
      suppliers: supplier ? [{ supplierId: supplier.id, supplierArticleNumber: `D-${p.nr}`, isPreferred: true, listPurchasePrice: p.ek, minOrderQuantity: null, leadTimeDays: 4 }] : [],
    });
    const { refs } = resolveRefsFromLookups(lookups, fields);
    await db.$transaction((tx) => insertProduct(tx, admin, fields, refs!));
    added++;
  }
  log(`${added} Saisonartikel angelegt`);

  // 2) Preise: Erstpreise für neue Artikel und Vorpreise ab Jahresbeginn (Preise sind nicht rückwirkend änderbar)
  const { central } = await loadPriceLists(orgId);
  const products = await db.product.findMany({
    where: { organizationId: orgId, status: "ACTIVE" },
    include: { taxCode: true, supplierProducts: { where: { isActive: true, isPreferred: true } }, purchaseUnit: true },
  });
  for (const p of products) {
    if (await db.price.count({ where: { organizationId: orgId, productId: p.id, priceListId: central.id } })) continue;
    const ek = p.supplierProducts[0]?.listPurchasePrice?.toString();
    if (!ek || !p.taxCode) continue;
    const gross = suggestGross(ek, p.assortmentType === "SEASONAL" ? "42" : "36", p.taxCode.ratePercent.toString(), "NINE");
    await proposePrice(admin, p.id, { priceListId: central.id, type: "REGULAR", grossPrice: gross, reason: "Erstpreis (Demodaten)" });
  }
  const yearStart = new Date(start.getTime() - 7 * DAY);
  for (const p of products) {
    const earliest = await db.price.findFirst({ where: { organizationId: orgId, productId: p.id, priceListId: central.id, type: "REGULAR", status: "APPROVED" }, orderBy: { validFrom: "asc" } });
    if (!earliest || earliest.validFrom <= yearStart) continue;
    await db.price.create({
      data: {
        organizationId: orgId, priceListId: earliest.priceListId, productId: p.id, type: "REGULAR", status: "APPROVED",
        grossPrice: earliest.grossPrice, netPrice: earliest.netPrice, taxRatePercent: earliest.taxRatePercent, validFrom: yearStart, validTo: earliest.validFrom,
        effectiveFrom: yearStart, activatedAt: yearStart, endProcessedAt: earliest.validFrom, reason: "Vorjahrespreis (Demodaten, Jahresverlauf)",
        landedCost: earliest.landedCost, marginPercent: earliest.marginPercent, markupPercent: earliest.markupPercent,
        createdById: earliest.createdById, createdByName: earliest.createdByName, createdAt: yearStart,
      },
    });
  }

  // 3) Sortiment für den Jahresverlauf: Rate, Saison, Lagerplatz, Lieferant
  const locations = await db.warehouseLocation.findMany({ where: { warehouse: { storeId: store.id }, isActive: true } });
  const fallbackLoc = locations.find((l) => l.code === "A-01-03") ?? locations[0];
  type Item = { id: string; nr: string; name: string; rate: number; curve: Curve; locationId: string; supplierId: string | null; factor: number; leadDays: number };
  const yearMeta = new Map(YEAR_PRODUCTS.map((p) => [p.nr, p]));
  const items: Item[] = [];
  for (const p of products) {
    const meta = yearMeta.get(p.articleNumber);
    const rate = meta ? [meta.rate, meta.curve] as const : RATES[p.articleNumber];
    if (!rate) continue;
    const locCode = meta?.loc ?? p.defaultLocation;
    const loc = locations.find((l) => l.code === locCode) ?? fallbackLoc;
    const conv = p.purchaseUnitId && p.purchaseUnitId !== p.baseUnitId
      ? await db.unitConversion.findFirst({ where: { productId: p.id, fromUnitId: p.purchaseUnitId, toUnitId: p.baseUnitId } })
      : null;
    items.push({
      id: p.id, nr: p.articleNumber, name: p.name, rate: rate[0], curve: rate[1], locationId: loc.id,
      supplierId: p.supplierProducts[0]?.supplierId ?? null, factor: conv ? Number(conv.factor) : 1, leadDays: p.supplierProducts[0]?.leadTimeDays ?? p.replenishmentDays ?? 4,
    });
  }
  const demand = (it: Item, day: Date) => it.rate * CURVES[it.curve][day.getUTCMonth()] * WEEKDAY[day.getUTCDay()];

  // 4) Anfangsbestand am Jahresbeginn: etwa sechs Wochen Absatz, damit die Saison anlaufen kann
  for (const it of items) {
    let need = 0;
    for (let d = 0; d < 42; d++) need += demand(it, new Date(start.getTime() + d * DAY));
    const qty = Math.ceil(need * 1.2) + 3;
    await createManualPosting(clerk, { type: "OPENING_BALANCE", idempotencyKey: `seed-year-ob-${it.id}`, productId: it.id, locationId: it.locationId, quantity: String(qty), reason: "Demodaten: Bestand zu Beginn des Geschäftsjahres" }, { now: new Date(start.getTime() - DAY) });
  }

  // 5) Kasse 2 und Kunden
  const register = existingRegister ?? (await db.cashRegister.create({ data: { organizationId: orgId, storeId: store.id, code: YEAR_REGISTER, name: BUILDING_NAME, tseClientId: crypto.randomUUID() } }));
  const customers = [];
  for (const c of CUSTOMERS) {
    const found = await db.customer.findFirst({ where: { organizationId: orgId, name: c.name } });
    const id = found?.id ?? (await createCustomer(seller, { type: c.type, name: c.name, city: c.city, postalCode: "00000", note: "Demodaten (Jahresverlauf)" })).id;
    customers.push({ ...c, id });
  }
  const itemByNr = new Map(items.map((i) => [i.nr, i]));
  const weOrLoc = locations.find((l) => l.code === "WE-01") ?? fallbackLoc;

  // 6) Tag für Tag
  type Pending = { orderId: string; supplierId: string; due: number; lines: { productId: string; qty: number }[] };
  const pending: Pending[] = [];

  // Fortsetzung: abgebrochenen Kassentag abschließen, offene Wochenbestellungen wieder aufnehmen
  let firstDay = 0;
  const lastShift = await db.cashShift.findFirst({ where: { registerId: register.id }, orderBy: { openedAt: "desc" } });
  if (lastShift) {
    for (const r of await db.posReceipt.findMany({ where: { registerId: register.id, status: "OPEN" } })) {
      await voidReceipt(seller, r.id, { reason: "Unterbrochener Demodaten-Lauf" }, { now: lastShift.openedAt }).catch(() => undefined);
    }
    if (lastShift.status === "OPEN") {
      const x = await getShift(seller, lastShift.id);
      await closeShift(seller, lastShift.id, { countedCash: x.report.expectedCash }, { now: new Date(lastShift.openedAt.getTime() + 11 * 3_600_000) });
    }
    firstDay = Math.floor((lastShift.openedAt.getTime() - start.getTime()) / DAY) + 1;
    log(`Fortsetzung ab Tag ${firstDay} von ${days}`);
  }
  const openOrders = await db.purchaseOrder.findMany({
    where: { organizationId: orgId, note: "Wochenbestellung (Demodaten)", status: { in: ["ORDERED", "APPROVED"] } },
    include: { items: true },
  });
  for (const o of openOrders) {
    if (o.status === "APPROVED") await markOrdered(buyer, o.id, { now: o.createdAt });
    const due = o.expectedDeliveryDate ? Math.max(firstDay, Math.round((o.expectedDeliveryDate.getTime() - start.getTime()) / DAY)) : firstDay;
    pending.push({ orderId: o.id, supplierId: o.supplierId, due, lines: o.items.map((i) => ({ productId: i.productId, qty: Number(i.quantity) })) });
  }
  const stockOf = async (productId: string) => {
    const rows = await db.stockBalance.findMany({ where: { organizationId: orgId, productId, bucket: "UNRESTRICTED" } });
    return rows.reduce((a, r) => a + Number(r.quantity), 0);
  };
  let receipts = 0;
  let orders = 0;
  let salesOrders = 0;
  let returns = 0;
  const recentSales: { nr: string; qty: number }[] = [];

  for (let d = firstDay; d < days; d++) {
    const day = new Date(start.getTime() + d * DAY);
    const dow = day.getUTCDay();

    // Wareneingänge, die heute fällig sind
    for (const po of pending.filter((p) => p.due === d)) {
      const at = { now: atHour(day, 7, 30) };
      const rc = await createReceipt(clerk, { supplierId: po.supplierId, deliveryNoteNumber: `LS-${ymd(day).replaceAll("-", "")}-${orders}`, deliveryNoteDate: ymd(day), purchaseOrderId: po.orderId, locationId: weOrLoc.id, note: "Demodaten (Jahresverlauf)" }, at);
      for (const l of po.lines) {
        // Gelegentlich Unterlieferung oder Bruch, damit die Lieferantenbewertung etwas zu sehen hat
        const r = rand();
        const ok = r < 0.04 ? Math.max(1, Math.floor(l.qty * 0.7)) : l.qty;
        await scanReceiptItem(clerk, rc.id, { productId: l.productId, quantity: String(ok) });
        if (r > 0.985) await scanReceiptItem(clerk, rc.id, { productId: l.productId, quantity: "1", damaged: true });
      }
      await postReceipt(clerk, rc.id, at);
    }
    pending.splice(0, pending.length, ...pending.filter((p) => p.due !== d));
    if (dow === 0) continue; // sonntags geschlossen

    // Montags: Nachbestellung je Lieferant (Bedarf der nächsten drei Wochen)
    if (dow === 1) {
      const bySupplier = new Map<string, { it: Item; qty: number }[]>();
      for (const it of items) {
        if (!it.supplierId) continue;
        let need = 0;
        for (let k = 0; k < 21; k++) need += demand(it, new Date(day.getTime() + k * DAY));
        const incoming = pending.flatMap((p) => p.lines).filter((l) => l.productId === it.id).reduce((a, l) => a + l.qty, 0);
        const gap = need * 1.15 + 2 - (await stockOf(it.id)) - incoming;
        if (gap < Math.max(1, need * 0.25)) continue;
        const units = Math.ceil(gap / it.factor);
        bySupplier.set(it.supplierId, [...(bySupplier.get(it.supplierId) ?? []), { it, qty: units }]);
      }
      for (const [supplierId, lines] of bySupplier) {
        const at = { now: atHour(day, 9) };
        const lead = Math.max(2, Math.min(7, Math.round(lines.reduce((a, l) => a + l.it.leadDays, 0) / lines.length)));
        const o = await createOrder(buyer, { supplierId, deliveryLocationId: weOrLoc.id, expectedDeliveryDate: ymd(new Date(day.getTime() + lead * DAY)), note: "Wochenbestellung (Demodaten)" }, at);
        for (const l of lines) await addOrderItem(buyer, o.id, { productId: l.it.id, orderQuantity: String(l.qty), orderUnitId: null, unitPrice: null, note: null }, at);
        let status = (await submitOrder(buyer, o.id, at)).status;
        if (status === "PENDING_APPROVAL") status = (await decideOrder(manager, o.id, { decision: "APPROVE", comment: "Freigegeben (Demodaten)" }, { now: atHour(day, 11) })).status;
        if (status !== "APPROVED") continue;
        await markOrdered(buyer, o.id, { now: atHour(day, 11, 30) });
        const late = rand() < 0.1 ? 2 : 0;
        pending.push({ orderId: o.id, supplierId, due: d + lead + late, lines: lines.map((l) => ({ productId: l.it.id, qty: l.qty * l.it.factor })) });
        orders++;
      }
    }

    // Kassentag
    const shift = await openShift(seller, register.id, { openingFloat: "200" }, { now: atHour(day, 7, 45) });
    const basket: { it: Item; qty: number }[] = [];
    for (const it of items) {
      const q = poisson(demand(it, day), rand);
      if (q > 0) basket.push({ it, qty: q });
    }
    // Mengen auf Bons verteilen: je Bon 1 bis 4 Positionen, große Mengen werden auf mehrere Kunden aufgeteilt
    const lines: { it: Item; qty: number }[] = [];
    for (const b of basket) {
      let left = b.qty;
      while (left > 0) {
        const chunk = b.it.rate >= 2 ? Math.min(left, 1 + Math.floor(rand() * 4)) : Math.min(left, 1 + (rand() < 0.2 ? 1 : 0));
        lines.push({ it: b.it, qty: chunk });
        left -= chunk;
      }
    }
    for (let i = lines.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [lines[i], lines[j]] = [lines[j], lines[i]];
    }
    let minute = 0;
    const span = 11 * 60;
    const bons: { it: Item; qty: number }[][] = [];
    for (let i = 0; i < lines.length; ) {
      const size = 1 + Math.floor(rand() * Math.min(4, lines.length - i));
      bons.push(lines.slice(i, i + size));
      i += size;
    }
    for (const bon of bons) {
      minute += Math.floor(span / (bons.length + 1));
      const at = { now: atHour(day, 8, minute) };
      let receiptId = "";
      let total = "0";
      for (const l of bon) {
        try {
          const view = await addToReceipt(seller, register.id, { code: l.it.nr, quantity: String(l.qty) }, at);
          receiptId = view.id;
          total = view.total;
        } catch {
          // Artikel ohne gültigen Preis: überspringen
        }
      }
      if (!receiptId) continue;
      await completeReceipt(seller, receiptId, { payments: [{ method: rand() < 0.55 ? "CARD" : "CASH", amount: total }] }, at);
      receipts++;
      for (const l of bon) recentSales.push({ nr: l.it.nr, qty: l.qty });
      if (recentSales.length > 200) recentSales.splice(0, recentSales.length - 200);
    }

    // Kundenaufträge: an zwei Tagen der Woche, Ausgabe und Bezahlung an der Kasse
    if ((dow === 2 || dow === 4) && rand() < 0.8) {
      const c = customers[Math.floor(rand() * customers.length)];
      const at = { now: atHour(day, 10) };
      const o = await createSalesOrder(seller, { customerId: c.id, fulfillment: "PICKUP", requestedDate: ymd(day), customerReference: c.type === "BUSINESS" ? `Baustelle ${1 + Math.floor(rand() * 90)} (Demo)` : null }, at);
      const picks = [...c.mix].sort(() => rand() - 0.5).slice(0, 2 + Math.floor(rand() * 3));
      for (const nr of picks) {
        const it = itemByNr.get(nr);
        if (!it) continue;
        const qty = Math.max(1, Math.round(it.rate * (c.type === "BUSINESS" ? 4 + rand() * 8 : 1 + rand() * 3)));
        await addSalesItem(seller, o.id, { productId: it.id, quantity: String(qty), discountPercent: c.type === "BUSINESS" ? "5" : "0" }, at).catch(() => undefined);
      }
      const view = await getSalesOrder(seller, o.id, at);
      if (view.items.length) {
        await confirmSalesOrder(seller, o.id, {}, at);
        const handAt = { now: atHour(day, 15) };
        const fresh = await getSalesOrder(seller, o.id, handAt);
        await handoverSalesOrder(clerk, o.id, { idempotencyKey: `seed-year-${o.id}`, lines: fresh.items.map((i) => ({ itemId: i.id, quantity: i.quantity })) }, handAt).catch(() => undefined);
        try {
          const payView = await addToReceipt(seller, register.id, { orderNumber: view.number }, handAt);
          await completeReceipt(seller, payView.id, { payments: [{ method: c.type === "BUSINESS" ? "CARD" : "CASH", amount: payView.total }] }, handAt);
          receipts++;
        } catch {
          // Bezahlung nicht möglich (z. B. schon bezahlt): Auftrag bleibt offen
        }
        salesOrders++;
      }
    }

    // Kundenretouren: etwa jeder neunte Tag
    if (rand() < 0.11 && recentSales.length) {
      const s = recentSales[Math.floor(rand() * recentSales.length)];
      const it = itemByNr.get(s.nr)!;
      const at = { now: atHour(day, 12) };
      const r = rand();
      const cr = await createCustomerReturn(clerk, { storeId: store.id, customerName: "Laufkundschaft (Demo)", note: "Mit Kassenbon (Demodaten)" }, at);
      await addCustomerReturnItem(clerk, cr.id, {
        productId: it.id, quantity: "1",
        reason: r < 0.4 ? "NOT_NEEDED" : r < 0.75 ? "DEFECT" : "WRONG_ITEM",
        condition: r < 0.4 || r >= 0.75 ? "RESALEABLE" : "DAMAGED",
        note: "Demodaten",
      }, at).catch(() => undefined);
      await postCustomerReturn(clerk, cr.id, at).catch(() => undefined);
      returns++;
    }

    // Tagesabschluss
    const x = await getShift(seller, shift.id);
    const diff = rand() < 0.15 ? (rand() < 0.5 ? -1 : 1) * (0.1 + Math.floor(rand() * 5) / 10) : 0;
    await closeShift(seller, shift.id, { countedCash: (Number(x.report.expectedCash) + diff).toFixed(2) }, { now: atHour(day, 19, 15) });

    if (d % 30 === 0) log(`${ymd(day)}: ${receipts} Bons, ${orders} Bestellungen, ${salesOrders} Kundenaufträge (${Math.round((Date.now() - started) / 1000)} s)`);
  }

  // 7) Teilinventur Elektro vor etwa drei Monaten mit kleinen Differenzen
  const elektro = locations.filter((l) => l.code.startsWith("C-"));
  const invDay = new Date(today.getTime() - 95 * DAY);
  if (elektro.length && !(await db.inventorySession.count({ where: { organizationId: orgId, title: "Teilinventur Elektro (Demodaten)" } }))) {
    const at = { now: atHour(invDay, 20) };
    const session = await createSession(admin, { title: "Teilinventur Elektro (Demodaten)", kind: "PARTIAL", warehouseId: elektro[0].warehouseId, locationIds: elektro.map((l) => l.id), categoryId: null, blind: true, note: "Jahresverlauf" }, at);
    const detail = await getSession(admin, session.id);
    for (const item of detail.items) {
      const book = Number(item.bookQuantity);
      const counted = rand() < 0.15 ? Math.max(0, book - 1 - Math.floor(rand() * 2)) : book;
      await recordCount(clerk, session.id, { productId: item.productId, locationId: item.locationId, quantity: String(counted) }, at);
    }
    await postSession(admin, session.id, { zeroUncounted: true }, { now: atHour(invDay, 21) });
  }

  // Noch offene Lieferungen (fällig in der Zukunft) bleiben als bestellte Ware im Zulauf stehen
  await db.cashRegister.update({ where: { id: register.id }, data: { name: DONE_NAME } });
  log(`fertig: ${receipts} Bons, ${orders} Bestellungen, ${salesOrders} Kundenaufträge, ${returns} Retouren in ${Math.round((Date.now() - started) / 1000)} s`);
  return receipts;
}
