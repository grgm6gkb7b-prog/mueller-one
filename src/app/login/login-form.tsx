"use client";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";

/**
 * Anmeldung in zwei Schritten: E-Mail und Passwort, danach – falls eingerichtet –
 * der Code aus der Authenticator-App oder ein Backup-Code.
 */
export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const [step, setStep] = React.useState<"password" | "totp" | "backup">("password");

  function done() {
    router.replace(next);
    router.refresh();
  }

  async function onPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(e.currentTarget);
    const { data, error } = await authClient.signIn.email({
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    });
    setPending(false);
    if (error) {
      setError(
        error.status === 429
          ? "Zu viele Anmeldeversuche. Bitte warten Sie eine Minute."
          : "Anmeldung fehlgeschlagen. Bitte E-Mail-Adresse und Passwort prüfen.",
      );
      return;
    }
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
      setStep("totp");
      return;
    }
    done();
  }

  async function onCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s/g, "");
    const { error } =
      step === "totp" ? await authClient.twoFactor.verifyTotp({ code }) : await authClient.twoFactor.verifyBackupCode({ code });
    setPending(false);
    if (error) {
      setError(
        error.status === 429
          ? "Zu viele Anmeldeversuche. Bitte warten Sie eine Minute."
          : /locked|too many/i.test(error.message ?? "")
          ? "Zu viele Fehlversuche. Bitte melden Sie sich erneut an."
          : step === "totp"
            ? "Der Code ist nicht korrekt oder abgelaufen. Bitte den aktuellen Code eingeben."
            : "Der Backup-Code ist nicht gültig.",
      );
      return;
    }
    done();
  }

  if (step !== "password") {
    return (
      <form key={step} onSubmit={onCode} className="space-y-4" noValidate aria-label="Zweiter Faktor">
        {error && <Alert variant="danger">{error}</Alert>}
        <div className="space-y-1.5">
          <Label htmlFor="code">{step === "totp" ? "Code aus der Authenticator-App" : "Backup-Code"}</Label>
          <Input
            id="code"
            name="code"
            inputMode={step === "totp" ? "numeric" : "text"}
            autoComplete="one-time-code"
            pattern={step === "totp" ? "[0-9 ]*" : undefined}
            maxLength={step === "totp" ? 7 : 20}
            required
            autoFocus
          />
          <p className="text-xs text-muted-foreground">
            {step === "totp" ? "Sechsstelliger Code, der sich alle 30 Sekunden ändert." : "Jeder Backup-Code gilt genau einmal."}
          </p>
        </div>
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending && <Loader2 className="animate-spin" />} Bestätigen
        </Button>
        <div className="flex justify-between text-xs">
          <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => { setError(null); setStep(step === "totp" ? "backup" : "totp"); }}>
            {step === "totp" ? "Backup-Code verwenden" : "Code aus der App verwenden"}
          </button>
          <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => { setError(null); setStep("password"); }}>
            Zurück
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={onPassword} className="space-y-4" noValidate>
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="space-y-1.5">
        <Label htmlFor="email">E-Mail-Adresse</Label>
        <Input id="email" name="email" type="email" autoComplete="username" required autoFocus />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Passwort</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending && <Loader2 className="animate-spin" />} Anmelden
      </Button>
      <p className="text-center text-xs text-muted-foreground">Konten werden durch die Administration vergeben.</p>
    </form>
  );
}
