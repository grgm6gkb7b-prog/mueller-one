import Decimal from "decimal.js";

/**
 * KPI-Katalog (Phase 6, Business Intelligence).
 *
 * Jede Kennzahl ist offen beschrieben: Formel, Datenherkunft, Einheit und Annahmen. Berechnet wird
 * ausschließlich aus vorhandenen Bewegungsdaten („Keine versteckten Daten“, Architekturprinzip 4).
 * Alle Kennzahlen werden aus „Fakten“ (eine Zeile je Bonposition, Bestand, Buchung, Bestellposition …)
 * berechnet. Dieselbe Rechenvorschrift liefert den Gesamtwert, die Aufschlüsselung je Warengruppe,
 * Markt und Artikel, den Verlauf und den Wert je Beleg (Drill-down). So passen alle Ebenen zusammen.
 */

export type Dim = { id: string; label: string; href?: string };
export type Fact = {
  /** Zeitpunkt des Vorgangs; null bei Stichtagswerten (Bestand) */
  date: Date | null;
  store: Dim | null;
  category: Dim | null;
  /** Artikel bzw. Lieferant */
  item: Dim | null;
  /** Beleg für den Drill-down (Bon, Bestellung, Buchung, Auftrag) */
  record: Dim;
  /** Kennzeichen der Fakt-Art innerhalb einer Quelle, z. B. Positionsart */
  kind: string;
  /** Messwerte, z. B. gross, net, qty, cost, value, onTime */
  m: Record<string, Decimal | null>;
};

export type Source = "sales" | "stock" | "moves" | "purchases" | "deliveries" | "orders";
export type Unit = "EUR" | "PERCENT" | "COUNT" | "FACTOR" | "POINTS";
export type KpiGroup = "Umsatz" | "Bestand" | "Einkauf" | "Kundenaufträge";

export type KpiDef = {
  key: string;
  group: KpiGroup;
  label: string;
  unit: Unit;
  /** Formel in Worten */
  formula: string;
  /** Datenherkunft (Tabellen und Felder) */
  sources: string[];
  /** Annahmen und Grenzen */
  notes: string[];
  /** Ist ein höherer Wert besser? null = neutral */
  better: "higher" | "lower" | null;
  source: Source;
  /** Zeitraumbezogen (sonst Stichtag heute) */
  period: boolean;
  /** Lässt sich nach Warengruppe filtern und aufschlüsseln */
  byCategory: boolean;
  /** Bezeichnung der Artikel-Dimension im Drill-down */
  itemLabel: string;
  /** Welche Fakten zählen */
  filter?: (f: Fact) => boolean;
  /** Kennzahl aus den Fakten; null = nicht berechenbar (z. B. Division durch 0). days = Länge des Zeitraums */
  value: (facts: Fact[], ctx: { days: number }) => Decimal | null;
  /** Werte der Ausprägungen ergeben zusammen den Gesamtwert (Anteile sinnvoll). Standard: EUR und Anzahl */
  additive?: boolean;
  /** Abdeckung, z. B. Anteil des Umsatzes mit bekanntem Einstand (0–1) */
  coverage?: (facts: Fact[]) => { share: Decimal; text: string } | null;
};

const ZERO = new Decimal(0);
const sum = (facts: Fact[], key: string) => facts.reduce((s, f) => s.plus(f.m[key] ?? ZERO), ZERO);
const ratio = (a: Decimal, b: Decimal) => (b.isZero() ? null : a.div(b));
const distinct = (facts: Fact[]) => new Set(facts.map((f) => f.record.id)).size;
const isProduct = (f: Fact) => f.kind === "PRODUCT";
const withCost = (facts: Fact[]) => facts.filter((f) => f.m.cost !== null && f.m.cost !== undefined);
const profit = (facts: Fact[]) => withCost(facts).reduce((s, f) => s.plus(f.m.net!).minus(f.m.qty!.times(f.m.cost!)), ZERO);
const costCoverage = (facts: Fact[]) => {
  const all = sum(facts, "net");
  if (all.isZero()) return null;
  const share = sum(withCost(facts), "net").div(all);
  return { share, text: `Einstand bekannt für ${share.times(100).toFixed(0)} % des Nettoumsatzes` };
};
const stockCoverage = (facts: Fact[]) => {
  const all = sum(facts, "qty");
  if (all.isZero()) return null;
  const share = sum(withCost(facts), "qty").div(all);
  return { share, text: `Einstand bekannt für ${share.times(100).toFixed(0)} % der Bestandsmenge` };
};

