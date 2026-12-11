"use client";
import { Loader2, Maximize2, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError, ProductSelect, type PickedProduct } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { FIXTURE_TYPE_LABELS, FIXTURE_TYPES } from "@/modules/space/labels";

type Errors = Record<string, string[]>;

function useSubmit() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  async function run<T>(url: string, init: { method?: string; body?: unknown }, onOk?: (data: T) => void) {
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall<T>(url, init);
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return false;
    }
    if (onOk) onOk(r.data);
    else router.refresh();
    return true;
  }
  return { busy, errors, error, run, router };
}

type Option = { id: string; code: string; name?: string; level?: number };
export type FixtureValues = {
  code: string;
  name: string;
  type: string;
  categoryId: string | null;
  locationId: string | null;
  x: number;
  y: number;
  widthCm: number;
  depthCm: number;
  rotation: number;
  shelfCount: number;
  note: string | null;
  isActive?: boolean;
};

const EMPTY: FixtureValues = { code: "", name: "", type: "GONDOLA", categoryId: null, locationId: null, x: 0, y: 0, widthCm: 250, depthCm: 60, rotation: 0, shelfCount: 5, note: null };

/** Regal anlegen bzw. ändern (Lage im Plan in Zentimetern ab linker oberer Ecke) */
export function FixtureDialog({ storeId, fixtureId, version, initial, categories, locations }: { storeId: string; fixtureId?: string; version?: number; initial?: FixtureValues; categories: Option[]; locations: Option[] }) {
  const { busy, errors, error, run, router } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState<FixtureValues>(initial ?? EMPTY);
  const text = (k: keyof FixtureValues) => (v[k] === null || v[k] === undefined ? "" : String(v[k]));
  const set = (k: keyof FixtureValues, val: string | number | boolean | null) => setV({ ...v, [k]: val });
  const p = fixtureId ? `fx-${fixtureId}` : "fx-new";
  const num = (k: "x" | "y" | "widthCm" | "depthCm" | "shelfCount", label: string, hint?: string) => (
    <Field label={label} htmlFor={`${p}-${k}`} hint={hint}>
      <Input id={`${p}-${k}`} inputMode="numeric" value={text(k)} onChange={(e) => set(k, e.target.value as unknown as number)} />
      <FieldError errors={errors} name={k} />
    </Field>
  );
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(initial ?? EMPTY); }}>
      <DialogTrigger asChild>
        {fixtureId ? <Button variant="outline"><Pencil /> Regal bearbeiten</Button> : <Button variant="accent"><Plus /> Regal anlegen</Button>}
      </DialogTrigger>
      <DialogContent title={fixtureId ? "Regal bearbeiten" : "Regal anlegen"} description="Maße und Lage in Zentimetern. Die Lage zählt ab der linken oberen Ecke des Plans." className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (fixtureId) {
              if (await run(`/api/v1/space/fixtures/${fixtureId}`, { method: "PUT", body: { ...v, version } })) setOpen(false);
            } else {
              await run<{ id: string }>("/api/v1/space/fixtures", { body: { ...v, storeId } }, (d) => router.push(`/space/fixtures/${d.id}`));
            }
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Regalnummer" htmlFor={`${p}-code`}>
              <Input id={`${p}-code`} value={v.code} onChange={(e) => set("code", e.target.value)} maxLength={20} placeholder="R-12" />
              <FieldError errors={errors} name="code" />
            </Field>
            <Field label="Bezeichnung" htmlFor={`${p}-name`}>
              <Input id={`${p}-name`} value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={100} />
              <FieldError errors={errors} name="name" />
            </Field>
            <Field label="Art" htmlFor={`${p}-type`}>
              <NativeSelect id={`${p}-type`} value={v.type} onChange={(e) => set("type", e.target.value)}>
                {FIXTURE_TYPES.map((t) => <option key={t} value={t}>{FIXTURE_TYPE_LABELS[t]}</option>)}
              </NativeSelect>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {num("widthCm", "Breite (Frontlänge, cm)")}
            {num("depthCm", "Tiefe (cm)")}
            {num("shelfCount", "Böden / Ebenen")}
            {num("x", "Lage links (x, cm)")}
            {num("y", "Lage oben (y, cm)")}
            <Field label="Drehung" htmlFor={`${p}-rot`}>
              <NativeSelect id={`${p}-rot`} value={String(v.rotation)} onChange={(e) => set("rotation", Number(e.target.value))}>
                <option value="0">waagerecht</option>
                <option value="90">senkrecht (90°)</option>
              </NativeSelect>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Warengruppe (optional)" htmlFor={`${p}-cat`}>
              <NativeSelect id={`${p}-cat`} value={v.categoryId ?? ""} onChange={(e) => set("categoryId", e.target.value || null)}>
                <option value="">keine</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{"  ".repeat(c.level ?? 0)}{c.code} {c.name}</option>)}
              </NativeSelect>
              <FieldError errors={errors} name="categoryId" />
            </Field>
            <Field label="Lagerplatz (optional)" htmlFor={`${p}-loc`} hint="Platz im Bestand, der zu diesem Regal gehört.">
              <NativeSelect id={`${p}-loc`} value={v.locationId ?? ""} onChange={(e) => set("locationId", e.target.value || null)}>
                <option value="">keiner</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
              </NativeSelect>
              <FieldError errors={errors} name="locationId" />
            </Field>
          </div>
          <Field label="Notiz (optional)" htmlFor={`${p}-note`}>
            <Input id={`${p}-note`} value={v.note ?? ""} onChange={(e) => set("note", e.target.value)} maxLength={500} />
          </Field>
          {fixtureId && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={v.isActive ?? true} onChange={(e) => set("isActive", e.target.checked)} /> Regal aktiv (deaktivierte Regale zählen nicht in der Auswertung)
            </label>
          )}
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {fixtureId ? "Speichern" : "Regal anlegen"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FloorDialog({ storeId, floor }: { storeId: string; floor: { widthCm: number; depthCm: number } | null }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ floorWidthCm: floor ? String(floor.widthCm) : "", floorDepthCm: floor ? String(floor.depthCm) : "" });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Maximize2 /> Grundfläche</Button>
      </DialogTrigger>
      <DialogContent title="Grundfläche des Verkaufsraums" description="In Zentimetern. Regale außerhalb der Fläche werden markiert.">
        <form className="space-y-3 px-5 pb-5" onSubmit={async (e) => { e.preventDefault(); if (await run(`/api/v1/space/stores/${storeId}/floor`, { method: "PUT", body: v })) setOpen(false); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Breite (cm)" htmlFor="floor-w">
              <Input id="floor-w" inputMode="numeric" value={v.floorWidthCm} onChange={(e) => setV({ ...v, floorWidthCm: e.target.value })} />
              <FieldError errors={errors} name="floorWidthCm" />
            </Field>
            <Field label="Tiefe (cm)" htmlFor="floor-d">
              <Input id="floor-d" inputMode="numeric" value={v.floorDepthCm} onChange={(e) => setV({ ...v, floorDepthCm: e.target.value })} />
              <FieldError errors={errors} name="floorDepthCm" />
            </Field>
          </div>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteFixtureButton({ fixtureId }: { fixtureId: string }) {
  const { busy, error, run, router } = useSubmit();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button variant="outline" disabled={busy} onClick={() => run(`/api/v1/space/fixtures/${fixtureId}`, { method: "DELETE" }, () => router.push("/space"))}>
        {busy ? <Loader2 className="animate-spin" /> : <Trash2 />} Regal löschen
      </Button>
      {error && <Alert variant="danger">{error}</Alert>}
    </span>
  );
}

/** Artikel auf einem Boden platzieren */
export function PlacementAddForm({ fixtureId, shelfCount }: { fixtureId: string; shelfCount: number }) {
  const { busy, errors, error, run } = useSubmit();
  const [product, setProduct] = React.useState<PickedProduct | null>(null);
  const [v, setV] = React.useState({ shelfNo: "1", facings: "1", unitsPerFacing: "1", facingWidthCm: "", note: "" });
  return (
    <form
      aria-label="Artikel platzieren"
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(`/api/v1/space/fixtures/${fixtureId}/placements`, { body: { ...v, productId: product?.id ?? "" } })) {
          setProduct(null);
          setV({ ...v, note: "" });
        }
      }}
    >
      <Field label="Artikel" htmlFor="pl-product">
        <ProductSelect id="pl-product" value={product} onChange={setProduct} />
        <FieldError errors={errors} name="productId" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Boden (1 = unten)" htmlFor="pl-shelf">
          <NativeSelect id="pl-shelf" value={v.shelfNo} onChange={(e) => setV({ ...v, shelfNo: e.target.value })}>
            {Array.from({ length: shelfCount }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Boden {n}</option>)}
          </NativeSelect>
          <FieldError errors={errors} name="shelfNo" />
        </Field>
        <Field label="Facings" htmlFor="pl-facings">
          <Input id="pl-facings" inputMode="numeric" value={v.facings} onChange={(e) => setV({ ...v, facings: e.target.value })} />
          <FieldError errors={errors} name="facings" />
        </Field>
        <Field label="Stück je Facing" htmlFor="pl-units" hint="Tiefe × Stapelhöhe">
          <Input id="pl-units" inputMode="numeric" value={v.unitsPerFacing} onChange={(e) => setV({ ...v, unitsPerFacing: e.target.value })} />
          <FieldError errors={errors} name="unitsPerFacing" />
        </Field>
        <Field label="Breite je Facing (cm)" htmlFor="pl-width" hint="optional">
          <Input id="pl-width" inputMode="numeric" value={v.facingWidthCm} onChange={(e) => setV({ ...v, facingWidthCm: e.target.value })} />
          <FieldError errors={errors} name="facingWidthCm" />
        </Field>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="outline" disabled={busy || !product}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Platzieren</Button>
    </form>
  );
}

