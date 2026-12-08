"use client";
import { CheckCircle2, FileDown, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { Label, NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { ImportBatchSummary, RowResult } from "@/modules/products/import/service";
import { formatDateTime } from "@/lib/utils";

type Field = { key: string; label: string; required: boolean };
type Upload = {
  batch: ImportBatchSummary;
  headers: string[];
  suggestedMapping: Record<string, string>;
  preview: Record<string, string>[];
  duplicateOf: { id: string; committedAt: string | null } | null;
};
type Validation = { batch: ImportBatchSummary; toCreate: number; toUpdate: number; rows: RowResult[] };

const STATUS_TEXT: Record<string, string> = {
  UPLOADED: "Hochgeladen",
  VALIDATED: "Geprüft",
  COMMITTING: "Wird übernommen",
  COMMITTED: "Übernommen",
  FAILED: "Fehlgeschlagen",
};

async function call<T>(url: string, init: RequestInit): Promise<{ ok: true; data: T } | { ok: false; message: string; details?: unknown }> {
  try {
    const res = await fetch(url, init);
    const body = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data: body as T };
    return { ok: false, message: body?.error?.message ?? `Fehler ${res.status}`, details: body?.error?.details };
  } catch {
    return { ok: false, message: "Der Server ist nicht erreichbar." };
  }
}

export function ImportWizard({ fields, history }: { fields: Field[]; history: ImportBatchSummary[] }) {
  const router = useRouter();
  const [upload, setUpload] = React.useState<Upload | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, string>>({});
  const [mode, setMode] = React.useState<"UPSERT" | "CREATE_ONLY">("UPSERT");
  const [validation, setValidation] = React.useState<Validation | null>(null);
  const [committed, setCommitted] = React.useState<ImportBatchSummary | null>(null);
  const [busy, setBusy] = React.useState<"upload" | "validate" | "commit" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const reset = () => {
    setUpload(null);
    setValidation(null);
    setCommitted(null);
    setError(null);
  };

  async function onUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = new FormData(e.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError("Bitte eine Datei auswählen.");
      return;
    }
    setBusy("upload");
    const res = await call<Upload>("/api/v1/imports", { method: "POST", body: form });
    setBusy(null);
    if (!res.ok) return setError(res.message);
    setUpload(res.data);
    setMapping(res.data.suggestedMapping);
    setValidation(null);
  }

  async function onValidate() {
    if (!upload) return;
    setBusy("validate");
    setError(null);
    const res = await call<Validation>(`/api/v1/imports/${upload.batch.id}/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mapping, mode }),
    });
    setBusy(null);
    if (!res.ok) {
      const m = (res.details as { fieldErrors?: { mapping?: string[] } } | undefined)?.fieldErrors?.mapping;
      return setError(m ? `${res.message} ${m.join(" ")}` : res.message);
    }
    setValidation(res.data);
  }

  async function onCommit() {
    if (!upload) return;
    setBusy("commit");
    setError(null);
    const res = await call<{ batch: ImportBatchSummary }>(`/api/v1/imports/${upload.batch.id}/commit`, { method: "POST" });
    setBusy(null);
    if (!res.ok) return setError(res.message);
    setCommitted(res.data.batch);
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {error && <Alert variant="danger" title="Import nicht möglich">{error}</Alert>}

      {committed ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 py-6">
            <div className="flex items-center gap-2 text-success">
              <CheckCircle2 className="size-5" /> <span className="font-medium">Import übernommen</span>
            </div>
            <p className="text-sm">
              {committed.createdCount} Artikel angelegt, {committed.updatedCount} aktualisiert, {committed.skippedCount} übersprungen, {committed.errorRows} fehlerhafte Zeilen nicht übernommen.
            </p>
            <div className="flex gap-2">
              <Button asChild><Link href="/products?sort=updatedAt&dir=desc">Zur Artikelliste</Link></Button>
              <Button variant="outline" onClick={reset}>Weitere Datei importieren</Button>
            </div>
          </CardContent>
        </Card>
      ) : !upload ? (
        <Card>
          <CardHeader>
            <CardTitle>1. Datei hochladen</CardTitle>
            <CardDescription>CSV (Trennzeichen ; oder ,) oder Excel (.xlsx), erste Zeile mit Spaltenüberschriften. Maximal 10 MB bzw. 10.000 Zeilen.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onUpload} className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="import-file">Datei</Label>
                <input id="import-file" name="file" type="file" accept=".csv,.txt,.xlsx" className="block w-full rounded-md border border-input bg-card p-1.5 text-sm file:mr-3 file:rounded file:border-0 file:bg-muted file:px-3 file:py-1.5" />
              </div>
              <Button type="submit" disabled={busy !== null}>
                {busy === "upload" ? <Loader2 className="animate-spin" /> : <Upload />} Hochladen
              </Button>
              <Button variant="outline" asChild>
                <a href="/vorlagen/artikel-import-vorlage.csv" download><FileDown /> Vorlage</a>
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>2. Spalten zuordnen</CardTitle>
              <CardDescription>
                Datei „{upload.batch.fileName}“ mit {upload.batch.totalRows} Zeilen. Vorschläge wurden anhand der Spaltenüberschriften erstellt.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {upload.duplicateOf && (
                <Alert variant="warning" title="Diese Datei wurde bereits importiert">
                  Eine inhaltsgleiche Datei wurde am {formatDateTime(upload.duplicateOf.committedAt)} übernommen. Ein erneuter Import ist möglich; unveränderte Artikel werden übersprungen.
                </Alert>
              )}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {fields.map((f) => (
                  <div key={f.key} className="space-y-1">
                    <Label htmlFor={`map-${f.key}`}>
                      {f.label}
                      {f.required && <span className="text-danger"> *</span>}
                    </Label>
                    <NativeSelect id={`map-${f.key}`} value={mapping[f.key] ?? ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}>
                      <option value="">– nicht importieren –</option>
                      {upload.headers.map((h) => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </NativeSelect>
                  </div>
                ))}
              </div>
              <fieldset className="flex flex-wrap gap-4 text-sm">
                <legend className="mb-1 text-sm font-medium">Bestehende Artikel (gleiche Artikelnummer)</legend>
                <label className="flex items-center gap-2"><input type="radio" name="mode" checked={mode === "UPSERT"} onChange={() => setMode("UPSERT")} /> aktualisieren</label>
                <label className="flex items-center gap-2"><input type="radio" name="mode" checked={mode === "CREATE_ONLY"} onChange={() => setMode("CREATE_ONLY")} /> überspringen (nur Neuanlage)</label>
              </fieldset>
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Vorschau der ersten {upload.preview.length} Zeilen</summary>
                <div className="mt-2 rounded border">
                  <Table>
                    <THead><tr>{upload.headers.map((h) => <TH key={h}>{h}</TH>)}</tr></THead>
                    <TBody>
                      {upload.preview.map((r, i) => (
                        <TR key={i}>{upload.headers.map((h) => <TD key={h} className="whitespace-nowrap">{r[h]}</TD>)}</TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              </details>
              <div className="flex gap-2">
                <Button onClick={onValidate} disabled={busy !== null}>
                  {busy === "validate" && <Loader2 className="animate-spin" />} Testimport durchführen
                </Button>
                <Button variant="ghost" onClick={reset}>Abbrechen</Button>
              </div>
            </CardContent>
          </Card>

          {validation && (
            <Card>
              <CardHeader>
                <CardTitle>3. Prüfergebnis</CardTitle>
                <CardDescription>Testimport ohne Produktivbuchung. Erst „Übernehmen“ schreibt in den Artikelstamm.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2 text-sm">
                  <Badge variant="success">{validation.toCreate} neu</Badge>
                  <Badge variant="accent">{validation.toUpdate} Änderungen</Badge>
                  <Badge variant="neutral">{validation.batch.skippedCount} übersprungen</Badge>
                  <Badge variant={validation.batch.errorRows ? "danger" : "neutral"}>{validation.batch.errorRows} fehlerhaft</Badge>
                </div>
                {validation.rows.length > 0 && (
                  <div className="max-h-[420px] overflow-auto rounded border">
                    <Table>
                      <THead>
                        <tr><TH>Zeile</TH><TH>Artikelnr.</TH><TH>Ergebnis</TH><TH>Hinweise</TH></tr>
                      </THead>
                      <TBody>
                        {validation.rows.map((r) => (
                          <TR key={r.rowNumber} className="align-top">
                            <TD className="tabular-nums">{r.rowNumber}</TD>
                            <TD className="font-mono text-xs">{r.articleNumber ?? "–"}</TD>
                            <TD>
                              {r.status === "ERROR" ? <Badge variant="danger">Fehler</Badge> : r.action === "CREATE" ? <Badge variant="success">Neu</Badge> : r.action === "UPDATE" ? <Badge variant="accent">Änderung</Badge> : <Badge>Übersprungen</Badge>}
                            </TD>
                            <TD className="text-xs">
                              {r.errors.map((m, i) => <div key={`e${i}`} className="text-danger">{m}</div>)}
                              {r.warnings.map((m, i) => <div key={`w${i}`} className="text-muted-foreground">{m}</div>)}
                            </TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="accent" onClick={onCommit} disabled={busy !== null || validation.toCreate + validation.toUpdate === 0}>
                    {busy === "commit" && <Loader2 className="animate-spin" />} {validation.toCreate + validation.toUpdate} Datensätze übernehmen
                  </Button>
                  {validation.batch.errorRows > 0 && <span className="text-sm text-muted-foreground">Fehlerhafte Zeilen werden nicht übernommen.</span>}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      <Card>
        <CardHeader><CardTitle>Importhistorie</CardTitle></CardHeader>
        <CardContent className="p-0">
          {history.length === 0 ? (
            <EmptyState title="Noch keine Importe" />
          ) : (
            <Table>
              <THead>
                <tr><TH>Datum</TH><TH>Datei</TH><TH>Status</TH><TH className="text-right">Zeilen</TH><TH className="text-right">Neu</TH><TH className="text-right">Geändert</TH><TH className="text-right">Fehler</TH></tr>
              </THead>
              <TBody>
                {history.map((b) => (
                  <TR key={b.id}>
                    <TD className="whitespace-nowrap">{formatDateTime(b.createdAt)}</TD>
                    <TD className="max-w-xs truncate">{b.fileName}</TD>
                    <TD><Badge variant={b.status === "COMMITTED" ? "success" : "neutral"}>{STATUS_TEXT[b.status] ?? b.status}</Badge></TD>
                    <TD className="text-right tabular-nums">{b.totalRows}</TD>
                    <TD className="text-right tabular-nums">{b.createdCount}</TD>
                    <TD className="text-right tabular-nums">{b.updatedCount}</TD>
                    <TD className="text-right tabular-nums">{b.errorRows}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
