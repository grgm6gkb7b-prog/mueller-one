"use client";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-xl space-y-4 py-10">
      <Alert variant="danger" title="Etwas ist schiefgelaufen">
        Die Seite konnte nicht geladen werden. Bitte versuchen Sie es erneut. Bleibt der Fehler bestehen, nennen Sie der Administration die Fehlerkennung
        {error.digest ? <code className="mx-1">{error.digest}</code> : " (keine Kennung)"}.
      </Alert>
      <Button onClick={reset}>Erneut versuchen</Button>
    </div>
  );
}
