"use client";
import { FileText, Loader2, Save, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, Label, NativeSelect } from "@/components/ui/input";
import { apiCall, openPdf } from "@/lib/api-client";
import { FORMAT_PRESETS, defaultLayout, labelLayoutSchema, type LabelData, type LabelLayout } from "@/modules/labels/layout";
import { LabelPreview, SheetPreview } from "./label-preview";

const SAMPLES: LabelData[] = [
  { productId: "b1", articleNumber: "500001", name: "Zement CEM II 32,5 R, 25 kg (Beispiel)", gtin: "2900000000018", unitLabel: "Sack", grossPrice: "7.79", basePriceText: "1 kg = 0,31 €", isPromotion: false, validFrom: null, validTo: null, priceListName: null },
  { productId: "b2", articleNumber: "100001", name: "Akku-Bohrschrauber 18 V, 2 Akkus (Beispiel)", gtin: "2900000000025", unitLabel: "Stück", grossPrice: "129.00", basePriceText: null, isPromotion: true, validFrom: null, validTo: "2026-12-31T23:00:00.000Z", priceListName: null },
];

const FIELD_LABELS: Record<keyof LabelLayout["fields"], string> = {
  name: "Artikelbezeichnung",
  price: "Verkaufspreis",
  basePrice: "Grundpreis",
  unit: "Einheit",
  articleNumber: "Artikelnummer",
  barcode: "Barcode (EAN)",
  qrCode: "QR-Code (wenn kein Barcode)",
  promotion: "Aktionskennzeichen",
  logo: "Unternehmenslogo",
  validity: "Aktionszeitraum",
};

type Props = {
  templateId?: string;
  initial?: { name: string; description: string | null; layout: LabelLayout; logoDataUrl: string | null; currentVersion: number; isActive: boolean };
  canEdit: boolean;
};

