"use client";
import { Ban, CheckCheck, Loader2, Plus, Printer, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { apiCall, downloadFile } from "@/lib/api-client";
import { ProductPicker, type PickedProduct } from "./job-dialog";

/** Drucken (PDF), Auszeichnung bestätigen, stornieren */
export function JobActions({ jobId, status, printCount }: { jobId: string; status: string; printCount: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [confirmCancel, setConfirmCancel] = React.useState(false);

  async function print() {
    setBusy("PRINT");
    setMsg(null);
    const r = await downloadFile(`/api/v1/labels/jobs/${jobId}/pdf`, { method: "POST", fallbackName: "etiketten.pdf" });
    setBusy(null);
    if (r.ok) {
      setMsg({ ok: true, text: `PDF „${r.data.fileName}“ wurde heruntergeladen. Nach dem Anbringen der Schilder bitte „Auszeichnung bestätigen“.` });
      router.refresh();
    } else setMsg({ ok: false, text: r.message });
  }

  async function act(action: "CONFIRM" | "CANCEL") {
    setBusy(action);
    setMsg(null);
    const r = await apiCall(`/api/v1/labels/jobs/${jobId}`, { body: { action } });
    setBusy(null);
    setConfirmCancel(false);
    if (r.ok) router.refresh();
    else setMsg({ ok: false, text: r.message });
  }

  const active = status === "OPEN" || status === "PRINTED";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {active && (
          <Button variant="accent" onClick={print} disabled={busy !== null}>
            {busy === "PRINT" ? <Loader2 className="animate-spin" /> : <Printer />} {printCount > 0 ? "Erneut drucken (PDF)" : "Drucken (PDF)"}
          </Button>
        )}
        {status === "PRINTED" && (
          <Button variant="outline" onClick={() => act("CONFIRM")} disabled={busy !== null}>
            {busy === "CONFIRM" ? <Loader2 className="animate-spin" /> : <CheckCheck />} Auszeichnung bestätigen
          </Button>
        )}
        {active && !confirmCancel && (
          <Button variant="ghost" onClick={() => setConfirmCancel(true)} disabled={busy !== null}>
            <Ban /> Stornieren
          </Button>
        )}
        {active && confirmCancel && (
          <>
            <Button variant="danger" onClick={() => act("CANCEL")} disabled={busy !== null}>
              {busy === "CANCEL" ? <Loader2 className="animate-spin" /> : <Ban />} Wirklich stornieren
            </Button>
            <Button variant="ghost" onClick={() => setConfirmCancel(false)}>Nicht stornieren</Button>
          </>
        )}
      </div>
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
    </div>
  );
}

/** Artikel zu einem offenen Auftrag hinzufügen */
export function AddItemsForm({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<PickedProduct[]>([]);
  const [quantity, setQuantity] = React.useState("1");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function submit() {
    setBusy(true);
    setMsg(null);
    const r = await apiCall<{ added: number; skipped: string[] }>(`/api/v1/labels/jobs/${jobId}/items`, { body: { productIds: picked.map((p) => p.id), quantity } });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: Object.values(r.fieldErrors).flat().join(" ") || r.message });
    setPicked([]);
    const skipped = r.data.skipped.length ? ` Ohne gültigen Preis übersprungen: ${r.data.skipped.join(", ")}.` : "";
    setMsg({ ok: r.data.added > 0, text: `${r.data.added} Artikel hinzugefügt.${skipped}` });
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <ProductPicker picked={picked} onChange={setPicked} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="add-qty">Etiketten je Artikel</Label>
          <Input id="add-qty" type="number" min={1} max={500} className="w-28" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </div>
        <Button variant="outline" onClick={submit} disabled={busy || !picked.length}>
          {busy ? <Loader2 className="animate-spin" /> : <Plus />} Hinzufügen
        </Button>
      </div>
      {msg && <Alert variant={msg.ok ? "success" : "warning"}>{msg.text}</Alert>}
    </div>
  );
}

export function RemoveItemButton({ jobId, itemId, label }: { jobId: string; itemId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function remove() {
    setBusy(true);
    const r = await apiCall(`/api/v1/labels/jobs/${jobId}/items/${itemId}`, { method: "DELETE" });
    setBusy(false);
    if (r.ok) router.refresh();
    else setError(r.message);
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="icon" variant="ghost" aria-label={`${label} entfernen`} onClick={remove} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Trash2 />}
      </Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}