type PlacementValues = { id: string; articleNumber: string; name: string; shelfNo: number; position: number; facings: number; unitsPerFacing: number; facingWidthCm: number | null; note: string | null; suggestedFacings: number | null };

export function PlacementEditor({ fixtureId, shelfCount, placement }: { fixtureId: string; shelfCount: number; placement: PlacementValues }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const init = () => ({ shelfNo: String(placement.shelfNo), position: String(placement.position), facings: String(placement.facings), unitsPerFacing: String(placement.unitsPerFacing), facingWidthCm: placement.facingWidthCm ? String(placement.facingWidthCm) : "", note: placement.note ?? "" });
  const [v, setV] = React.useState(init);
  const url = `/api/v1/space/fixtures/${fixtureId}/placements/${placement.id}`;
  const p = `pe-${placement.id}`;
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(init()); }}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Platzierung ${placement.articleNumber} bearbeiten`}><Pencil /></Button>
      </DialogTrigger>
      <DialogContent title={`${placement.articleNumber} ${placement.name}`} description={placement.suggestedFacings ? `Vorschlag nach Absatz: ${placement.suggestedFacings} Facings.` : "Boden, Position und Facings ändern."}>
        <form className="space-y-3 px-5 pb-5" onSubmit={async (e) => { e.preventDefault(); if (await run(url, { method: "PUT", body: v })) setOpen(false); }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Boden" htmlFor={`${p}-shelf`}>
              <NativeSelect id={`${p}-shelf`} value={v.shelfNo} onChange={(e) => setV({ ...v, shelfNo: e.target.value })}>
                {Array.from({ length: shelfCount }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Boden {n}</option>)}
              </NativeSelect>
              <FieldError errors={errors} name="shelfNo" />
            </Field>
            <Field label="Position von links" htmlFor={`${p}-pos`}>
              <Input id={`${p}-pos`} inputMode="numeric" value={v.position} onChange={(e) => setV({ ...v, position: e.target.value })} />
              <FieldError errors={errors} name="position" />
            </Field>
            <Field label="Facings" htmlFor={`${p}-facings`}>
              <Input id={`${p}-facings`} inputMode="numeric" value={v.facings} onChange={(e) => setV({ ...v, facings: e.target.value })} />
              <FieldError errors={errors} name="facings" />
            </Field>
            <Field label="Stück je Facing" htmlFor={`${p}-units`}>
              <Input id={`${p}-units`} inputMode="numeric" value={v.unitsPerFacing} onChange={(e) => setV({ ...v, unitsPerFacing: e.target.value })} />
              <FieldError errors={errors} name="unitsPerFacing" />
            </Field>
            <Field label="Breite je Facing (cm)" htmlFor={`${p}-width`}>
              <Input id={`${p}-width`} inputMode="numeric" value={v.facingWidthCm} onChange={(e) => setV({ ...v, facingWidthCm: e.target.value })} />
              <FieldError errors={errors} name="facingWidthCm" />
            </Field>
            <Field label="Notiz" htmlFor={`${p}-note`}>
              <Input id={`${p}-note`} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={300} />
            </Field>
          </div>
          {error && <Alert variant="danger">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={async () => { if (await run(url, { method: "DELETE" })) setOpen(false); }}><Trash2 /> Vom Regal nehmen</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