export function TemplateDesigner({ templateId, initial, canEdit }: Props) {
  const router = useRouter();
  const [name, setName] = React.useState(initial?.name ?? "");
  const [description, setDescription] = React.useState(initial?.description ?? "");
  const [layout, setLayout] = React.useState<LabelLayout>(initial?.layout ?? defaultLayout());
  const [logo, setLogo] = React.useState<string | null>(initial?.logoDataUrl ?? null);
  const [logoChanged, setLogoChanged] = React.useState(false);
  const [isActive, setIsActive] = React.useState(initial?.isActive ?? true);
  const [changeNote, setChangeNote] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; title: string; text: string } | null>(null);
  const [pending, setPending] = React.useState(false);

  const valid = labelLayoutSchema.safeParse(layout);
  const localErrors: Record<string, string[]> = {};
  if (!valid.success) for (const i of valid.error.issues) (localErrors[i.path.join(".")] ??= []).push(i.message);

  const setFormat = (patch: Partial<LabelLayout["format"]>) => setLayout((l) => ({ ...l, format: { ...l.format, ...patch } }));
  const setStyle = (patch: Partial<LabelLayout["style"]>) => setLayout((l) => ({ ...l, style: { ...l.style, ...patch } }));
  const setField = (k: keyof LabelLayout["fields"], v: boolean) => setLayout((l) => ({ ...l, fields: { ...l.fields, [k]: v } }));

  function applyPreset(key: string) {
    const d = defaultLayout(key);
    setLayout((l) => ({ ...l, format: d.format, style: { ...l.style, nameFontSize: d.style.nameFontSize, priceFontSize: d.style.priceFontSize, paddingMm: d.style.paddingMm } }));
  }

  function onLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type)) return setErrors({ logo: ["Bitte eine PNG- oder JPEG-Datei wählen."] });
    if (file.size > 200 * 1024) return setErrors({ logo: ["Das Logo darf höchstens 200 KB groß sein."] });
    const reader = new FileReader();
    reader.onload = () => {
      setLogo(String(reader.result));
      setLogoChanged(true);
      setField("logo", true);
    };
    reader.readAsDataURL(file);
  }

  const logoPayload = logoChanged ? logo : templateId ? "keep" : logo;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    setMsg(null);
    const r = await apiCall<{ id: string; currentVersion: number }>(templateId ? `/api/v1/labels/templates/${templateId}` : "/api/v1/labels/templates", {
      method: templateId ? "PUT" : "POST",
      body: templateId ? { name, description, layout, logo: logoPayload, baseVersion: initial!.currentVersion, changeNote, isActive } : { name, description, layout, logo: logoPayload },
    });
    setPending(false);
    if (r.ok) {
      setMsg({ ok: true, title: "Gespeichert", text: `Version ${r.data.currentVersion} wurde angelegt.` });
      setLogoChanged(false);
      setChangeNote("");
      if (!templateId) router.push(`/labels/templates/${r.data.id}`);
      router.refresh();
    } else {
      setErrors(r.fieldErrors);
      setMsg({ ok: false, title: r.title, text: r.message });
    }
  }

  async function pdfPreview() {
    const r = await openPdf("/api/v1/labels/templates/preview", { layout, logo: logo ?? null });
    if (!r.ok) setMsg({ ok: false, title: r.title, text: r.message });
  }

  const err = (k: string) => {
    const list = errors[k] ?? errors[`layout.${k}`] ?? localErrors[k];
    return list ? <p className="text-xs text-danger">{list.join(" ")}</p> : null;
  };
  const num = (label: string, value: number, onChange: (v: number) => void, key: string, step = 0.5) => (
    <div className="space-y-1">
      <Label htmlFor={`td-${key}`} className="text-xs">{label}</Label>
      <Input id={`td-${key}`} type="number" step={step} value={Number.isFinite(value) ? value : ""} disabled={!canEdit} onChange={(e) => onChange(e.target.valueAsNumber)} />
      {err(key)}
    </div>
  );
  const f = layout.format;
  const presetKey = FORMAT_PRESETS.find((p) => JSON.stringify(p.format) === JSON.stringify(f))?.key ?? "";

  return (
    <form onSubmit={save} noValidate className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="space-y-5">
        {msg && <Alert variant={msg.ok ? "success" : "danger"} title={msg.title}>{msg.text}</Alert>}
        <Card>
          <CardHeader><CardTitle>Vorlage</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="td-name">Name <span className="text-danger" aria-hidden>*</span></Label>
              <Input id="td-name" value={name} maxLength={80} disabled={!canEdit} onChange={(e) => setName(e.target.value)} aria-invalid={errors.name ? true : undefined} />
              {err("name")}
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="td-desc">Beschreibung</Label>
              <Input id="td-desc" value={description} maxLength={300} disabled={!canEdit} onChange={(e) => setDescription(e.target.value)} />
            </div>
            {templateId && (
              <>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="td-note">Änderungsnotiz für die neue Version</Label>
                  <Input id="td-note" value={changeNote} maxLength={300} disabled={!canEdit} onChange={(e) => setChangeNote(e.target.value)} placeholder="z. B. Preis größer, Logo ergänzt" />
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={isActive} disabled={!canEdit} onChange={(e) => setIsActive(e.target.checked)} /> Vorlage aktiv
                </label>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Format</CardTitle>
            <CardDescription>Papier- und Etikettenmaße in Millimetern</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="td-preset" className="text-xs">Formatvorlage</Label>
              <NativeSelect id="td-preset" value={presetKey} disabled={!canEdit} onChange={(e) => e.target.value && applyPreset(e.target.value)}>
                <option value="">Benutzerdefiniert</option>
                {FORMAT_PRESETS.map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="td-kind" className="text-xs">Druckart</Label>
              <NativeSelect id="td-kind" value={f.kind} disabled={!canEdit} onChange={(e) => setFormat(e.target.value === "SINGLE" ? { kind: "SINGLE", columns: 1, rows: 1, pageWidthMm: f.labelWidthMm, pageHeightMm: f.labelHeightMm, marginLeftMm: 0, marginTopMm: 0, gapXMm: 0, gapYMm: 0 } : { kind: "SHEET" })}>
                <option value="SHEET">Bogen mit mehreren Etiketten (z. B. A4)</option>
                <option value="SINGLE">Einzeletikett je Seite (Etikettendrucker, Schild)</option>
              </NativeSelect>
              {err("format.kind")}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {num("Etikett Breite", f.labelWidthMm, (v) => setFormat(f.kind === "SINGLE" ? { labelWidthMm: v, pageWidthMm: v } : { labelWidthMm: v }), "format.labelWidthMm")}
              {num("Etikett Höhe", f.labelHeightMm, (v) => setFormat(f.kind === "SINGLE" ? { labelHeightMm: v, pageHeightMm: v } : { labelHeightMm: v }), "format.labelHeightMm")}
              {f.kind === "SHEET" && (
                <>
                  {num("Spalten", f.columns, (v) => setFormat({ columns: Math.round(v) }), "format.columns", 1)}
                  {num("Zeilen", f.rows, (v) => setFormat({ rows: Math.round(v) }), "format.rows", 1)}
                  {num("Seite Breite", f.pageWidthMm, (v) => setFormat({ pageWidthMm: v }), "format.pageWidthMm")}
                  {num("Seite Höhe", f.pageHeightMm, (v) => setFormat({ pageHeightMm: v }), "format.pageHeightMm")}
                  {num("Rand oben", f.marginTopMm, (v) => setFormat({ marginTopMm: v }), "format.marginTopMm")}
                  {num("Rand links", f.marginLeftMm, (v) => setFormat({ marginLeftMm: v }), "format.marginLeftMm")}
                  {num("Abstand waagerecht", f.gapXMm, (v) => setFormat({ gapXMm: v }), "format.gapXMm")}
                  {num("Abstand senkrecht", f.gapYMm, (v) => setFormat({ gapYMm: v }), "format.gapYMm")}
                </>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Inhalt und Gestaltung</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="mb-1 text-sm font-medium">Angezeigte Felder</legend>
              {(Object.keys(FIELD_LABELS) as (keyof LabelLayout["fields"])[]).map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={layout.fields[k]} disabled={!canEdit} onChange={(e) => setField(k, e.target.checked)} /> {FIELD_LABELS[k]}
                </label>
              ))}
            </fieldset>
            {layout.fields.qrCode && (
              <div className="space-y-1">
                <Label htmlFor="td-qr" className="text-xs">Inhalt des QR-Codes</Label>
                <NativeSelect id="td-qr" value={layout.qrContent} disabled={!canEdit} onChange={(e) => setLayout({ ...layout, qrContent: e.target.value as "ARTICLE_NUMBER" | "GTIN" })}>
                  <option value="ARTICLE_NUMBER">Artikelnummer</option>
                  <option value="GTIN">GTIN/EAN</option>
                </NativeSelect>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {num("Schrift Bezeichnung (pt)", layout.style.nameFontSize, (v) => setStyle({ nameFontSize: v }), "style.nameFontSize")}
              {num("Schrift Preis (pt)", layout.style.priceFontSize, (v) => setStyle({ priceFontSize: v }), "style.priceFontSize", 1)}
              {num("Innenabstand (mm)", layout.style.paddingMm, (v) => setStyle({ paddingMm: v }), "style.paddingMm")}
              <div className="space-y-1">
                <Label htmlFor="td-color" className="text-xs">Akzentfarbe</Label>
                <Input id="td-color" type="color" value={layout.style.accentColor} disabled={!canEdit} onChange={(e) => setStyle({ accentColor: e.target.value.toUpperCase() })} className="p-1" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={layout.style.border} disabled={!canEdit} onChange={(e) => setStyle({ border: e.target.checked })} /> Rahmen drucken (Schnittkante)
            </label>
            <div className="space-y-1">
              <span className="text-sm font-medium">Unternehmenslogo</span>
              <div className="flex flex-wrap items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- Vorschau eines hochgeladenen Logos (Data-URL) */}
                {logo && <img src={logo} alt="Logo" className="h-8 max-w-32 rounded border object-contain" />}
                {canEdit && (
                  <>
                    <Label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs font-medium hover:bg-muted">
                      <Upload className="size-4" aria-hidden /> Logo wählen
                      <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={onLogo} />
                    </Label>
                    {logo && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => { setLogo(null); setLogoChanged(true); }}>
                        <Trash2 /> Entfernen
                      </Button>
                    )}
                  </>
                )}
              </div>
              <p className="text-xs text-muted-foreground">PNG oder JPEG, höchstens 200 KB.</p>
              {err("logo")}
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <Button type="submit" disabled={pending || !valid.success}>
              {pending ? <Loader2 className="animate-spin" /> : <Save />} {templateId ? "Als neue Version speichern" : "Vorlage anlegen"}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={pdfPreview} disabled={!valid.success}>
            <FileText /> PDF-Druckvorschau
          </Button>
        </div>
      </div>

      <div className="space-y-5 xl:sticky xl:top-4 xl:self-start">
        <Card>
          <CardHeader>
            <CardTitle>Vorschau</CardTitle>
            <CardDescription>Beispielartikel – entspricht dem PDF-Druck</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {valid.success ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  {SAMPLES.map((s) => (
                    <LabelPreview key={s.productId} layout={layout} data={s} logoUrl={layout.fields.logo ? logo : null} className="w-full rounded border shadow-xs" />
                  ))}
                </div>
                {f.kind === "SHEET" && (
                  <div>
                    <p className="mb-1 text-xs text-muted-foreground">Seite ({f.pageWidthMm} × {f.pageHeightMm} mm, {f.columns * f.rows} Etiketten)</p>
                    <SheetPreview layout={layout} labels={[...SAMPLES, ...SAMPLES]} logoUrl={layout.fields.logo ? logo : null} className="mx-auto w-full max-w-sm rounded border shadow-xs" />
                  </div>
                )}
              </>
            ) : (
              <Alert variant="warning">Die Vorschau erscheint, sobald alle Maße gültig sind.</Alert>
            )}
          </CardContent>
        </Card>
      </div>
    </form>
  );
}
