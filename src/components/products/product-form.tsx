"use client";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { computeQuality } from "@/modules/products/quality";
import { ABC_CLASSES, ASSORTMENT_LABELS, ASSORTMENT_TYPES, PRODUCT_STATUS, STATUS_LABELS, XYZ_CLASSES } from "@/modules/products/schema";
import type { Lookups } from "@/modules/products/service";
import { cn } from "@/lib/utils";
import { QualityBadge } from "./badges";

type SupplierRow = {
  supplierId: string;
  supplierArticleNumber: string;
  isPreferred: boolean;
  listPurchasePrice: string;
  minOrderQuantity: string;
  leadTimeDays: string;
};

export type FormValues = {
  articleNumber: string;
  name: string;
  shortDescription: string;
  longDescription: string;
  brand: string;
  manufacturer: string;
  manufacturerArticleNumber: string;
  gtin: string;
  additionalBarcodes: string;
  categoryId: string;
  taxCodeId: string;
  baseUnitId: string;
  salesUnitId: string;
  purchaseUnitId: string;
  purchaseUnitFactor: string;
  packagingQuantity: string;
  status: string;
  assortmentType: string;
  season: string;
  serialNumberRequired: boolean;
  depositRequired: boolean;
  depositAmount: string;
  minStock: string;
  safetyStock: string;
  targetStock: string;
  replenishmentDays: string;
  defaultLocation: string;
  abcClass: string;
  xyzClass: string;
  suppliers: SupplierRow[];
};

type ApiFields = Record<string, unknown> & { suppliers?: Record<string, unknown>[]; additionalBarcodes?: string[] };

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(".", ","));
const t = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function toFormValues(f: ApiFields | null, lookups: Lookups): FormValues {
  const stk = lookups.units.find((u) => u.code === "STK")?.id ?? lookups.units[0]?.id ?? "";
  return {
    articleNumber: t(f?.articleNumber),
    name: t(f?.name),
    shortDescription: t(f?.shortDescription),
    longDescription: t(f?.longDescription),
    brand: t(f?.brand),
    manufacturer: t(f?.manufacturer),
    manufacturerArticleNumber: t(f?.manufacturerArticleNumber),
    gtin: t(f?.gtin),
    additionalBarcodes: (f?.additionalBarcodes ?? []).join("\n"),
    categoryId: t(f?.categoryId),
    taxCodeId: f ? t(f.taxCodeId) : lookups.taxCodes.find((x) => x.key === "1")?.id ?? "",
    baseUnitId: f ? t(f.baseUnitId) : stk,
    salesUnitId: t(f?.salesUnitId),
    purchaseUnitId: t(f?.purchaseUnitId),
    purchaseUnitFactor: s(f?.purchaseUnitFactor),
    packagingQuantity: s(f?.packagingQuantity),
    status: t(f?.status) || "DRAFT",
    assortmentType: t(f?.assortmentType) || "CORE",
    season: t(f?.season),
    serialNumberRequired: Boolean(f?.serialNumberRequired),
    depositRequired: Boolean(f?.depositRequired),
    depositAmount: s(f?.depositAmount),
    minStock: s(f?.minStock),
    safetyStock: s(f?.safetyStock),
    targetStock: s(f?.targetStock),
    replenishmentDays: t(f?.replenishmentDays),
    defaultLocation: t(f?.defaultLocation),
    abcClass: t(f?.abcClass),
    xyzClass: t(f?.xyzClass),
    suppliers: (f?.suppliers ?? []).map((x) => ({
      supplierId: t(x.supplierId),
      supplierArticleNumber: t(x.supplierArticleNumber),
      isPreferred: Boolean(x.isPreferred),
      listPurchasePrice: s(x.listPurchasePrice),
      minOrderQuantity: s(x.minOrderQuantity),
      leadTimeDays: t(x.leadTimeDays),
    })),
  };
}