const POS_SOURCE = "Kassenbons: pos_receipts (abgeschlossen, Verkauf) und pos_receipt_lines";
const COST_SOURCE = "Einstand: Hauptlieferant am Artikel (supplier_products: Listen-EK − Rabatt + Fracht)";
const COST_NOTE = "Bewertet mit dem heute gültigen Einstand des Hauptlieferanten, nicht mit dem Einstand zum Verkaufszeitpunkt. Positionen ohne Einstand fehlen; die Abdeckung wird angezeigt.";

export const KPIS: KpiDef[] = [
  {
    key: "sales-gross",
    group: "Umsatz",
    label: "Umsatz brutto",
    unit: "EUR",
    formula: "Summe Bruttobetrag aller Artikelpositionen auf abgeschlossenen Verkaufsbons",
    sources: [POS_SOURCE],
    notes: ["Ohne Zahlungen auf Kundenaufträge und ohne Erstattungen von Retouren (eigene Kennzahlen).", "Rabatte sind abgezogen. Abgebrochene Bons zählen nicht."],
    better: "higher",
    source: "sales",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: isProduct,
    value: (f) => sum(f, "gross"),
  },
  {
    key: "sales-net",
    group: "Umsatz",
    label: "Umsatz netto",
    unit: "EUR",
    formula: "Summe Nettobetrag (Brutto ÷ (1 + Steuersatz)) aller Artikelpositionen auf abgeschlossenen Verkaufsbons",
    sources: [POS_SOURCE],
    notes: ["Netto je Position auf Cent gerundet; die Summe kann um wenige Cent von der Steuerberechnung je Bon abweichen."],
    better: "higher",
    source: "sales",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: isProduct,
    value: (f) => sum(f, "net"),
  },
  {
    key: "receipts",
    group: "Umsatz",
    label: "Verkaufsbons",
    unit: "COUNT",
    formula: "Anzahl abgeschlossener Verkaufsbons mit mindestens einer Artikelposition",
    sources: [POS_SOURCE],
    notes: ["Mit Warengruppenfilter: Bons mit mindestens einer Position dieser Warengruppe."],
    better: "higher",
    source: "sales",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: isProduct,
    additive: false,
    value: (f) => new Decimal(distinct(f)),
  },
  {
    key: "basket",
    group: "Umsatz",
    label: "Ø Bonwert",
    unit: "EUR",
    formula: "Umsatz brutto ÷ Verkaufsbons",
    sources: [POS_SOURCE],
    notes: ["Mit Warengruppenfilter: Umsatz der Warengruppe je Bon mit dieser Warengruppe."],
    better: "higher",
    source: "sales",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: isProduct,
    additive: false,
    value: (f) => ratio(sum(f, "gross"), new Decimal(distinct(f))),
  },
  {
    key: "gross-profit",
    group: "Umsatz",
    label: "Rohertrag (geschätzt)",
    unit: "EUR",
    formula: "Summe je Artikelposition: Umsatz netto − Menge × Einstand",
    sources: [POS_SOURCE, COST_SOURCE],
    notes: [COST_NOTE],
    better: "higher",
    source: "sales",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: isProduct,
    value: (f) => (withCost(f).length ? profit(f) : null),
    coverage: costCoverage,
  },
  {
    key: "gross-margin",
    group: "Umsatz",
    label: "Rohertragsquote",
    unit: "PERCENT",
    formula: "Rohertrag ÷ Umsatz netto der Positionen mit bekanntem Einstand",
    sources: [POS_SOURCE, COST_SOURCE],
    notes: [COST_NOTE],
    better: "higher",
    source: "sales",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: isProduct,
    value: (f) => ratio(profit(f), sum(withCost(f), "net")),
    coverage: costCoverage,
  },
  {
    key: "refund-rate",
    group: "Umsatz",
    label: "Erstattungsquote",
    unit: "PERCENT",
    formula: "Erstattungen für Kundenretouren an der Kasse (brutto) ÷ Umsatz brutto",
    sources: [POS_SOURCE + " (Positionsarten Artikel und Retourenerstattung)"],
    notes: ["Erstattung und ursprünglicher Verkauf können in verschiedenen Zeiträumen liegen."],
    better: "lower",
    source: "sales",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: (f) => f.kind === "PRODUCT" || f.kind === "RETURN_REFUND",
    value: (f) => ratio(sum(f.filter((x) => x.kind === "RETURN_REFUND"), "gross").abs(), sum(f.filter(isProduct), "gross")),
  },
  {
    key: "order-payments",
    group: "Kundenaufträge",
    label: "Zahlungen auf Kundenaufträge",
    unit: "EUR",
    formula: "Summe Bruttobetrag der Positionen „Kundenauftrag“ auf abgeschlossenen Bons",
    sources: [POS_SOURCE + " (Positionsart Kundenauftrag)"],
    notes: ["Rückzahlungen nach Storno sind negativ enthalten. Ohne Warengruppe, weil eine Zahlung den ganzen Auftrag betrifft."],
    better: "higher",
    source: "sales",
    period: true,
    byCategory: false,
    itemLabel: "Artikel",
    filter: (f) => f.kind === "ORDER_PAYMENT",
    value: (f) => sum(f, "gross"),
  },
  {
    key: "open-orders",
    group: "Kundenaufträge",
    label: "Offene Kundenaufträge",
    unit: "COUNT",
    formula: "Anzahl Kundenaufträge mit Status bestätigt, bereitgestellt oder teilweise ausgegeben",
    sources: ["customer_orders (Status)"],
    notes: ["Stichtag heute."],
    better: null,
    source: "orders",
    period: false,
    byCategory: false,
    itemLabel: "Kunde",
    value: (f) => new Decimal(distinct(f)),
  },
  {
    key: "stock-value",
    group: "Bestand",
    label: "Lagerwert zum Einstand",
    unit: "EUR",
    formula: "Summe je Artikel und Lagerplatz: Bestandsmenge (alle Bestandsarten) × Einstand",
    sources: ["stock_balances (Menge je Lagerplatz und Bestandsart)", COST_SOURCE],
    notes: ["Stichtag heute. Negative Bestände werden mitgerechnet.", COST_NOTE.replace("Positionen", "Artikel")],
    better: null,
    source: "stock",
    period: false,
    byCategory: true,
    itemLabel: "Artikel",
    value: (f) => withCost(f).reduce((s, x) => s.plus(x.m.qty!.times(x.m.cost!)), ZERO),
    coverage: stockCoverage,
  },
  {
    key: "below-min",
    group: "Bestand",
    label: "Artikel unter Mindestbestand",
    unit: "COUNT",
    formula: "Anzahl aktiver und auslaufender Artikel, deren freier Bestand unter dem Mindestbestand liegt",
    sources: ["stock_balances (Bestandsart frei)", "products.min_stock"],
    notes: ["Stichtag heute. Mit Marktfilter zählt nur der freie Bestand dieses Marktes."],
    better: "lower",
    source: "stock",
    period: false,
    byCategory: true,
    itemLabel: "Artikel",
    filter: (f) => f.kind === "MIN_CHECK",
    value: (f) => {
      const byItem = new Map<string, { free: Decimal; min: Decimal }>();
      for (const x of f) {
        const cur = byItem.get(x.item!.id) ?? { free: ZERO, min: x.m.min! };
        byItem.set(x.item!.id, { free: cur.free.plus(x.m.free ?? ZERO), min: cur.min });
      }
      return new Decimal([...byItem.values()].filter((v) => v.free.lt(v.min)).length);
    },
  },
  {
    key: "shrinkage",
    group: "Bestand",
    label: "Abschriften, Bruch und Schwund",
    unit: "EUR",
    formula: "Summe der Abgangsmengen aus Buchungen Abschrift, Bruch und Diebstahl/Schwund × Einstand",
    sources: ["stock_postings und stock_movements (Buchungsarten WRITE_OFF, BREAKAGE, THEFT)", COST_SOURCE],
    notes: ["Inventurdifferenzen sind nicht enthalten.", COST_NOTE.replace("Positionen", "Buchungen")],
    better: "lower",
    source: "moves",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: (f) => ["WRITE_OFF", "BREAKAGE", "THEFT"].includes(f.kind),
    value: (f) => withCost(f).reduce((s, x) => s.plus(x.m.qty!.times(x.m.cost!)), ZERO),
  },
  {
    key: "turnover",
    group: "Bestand",
    label: "Lagerumschlag (pro Jahr)",
    unit: "FACTOR",
    formula: "Wareneinsatz der Verkaufsbuchungen im Zeitraum, auf ein Jahr hochgerechnet ÷ Lagerwert heute (beides zum Einstand)",
    sources: ["stock_postings und stock_movements (Buchungsart SALE, alle Kanäle)", "stock_balances", COST_SOURCE],
    notes: ["Näherung: geteilt wird durch den heutigen Lagerwert, nicht durch den durchschnittlichen.", COST_NOTE.replace("Positionen", "Buchungen")],
    better: "higher",
    source: "moves",
    period: true,
    byCategory: true,
    itemLabel: "Artikel",
    filter: (f) => f.kind === "SALE" || f.kind === "STOCK",
    value: (f, { days }) => {
      const cogs = withCost(f.filter((x) => x.kind === "SALE")).reduce((s, x) => s.plus(x.m.qty!.times(x.m.cost!)), ZERO);
      const stock = withCost(f.filter((x) => x.kind === "STOCK")).reduce((s, x) => s.plus(x.m.qty!.times(x.m.cost!)), ZERO);
      if (!days || stock.lte(0)) return null;
      return cogs.times(365).div(days).div(stock);
    },
  },
  {
    key: "purchase-volume",
    group: "Einkauf",
    label: "Bestellvolumen netto",
    unit: "EUR",
    formula: "Summe Menge × Einkaufspreis aller Bestellpositionen, deren Bestellung im Zeitraum bestellt wurde",
    sources: ["purchase_orders (bestellt am) und purchase_order_items"],
    notes: ["Stornierte Bestellungen zählen nicht."],
    better: null,
    source: "purchases",
    period: true,
    byCategory: true,
    itemLabel: "Lieferant",
    value: (f) => sum(f, "value"),
  },
  {
    key: "on-time",
    group: "Einkauf",
    label: "Liefertreue",
    unit: "PERCENT",
    formula: "Anteil der Bestellungen, deren erster gebuchter Wareneingang spätestens am bestätigten (sonst gewünschten) Liefertermin lag",
    sources: ["purchase_orders (Liefertermine)", "goods_receipts (gebucht am)"],
    notes: ["Zählt Bestellungen, deren erster Wareneingang im Zeitraum gebucht wurde. Bestellungen ohne Liefertermin zählen nicht. Vollständigkeit der Lieferung wird nicht bewertet."],
    better: "higher",
    source: "deliveries",
    period: true,
    byCategory: false,
    itemLabel: "Lieferant",
    value: (f) => ratio(new Decimal(f.filter((x) => x.m.onTime?.eq(1)).length), new Decimal(f.length)),
  },
];

