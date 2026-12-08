"use client";
import { Check, Loader2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

/** Freigeben / Ablehnen eines Antrags (Ablehnung nur mit Begründung) */
export function ApprovalActions({ approvalId }: { approvalId: string }) {
  const router = useRouter();
  const [comment, setComment] = React.useState("");
  const [busy, setBusy] = React.useState<"APPROVE" | "REJECT" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function decide(decision: "APPROVE" | "REJECT") {
    setBusy(decision);
    setError(null);
    const r = await apiCall(`/api/v1/pricing/approvals/${approvalId}`, { body: { decision, comment } });
    setBusy(null);
    if (r.ok) router.refresh();
    else setError(r.fieldErrors.comment?.join(" ") ?? r.message);
  }

  return (
    <div className="space-y-2">
      <Textarea rows={2} maxLength={500} aria-label="Kommentar zur Entscheidung" placeholder="Kommentar (bei Ablehnung Pflicht)" value={comment} onChange={(e) => setComment(e.target.value)} />
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex gap-2">
        <Button size="sm" variant="accent" onClick={() => decide("APPROVE")} disabled={busy !== null}>
          {busy === "APPROVE" ? <Loader2 className="animate-spin" /> : <Check />} Freigeben
        </Button>
        <Button size="sm" variant="outline" onClick={() => decide("REJECT")} disabled={busy !== null}>
          {busy === "REJECT" ? <Loader2 className="animate-spin" /> : <X />} Ablehnen
        </Button>
      </div>
    </div>
  );
}