function toPayload(v: FormValues) {
  return {
    ...v,
    additionalBarcodes: v.additionalBarcodes.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean),
    replenishmentDays: v.replenishmentDays,
    suppliers: v.suppliers.map((x) => ({ ...x })),
  };
}

const n = (v: string) => (v.trim() === "" ? null : v.trim().replace(",", "."));

export function ProductForm({
  lookups,
  initial,
  productId,
  version,
  canChangeStatus,
}: {
  lookups: Lookups;
  initial: FormValues;
  productId?: string;
  version?: number;
  canChangeStatus: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = React.useState<FormValues>(initial);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [formError, setFormError] = React.useState<{ title: string; text: string } | null>(null);
  const [pending, setPending] = React.useState(false);
  const isEdit = Boolean(productId);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setValues((prev) => ({ ...prev, [key]: value }));
  const setSupplier = (i: number, patch: Partial<SupplierRow>) =>
    setValues((prev) => ({
      ...prev,
      suppliers: prev.suppliers.map((row, j) => {
        if (j === i) return { ...row, ...patch };
        return patch.isPreferred ? { ...row, isPreferred: false } : row;
      }),
    }));

  const quality = React.useMemo(
    () =>
      computeQuality({
        status: values.status,
        assortmentType: values.assortmentType,
        shortDescription: values.shortDescription.trim() || null,
        longDescription: values.longDescription.trim() || null,
        brand: values.brand.trim() || null,
        manufacturer: values.manufacturer.trim() || null,
        manufacturerArticleNumber: values.manufacturerArticleNumber.trim() || null,
        gtin: values.gtin.trim() || null,
        additionalBarcodes: values.additionalBarcodes.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean),
        categoryId: values.categoryId || null,
        taxCodeId: values.taxCodeId || null,
        season: values.season.trim() || null,
        minStock: n(values.minStock),
        safetyStock: n(values.safetyStock),
        targetStock: n(values.targetStock),
        replenishmentDays: values.replenishmentDays.trim() === "" ? null : Number(values.replenishmentDays),
        suppliers: values.suppliers.map((x) => ({ isPreferred: x.isPreferred, listPurchasePrice: n(x.listPurchasePrice) })),
      }),
    [values],
  );

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    setFormError(null);
    try {
      const res = await fetch(isEdit ? `/api/v1/products/${productId}` : "/api/v1/products", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isEdit ? { ...toPayload(values), version } : toPayload(values)),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        router.push(`/products/${body.id}?saved=1`);
        router.refresh();
        return;
      }
      const err = body?.error;
      if (res.status === 422) {
        setErrors(err?.details?.fieldErrors ?? {});
        setFormError({ title: "Bitte Eingaben prüfen", text: err?.message ?? "Einige Felder sind ungültig." });
      } else if (res.status === 409) {
        setFormError({ title: "Konflikt", text: err?.message ?? "Der Datensatz wurde zwischenzeitlich geändert." });
      } else if (res.status === 403) {
        setFormError({ title: "Keine Berechtigung", text: err?.message ?? "Für diese Aktion fehlt die Berechtigung." });
      } else if (res.status === 401) {
        router.push("/login");
      } else {
        setFormError({ title: "Speichern fehlgeschlagen", text: err?.message ?? "Bitte erneut versuchen." });
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setFormError({ title: "Keine Verbindung", text: "Der Server ist nicht erreichbar. Ihre Eingaben bleiben erhalten." });
    } finally {
      setPending(false);
    }
  }

  const field = (key: string, label: string, control: React.ReactElement<Record<string, unknown>>, opts: { hint?: string; required?: boolean; className?: string } = {}) => {
    const id = `f-${key}`;
    const errs = errors[key];
    const describedBy = [errs ? `${id}-error` : null, opts.hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined;
    return (
      <div className={cn("space-y-1.5", opts.className)}>
        <Label htmlFor={id}>
          {label}
          {opts.required && <span className="text-danger" aria-hidden> *</span>}
        </Label>
        {React.cloneElement(control, { id, "aria-invalid": errs ? true : undefined, "aria-describedby": describedBy, "aria-required": opts.required || undefined })}
        {opts.hint && !errs && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">{opts.hint}</p>
        )}
        {errs && (
          <p id={`${id}-error`} className="text-xs text-danger">{errs.join(" ")}</p>
        )}
      </div>
    );
  };

  const text = (key: keyof FormValues, props: React.ComponentProps<"input"> = {}) => (
    <Input value={values[key] as string} onChange={(e) => set(key, e.target.value as never)} {...props} />
  );

  const unitOptions = (empty: string) => (
    <>
      <option value="">{empty}</option>
      {lookups.units.map((u) => (
        <option key={u.id} value={u.id}>{u.label}</option>
      ))}
    </>
  );

  const statusOptions = isEdit ? PRODUCT_STATUS : (["DRAFT", "ACTIVE"] as const);
  const supplierErrors = Object.entries(errors).filter(([k]) => k.startsWith("suppliers"));

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5 xl:grid-cols-[1fr_300px]">
      <div className="space-y-5">
        {formError && (
          <Alert variant={formError.title === "Konflikt" ? "warning" : "danger"} title={formError.title}>
            {formError.text}
            {formError.title === "Konflikt" && productId && (
              <>
                {" "}
                <Link className="underline" href={`/products/${productId}`}>Aktuellen Stand anzeigen</Link>
              </>
            )}
          </Alert>
        )}

        <Card>
          <CardHeader><CardTitle>Identifikation</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {field("articleNumber", "Interne Artikelnummer", text("articleNumber", { autoComplete: "off", maxLength: 40 }), { required: true, hint: "Eindeutig im Unternehmen, z. B. 100245" })}
            {field("gtin", "GTIN/EAN (Haupt-Barcode)", text("gtin", { inputMode: "numeric", autoComplete: "off" }), { hint: "8, 12, 13 oder 14 Ziffern – Prüfziffer wird geprüft. Scanner-Eingabe möglich." })}
            {field("name", "Artikelbezeichnung", text("name", { maxLength: 120 }), { required: true, className: "sm:col-span-2" })}
            {field("brand", "Marke", text("brand"))}
            {field("manufacturer", "Hersteller", text("manufacturer"))}
            {field("manufacturerArticleNumber", "Herstellerartikelnummer", text("manufacturerArticleNumber"))}
            {field(
              "additionalBarcodes",
              "Weitere Barcodes",
              <Textarea rows={2} value={values.additionalBarcodes} onChange={(e) => set("additionalBarcodes", e.target.value)} />,
              { hint: "Ein Barcode pro Zeile (z. B. Gebinde-GTIN, Instore-Code)" },
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Beschreibung</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            {field("shortDescription", "Kurzbeschreibung", text("shortDescription", { maxLength: 255 }))}
            {field("longDescription", "Langbeschreibung", <Textarea rows={4} value={values.longDescription} onChange={(e) => set("longDescription", e.target.value)} />)}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Klassifizierung und Sortiment</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {field(
              "categoryId",
              "Warengruppe",
              <NativeSelect value={values.categoryId} onChange={(e) => set("categoryId", e.target.value)}>
                <option value="">– keine –</option>
                {lookups.categories.map((c) => (
                  <option key={c.id} value={c.id}>{"  ".repeat(c.level)}{c.label}</option>
                ))}
              </NativeSelect>,
            )}
            {field(
              "taxCodeId",
              "Steuerschlüssel",
              <NativeSelect value={values.taxCodeId} onChange={(e) => set("taxCodeId", e.target.value)}>
                <option value="">– keiner –</option>
                {lookups.taxCodes.map((x) => (
                  <option key={x.id} value={x.id}>{x.label}</option>
                ))}
              </NativeSelect>,
            )}
            {field(
              "status",
              "Sortimentsstatus",
              <NativeSelect value={values.status} onChange={(e) => set("status", e.target.value)} disabled={isEdit && !canChangeStatus}>
                {statusOptions.map((x) => (
                  <option key={x} value={x}>{STATUS_LABELS[x]}</option>
                ))}
              </NativeSelect>,
              { hint: isEdit && !canChangeStatus ? "Statusänderungen erfordern eine gesonderte Berechtigung." : "Artikel werden nicht gelöscht, sondern ausgelistet." },
            )}
            {field(
              "assortmentType",
              "Sortimentsart",
              <NativeSelect value={values.assortmentType} onChange={(e) => set("assortmentType", e.target.value)}>
                {ASSORTMENT_TYPES.map((x) => (
                  <option key={x} value={x}>{ASSORTMENT_LABELS[x]}</option>
                ))}
              </NativeSelect>,
            )}
            {field("season", "Saisonkennzeichen", text("season", { placeholder: "z. B. Frühjahr" }))}
            <div className="grid grid-cols-2 gap-4">
              {field(
                "abcClass",
                "ABC-Klasse",
                <NativeSelect value={values.abcClass} onChange={(e) => set("abcClass", e.target.value)}>
                  <option value="">–</option>
                  {ABC_CLASSES.map((x) => (
                    <option key={x} value={x}>{x}</option>
                  ))}
                </NativeSelect>,
              )}
              {field(
                "xyzClass",
                "XYZ-Klasse",
                <NativeSelect value={values.xyzClass} onChange={(e) => set("xyzClass", e.target.value)}>
                  <option value="">–</option>
                  {XYZ_CLASSES.map((x) => (
                    <option key={x} value={x}>{x}</option>
                  ))}
                </NativeSelect>,
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Einheiten und Verpackung</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {field("baseUnitId", "Basiseinheit (Bestandsführung)", <NativeSelect value={values.baseUnitId} onChange={(e) => set("baseUnitId", e.target.value)}>{unitOptions("– bitte wählen –")}</NativeSelect>, { required: true })}
            {field("salesUnitId", "Verkaufseinheit", <NativeSelect value={values.salesUnitId} onChange={(e) => set("salesUnitId", e.target.value)}>{unitOptions("wie Basiseinheit")}</NativeSelect>)}
            {field("purchaseUnitId", "Einkaufseinheit", <NativeSelect value={values.purchaseUnitId} onChange={(e) => set("purchaseUnitId", e.target.value)}>{unitOptions("wie Basiseinheit")}</NativeSelect>)}
            {field("purchaseUnitFactor", "Umrechnungsfaktor", text("purchaseUnitFactor", { inputMode: "decimal" }), { hint: "1 Einkaufseinheit = x Basiseinheiten (z. B. 1 Palette = 40 Sack)" })}
            {field("packagingQuantity", "Verpackungseinheit (Menge)", text("packagingQuantity", { inputMode: "decimal" }), { hint: "Inhalt je Verpackung in Basiseinheiten" })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Disposition und Lager</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            {field("minStock", "Mindestbestand", text("minStock", { inputMode: "decimal" }))}
            {field("safetyStock", "Sicherheitsbestand", text("safetyStock", { inputMode: "decimal" }))}
            {field("targetStock", "Zielbestand", text("targetStock", { inputMode: "decimal" }))}
            {field("replenishmentDays", "Wiederbeschaffungszeit (Tage)", text("replenishmentDays", { inputMode: "numeric" }))}
            {field("defaultLocation", "Lagerplatz", text("defaultLocation", { placeholder: "z. B. A-01-03" }))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Merkmale</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={values.serialNumberRequired} onChange={(e) => set("serialNumberRequired", e.target.checked)} /> Seriennummernpflicht
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={values.depositRequired} onChange={(e) => set("depositRequired", e.target.checked)} /> Pfandpflichtig
            </label>
            {field("depositAmount", "Pfandbetrag (EUR)", text("depositAmount", { inputMode: "decimal", disabled: !values.depositRequired }))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Lieferanten und Einkaufskonditionen</CardTitle>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={lookups.suppliers.length === 0}
              onClick={() =>
                set("suppliers", [
                  ...values.suppliers,
                  { supplierId: "", supplierArticleNumber: "", isPreferred: values.suppliers.length === 0, listPurchasePrice: "", minOrderQuantity: "", leadTimeDays: "" },
                ])
              }
            >
              <Plus /> Lieferant hinzufügen
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {supplierErrors.length > 0 && (
              <Alert variant="danger">{supplierErrors.flatMap(([, m]) => m).join(" ")}</Alert>
            )}
            {values.suppliers.length === 0 && <p className="text-sm text-muted-foreground">Noch kein Lieferant zugeordnet.</p>}
            {values.suppliers.map((row, i) => (
              <fieldset key={i} className="grid gap-3 rounded-md border p-3 sm:grid-cols-6">
                <legend className="sr-only">Lieferant {i + 1}</legend>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor={`sup-${i}`}>Lieferant</Label>
                  <NativeSelect id={`sup-${i}`} value={row.supplierId} onChange={(e) => setSupplier(i, { supplierId: e.target.value })}>
                    <option value="">– bitte wählen –</option>
                    {lookups.suppliers.map((x) => (
                      <option key={x.id} value={x.id}>{x.label}</option>
                    ))}
                  </NativeSelect>
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`sup-nr-${i}`}>Lief.-Artikelnr.</Label>
                  <Input id={`sup-nr-${i}`} value={row.supplierArticleNumber} onChange={(e) => setSupplier(i, { supplierArticleNumber: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`sup-ek-${i}`}>Listen-EK (EUR)</Label>
                  <Input id={`sup-ek-${i}`} inputMode="decimal" value={row.listPurchasePrice} onChange={(e) => setSupplier(i, { listPurchasePrice: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`sup-wbz-${i}`}>Lieferzeit (Tage)</Label>
                  <Input id={`sup-wbz-${i}`} inputMode="numeric" value={row.leadTimeDays} onChange={(e) => setSupplier(i, { leadTimeDays: e.target.value })} />
                </div>
                <div className="flex items-end justify-between gap-2">
                  <label className="flex items-center gap-2 pb-2 text-sm">
                    <Checkbox checked={row.isPreferred} onChange={(e) => setSupplier(i, { isPreferred: e.target.checked })} /> Haupt&shy;lieferant
                  </label>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Lieferant ${i + 1} entfernen`} onClick={() => set("suppliers", values.suppliers.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </Button>
                </div>
              </fieldset>
            ))}
          </CardContent>
        </Card>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-20 xl:self-start">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Datenqualität</CardTitle>
            <QualityBadge score={quality.score} />
          </CardHeader>
          <CardContent>
            {quality.issues.length === 0 ? (
              <p className="text-sm text-success">Keine Auffälligkeiten.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {quality.issues.map((i) => (
                  <li key={i.code} className="flex gap-2">
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", i.severity === "error" ? "bg-danger" : i.severity === "warning" ? "bg-warning" : "bg-muted-foreground")} aria-hidden />
                    <span>{i.message} <span className="text-muted-foreground">(−{i.weight})</span></span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted-foreground">Vorschau – der Score wird beim Speichern serverseitig berechnet.</p>
          </CardContent>
        </Card>
        <div className="flex gap-2">
          <Button type="submit" size="lg" className="flex-1" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />} {isEdit ? "Änderungen speichern" : "Artikel anlegen"}
          </Button>
          <Button type="button" variant="outline" size="lg" onClick={() => router.back()}>
            Abbrechen
          </Button>
        </div>
      </aside>
    </form>
  );
}