export const KPI_GROUPS: KpiGroup[] = ["Umsatz", "Bestand", "Einkauf", "Kundenaufträge"];
export const findKpi = (key: string) => KPIS.find((k) => k.key === key) ?? null;

// ─────────────────────────────────────────────────────────────
// Aufschlüsselung
// ─────────────────────────────────────────────────────────────

export type BreakdownRow = { id: string; label: string; href?: string; value: string | null; share: string | null };

/** Wert je Ausprägung einer Dimension, absteigend; Anteil nur bei additiven Kennzahlen (Summen, keine Durchschnitte oder Bons über mehrere Warengruppen). */
export function breakdown(kpi: KpiDef, facts: Fact[], dim: (f: Fact) => Dim | null, days: number, limit = 50): BreakdownRow[] {
  const groups = new Map<string, { d: Dim; facts: Fact[] }>();
  for (const f of facts) {
    const d = dim(f) ?? { id: "_none", label: "ohne Zuordnung" };
    const g = groups.get(d.id) ?? { d, facts: [] };
    g.facts.push(f);
    groups.set(d.id, g);
  }
  const total = kpi.value(facts, { days });
  const additive = kpi.additive ?? (kpi.unit === "EUR" || kpi.unit === "COUNT");
  return [...groups.values()]
    .map((g) => {
      const v = kpi.value(g.facts, { days });
      return { id: g.d.id, label: g.d.label, href: g.d.href, value: v?.toString() ?? null, share: additive && v && total && !total.isZero() ? v.div(total).toString() : null };
    })
    .sort((a, b) => (b.value === null ? -Infinity : Number(b.value)) - (a.value === null ? -Infinity : Number(a.value)) || a.label.localeCompare(b.label, "de"))
    .slice(0, limit);
}

