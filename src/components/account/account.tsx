"use client";
import { CheckCircle2, KeyRound, Loader2, ShieldCheck, ShieldOff } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { qrModules } from "@/modules/labels/layout";

type Errors = Record<string, string[]>;

/** QR-Code als SVG (für die Einrichtung der Authenticator-App) */
export function QrSvg({ text, size = 192, label }: { text: string; size?: number; label: string }) {
  const rows = React.useMemo(() => qrModules(text), [text]);
  const n = rows.length + 8;
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n} ${n}`} className="rounded-md bg-white" shapeRendering="crispEdges">
      <rect width={n} height={n} fill="#fff" />
      {rows.flatMap((row, r) => row.map((on, c) => (on ? <rect key={`${r}-${c}`} x={c + 4} y={r + 4} width={1} height={1} fill="#000" /> : null)))}
    </svg>
  );
}

// ─── Passwort ändern ─────────────────────────────────────────

export function ChangePasswordForm({ required }: { required: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [ok, setOk] = React.useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const newPassword = String(f.get("newPassword") ?? "");
    setErrors({});
    setError(null);
    setOk(false);
    if (newPassword !== String(f.get("confirmPassword") ?? "")) {
      setErrors({ confirmPassword: ["Die Passwörter stimmen nicht überein."] });
      return;
    }
    setBusy(true);
    const r = await apiCall("/api/v1/account/password", { body: { currentPassword: String(f.get("currentPassword") ?? ""), newPassword } });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return;
    }
    form.reset();
    setOk(true);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} aria-label="Passwort ändern" className="max-w-sm space-y-3" noValidate>
      {required && <Alert variant="warning">Ihr Konto hat ein Startpasswort der Administration. Bitte vergeben Sie jetzt ein eigenes Passwort.</Alert>}
      <Field label={required ? "Startpasswort" : "Bisheriges Passwort"} htmlFor="currentPassword">
        <Input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required />
        <FieldError errors={errors} name="currentPassword" />
      </Field>
      <Field label="Neues Passwort" htmlFor="newPassword" hint="Mindestens 12 Zeichen. Ein Satz aus mehreren Wörtern ist leicht zu merken und sicher.">
        <Input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required minLength={12} />
        <FieldError errors={errors} name="newPassword" />
      </Field>
      <Field label="Neues Passwort wiederholen" htmlFor="confirmPassword">
        <Input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required />
        <FieldError errors={errors} name="confirmPassword" />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      {ok && <Alert variant="success">Das Passwort wurde geändert. Andere Sitzungen wurden abgemeldet.</Alert>}
      <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <KeyRound />} Passwort ändern</Button>
    </form>
  );
}

// ─── Zwei-Faktor einrichten ──────────────────────────────────

function BackupCodes({ codes }: { codes: string[] }) {
  return (
    <div className="space-y-2">
      <p className="text-sm">
        <strong>Backup-Codes</strong> für den Fall, dass das Telefon verloren geht. Jeder Code gilt einmal. Bitte ausdrucken oder sicher
        aufbewahren; sie werden nur jetzt angezeigt.
      </p>
      <ul aria-label="Backup-Codes" className="grid max-w-sm grid-cols-2 gap-1 rounded-md border bg-muted/40 p-3 font-mono text-sm">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
    </div>
  );
}

/** Hält den Zustand über das Neuladen nach der Aktivierung (Backup-Codes bleiben sichtbar). */
export function MfaPanel({ enabled, required, setupRequired }: { enabled: boolean; required: boolean; setupRequired: boolean }) {
  const [justEnabled, setJustEnabled] = React.useState(false);
  return enabled && !justEnabled ? <MfaManage required={required} /> : <MfaSetup required={setupRequired} onEnabled={() => setJustEnabled(true)} />;
}

function MfaSetup({ required, onEnabled }: { required: boolean; onEnabled: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [setup, setSetup] = React.useState<{ uri: string; secret: string; backupCodes: string[] } | null>(null);
  const [done, setDone] = React.useState(false);

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const password = String(new FormData(e.currentTarget).get("mfaPassword") ?? "");
    const { data, error } = await authClient.twoFactor.enable({ password });
    setBusy(false);
    if (error || !data || data.method !== "totp") {
      setError(error?.status === 400 || error?.status === 401 ? "Das Passwort ist nicht korrekt." : "Die Einrichtung konnte nicht gestartet werden. Bitte erneut versuchen.");
      return;
    }
    const secret = new URL(data.totpURI).searchParams.get("secret") ?? "";
    setSetup({ uri: data.totpURI, secret, backupCodes: data.backupCodes });
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const code = String(new FormData(e.currentTarget).get("mfaCode") ?? "").replace(/\s/g, "");
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (error) {
      setError("Der Code ist nicht korrekt. Bitte prüfen Sie die Uhrzeit des Telefons und geben Sie den aktuellen Code ein.");
      return;
    }
    setDone(true);
    onEnabled();
    router.refresh();
  }

  if (done && setup) {
    return (
      <div className="space-y-4">
        <Alert variant="success">Die Zwei-Faktor-Anmeldung ist eingerichtet. Ab jetzt fragt die Anmeldung nach dem Code aus der App.</Alert>
        <BackupCodes codes={setup.backupCodes} />
        <Button onClick={() => router.push("/control-center")}><CheckCircle2 /> Weiter zur Anwendung</Button>
      </div>
    );
  }

  if (setup) {
    return (
      <div className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Authenticator-App öffnen (z. B. Microsoft Authenticator, Google Authenticator, 2FAS).</li>
          <li>QR-Code scannen oder den Schlüssel von Hand eingeben.</li>
          <li>Den angezeigten sechsstelligen Code unten eintragen.</li>
        </ol>
        <div className="flex flex-wrap items-start gap-6">
          <QrSvg text={setup.uri} label="QR-Code für die Authenticator-App" />
          <div className="space-y-1 text-sm">
            <div className="text-muted-foreground">Schlüssel für die Eingabe von Hand</div>
            <code data-testid="totp-secret" className="block break-all rounded bg-muted px-2 py-1 font-mono">{setup.secret}</code>
          </div>
        </div>
        <form onSubmit={confirm} aria-label="Code bestätigen" className="max-w-xs space-y-3" noValidate>
          <Field label="Code aus der App" htmlFor="mfaCode">
            <Input id="mfaCode" name="mfaCode" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Bestätigen und aktivieren</Button>
        </form>
      </div>
    );
  }

  return (
    <form onSubmit={start} aria-label="Zwei-Faktor einrichten" className="max-w-sm space-y-3" noValidate>
      {required && <Alert variant="warning">Ihre Rolle verlangt die Zwei-Faktor-Anmeldung. Bitte richten Sie sie jetzt ein, danach steht Ihnen die Anwendung wieder zur Verfügung.</Alert>}
      <Field label="Passwort zur Bestätigung" htmlFor="mfaPassword">
        <Input id="mfaPassword" name="mfaPassword" type="password" autoComplete="current-password" required />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Einrichtung starten</Button>
    </form>
  );
}

// ─── Zwei-Faktor verwalten ───────────────────────────────────

function MfaManage({ required }: { required: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"codes" | "disable" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [codes, setCodes] = React.useState<string[] | null>(null);
  const passwordRef = React.useRef<HTMLInputElement>(null);

  async function act(kind: "codes" | "disable") {
    setError(null);
    const password = passwordRef.current?.value ?? "";
    if (!password) {
      setError("Bitte zuerst das Passwort eingeben.");
      return;
    }
    setBusy(kind);
    if (kind === "codes") {
      const { data, error } = await authClient.twoFactor.generateBackupCodes({ password });
      setBusy(null);
      if (error || !data) return setError("Das Passwort ist nicht korrekt.");
      setCodes(data.backupCodes);
    } else {
      const { error } = await authClient.twoFactor.disable({ password });
      setBusy(null);
      if (error) return setError("Das Passwort ist nicht korrekt.");
      router.refresh();
    }
    if (passwordRef.current) passwordRef.current.value = "";
  }

  return (
    <div className="space-y-4">
      <Alert variant="success">Die Zwei-Faktor-Anmeldung ist aktiv.</Alert>
      <div className="max-w-sm space-y-3">
        <Field label="Passwort zur Bestätigung" htmlFor="mfaManagePassword">
          <Input id="mfaManagePassword" ref={passwordRef} type="password" autoComplete="current-password" />
        </Field>
        {error && <Alert variant="danger">{error}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => act("codes")} disabled={busy !== null}>{busy === "codes" ? <Loader2 className="animate-spin" /> : <KeyRound />} Neue Backup-Codes</Button>
          {!required && (
            <Button variant="outline" onClick={() => act("disable")} disabled={busy !== null}>{busy === "disable" ? <Loader2 className="animate-spin" /> : <ShieldOff />} Deaktivieren</Button>
          )}
        </div>
        {required && <p className="text-xs text-muted-foreground">Für Ihre Rolle ist die Zwei-Faktor-Anmeldung Pflicht und kann nicht deaktiviert werden. Bei Verlust des Telefons setzt die Administration sie zurück.</p>}
      </div>
      {codes && <BackupCodes codes={codes} />}
    </div>
  );
}