/** Wochen- oder Monatsbeginn (Ortszeit Berlin) als „JJJJ-MM-TT“ */
export function bucketOf(date: Date, by: "week" | "month"): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  if (by === "month") return `${day.slice(0, 8)}01`;
  const d = new Date(`${day}T00:00:00Z`);
  const weekday = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - weekday * 86_400_000).toISOString().slice(0, 10);
}

export type TrendPoint = { bucket: string; value: string | null };

/** Verlauf je Woche (bis 120 Tage) oder Monat, lückenlos von from bis to */
export function trend(kpi: KpiDef, facts: Fact[], from: string, to: string): { by: "week" | "month"; points: TrendPoint[] } {
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  const by = days > 120 ? "month" : "week";
  const buckets: string[] = [];
  let cur = bucketOf(new Date(`${from}T12:00:00Z`), by);
  const last = bucketOf(new Date(`${to}T12:00:00Z`), by);
  while (cur <= last && buckets.length < 200) {
    buckets.push(cur);
    const d = new Date(`${cur}T00:00:00Z`);
    cur = by === "week" ? new Date(d.getTime() + 7 * 86_400_000).toISOString().slice(0, 10) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  }
  const groups = new Map<string, Fact[]>(buckets.map((b) => [b, []]));
  const timeless = facts.filter((f) => !f.date);
  for (const f of facts) if (f.date) groups.get(bucketOf(f.date, by))?.push(f);
  const bucketDays = (b: string) => {
    const start = Math.max(Date.parse(`${b}T00:00:00Z`), Date.parse(`${from}T00:00:00Z`));
    const d = new Date(`${b}T00:00:00Z`);
    const next = by === "week" ? d.getTime() + 7 * 86_400_000 : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const end = Math.min(next, Date.parse(`${to}T00:00:00Z`) + 86_400_000);
    return Math.max(1, Math.round((end - start) / 86_400_000));
  };
  return { by, points: buckets.map((b) => ({ bucket: b, value: kpi.value([...groups.get(b)!, ...timeless], { days: bucketDays(b) })?.toString() ?? null })) };
}
