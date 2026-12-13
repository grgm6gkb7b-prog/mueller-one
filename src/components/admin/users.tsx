"use client";
import { Dices, KeyRound, Loader2, Lock, LockOpen, Save, ShieldOff, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { cn } from "@/lib/utils";

type Errors = Record<string, string[]>;
export type RoleOption = { id: string; key: string; name: string; description: string | null; requiresMfa: boolean };

const TABS = [
  { href: "/administration", label: "Benutzer" },
  { href: "/administration/roles", label: "Rollen und MFA" },
  { href: "/administration/permissions", label: "Rechtematrix" },
];

export function AdminTabs({ current }: { current: string }) {
  return (
    <nav aria-label="Bereiche der Administration" className="flex flex-wrap gap-1 border-b">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={current === t.href ? "page" : undefined}
          className={cn("-mb-px border-b-2 px-3 py-2 text-sm", current === t.href ? "border-accent font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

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
    router.refresh();
    return true;
  }
  return { busy, errors, error, run, router };
}

/** Zufälliges Startpasswort (16 Zeichen, ohne verwechselbare Zeichen) */
function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}-${chars.slice(12).join("")}`;
}

function PasswordField({ id, value, onChange, errors }: { id: string; value: string; onChange: (v: string) => void; errors: Errors }) {
  return (
    <Field label="Startpasswort" htmlFor={id} hint="Mindestens 12 Zeichen. Der Benutzer muss es bei der ersten Anmeldung ändern. Bitte persönlich übergeben, nicht per E-Mail.">
      <div className="flex gap-2">
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" spellCheck={false} className="font-mono" />
        <Button type="button" variant="outline" onClick={() => onChange(generatePassword())} title="Passwort erzeugen"><Dices /> Erzeugen</Button>
      </div>
      <FieldError errors={errors} name="password" />
    </Field>
  );
}

function RoleChecks({ roles, value, onChange, errors }: { roles: RoleOption[]; value: string[]; onChange: (v: string[]) => void; errors: Errors }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">Rollen</legend>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {roles.map((r) => (
          <label key={r.id} className="flex items-start gap-2 rounded-md border p-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={value.includes(r.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((id) => id !== r.id))}
            />
            <span>
              <span className="font-medium">{r.name}</span>
              {r.requiresMfa && <span className="ml-1 text-xs text-muted-foreground">(MFA-Pflicht)</span>}
              {r.description && <span className="block text-xs text-muted-foreground">{r.description}</span>}
            </span>
          </label>
        ))}
      </div>
      <FieldError errors={errors} name="roleIds" />
    </fieldset>
  );
}

// ─── Benutzer anlegen ────────────────────────────────────────

export function UserCreateDialog({ roles }: { roles: RoleOption[] }) {
  const [open, setOpen] = React.useState(false);
  const { busy, errors, error, run, router } = useSubmit();
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [roleIds, setRoleIds] = React.useState<string[]>([]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="accent"><UserPlus /> Benutzer anlegen</Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl" title="Benutzer anlegen" description="Der Benutzer meldet sich mit E-Mail-Adresse und Startpasswort an und vergibt dann ein eigenes Passwort.">
        <form
          aria-label="Benutzer anlegen"
          className="space-y-3 px-5 pb-5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            run<{ id: string }>("/api/v1/users", { body: { name, email, password, roleIds } }, (u) => {
              setOpen(false);
              router.push(`/administration/users/${u.id}?created=1`);
            });
          }}
        >
          <Field label="Name" htmlFor="user-name">
            <Input id="user-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            <FieldError errors={errors} name="name" />
          </Field>
          <Field label="E-Mail-Adresse (Anmeldename)" htmlFor="user-email">
            <Input id="user-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
            <FieldError errors={errors} name="email" />
          </Field>
          <PasswordField id="user-password" value={password} onChange={setPassword} errors={errors} />
          <RoleChecks roles={roles} value={roleIds} onChange={setRoleIds} errors={errors} />
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <UserPlus />} Anlegen</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Benutzer bearbeiten ─────────────────────────────────────

export function UserEditForm({ user, roles, isSelf }: { user: { id: string; name: string; roleIds: string[] }; roles: RoleOption[]; isSelf: boolean }) {
  const { busy, errors, error, run } = useSubmit();
  const [name, setName] = React.useState(user.name);
  const [roleIds, setRoleIds] = React.useState(user.roleIds);
  const [saved, setSaved] = React.useState(false);
  return (
    <form
      aria-label="Benutzer bearbeiten"
      className="space-y-3"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setSaved(false);
        if (await run(`/api/v1/users/${user.id}`, { method: "PATCH", body: { name, roleIds } })) setSaved(true);
      }}
    >
      <Field label="Name" htmlFor="edit-name">
        <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} className="max-w-sm" />
        <FieldError errors={errors} name="name" />
      </Field>
      <RoleChecks roles={roles} value={roleIds} onChange={setRoleIds} errors={errors} />
      {isSelf && <p className="text-xs text-muted-foreground">Ihre eigene Benutzerverwaltung können Sie sich nicht entziehen.</p>}
      {error && <Alert variant="danger">{error}</Alert>}
      {saved && <Alert variant="success">Gespeichert. Die Rechte gelten ab der nächsten Aktion des Benutzers.</Alert>}
      <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Save />} Speichern</Button>
    </form>
  );
}

// ─── Sperren, Passwort, MFA ──────────────────────────────────

export function UserActions({ user, isSelf }: { user: { id: string; name: string; isActive: boolean; twoFactorEnabled: boolean }; isSelf: boolean }) {
  const { busy, error, run } = useSubmit();
  const [pwOpen, setPwOpen] = React.useState(false);
  const pw = useSubmit();
  const [password, setPassword] = React.useState("");
  const [confirmMfa, setConfirmMfa] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {!isSelf && (
          <Button
            variant={user.isActive ? "outline" : "accent"}
            disabled={busy}
            onClick={async () => {
              setNotice(null);
              if (await run(`/api/v1/users/${user.id}`, { method: "PATCH", body: { isActive: !user.isActive } })) setNotice(user.isActive ? "Gesperrt. Alle Sitzungen wurden beendet." : "Entsperrt.");
            }}
          >
            {user.isActive ? <Lock /> : <LockOpen />} {user.isActive ? "Sperren" : "Entsperren"}
          </Button>
        )}
        <Dialog open={pwOpen} onOpenChange={(o) => { setPwOpen(o); if (o) setPassword(""); }}>
          <DialogTrigger asChild>
            <Button variant="outline"><KeyRound /> Passwort zurücksetzen</Button>
          </DialogTrigger>
          <DialogContent title="Passwort zurücksetzen" description={`Neues Startpasswort für ${user.name}. Alle Sitzungen werden beendet; bei der nächsten Anmeldung muss das Passwort geändert werden.`}>
            <form
              aria-label="Passwort zurücksetzen"
              className="space-y-3 px-5 pb-5"
              noValidate
              onSubmit={async (e) => {
                e.preventDefault();
                if (await pw.run(`/api/v1/users/${user.id}/password-reset`, { body: { password } })) {
                  setPwOpen(false);
                  setNotice("Neues Startpasswort gesetzt. Bitte persönlich übergeben.");
                }
              }}
            >
              <PasswordField id="reset-password" value={password} onChange={setPassword} errors={pw.errors} />
              {pw.error && <Alert variant="danger">{pw.error}</Alert>}
              <Button type="submit" disabled={pw.busy}>{pw.busy ? <Loader2 className="animate-spin" /> : <KeyRound />} Zurücksetzen</Button>
            </form>
          </DialogContent>
        </Dialog>
        {user.twoFactorEnabled && !isSelf && (
          confirmMfa ? (
            <span className="flex items-center gap-2">
              <Button
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  setNotice(null);
                  if (await run(`/api/v1/users/${user.id}/mfa-reset`, {})) setNotice("Zwei-Faktor zurückgesetzt. Bei Pflichtrollen wird sie bei der nächsten Anmeldung neu eingerichtet.");
                  setConfirmMfa(false);
                }}
              >
                <ShieldOff /> Wirklich zurücksetzen
              </Button>
              <Button variant="ghost" onClick={() => setConfirmMfa(false)}>Abbrechen</Button>
            </span>
          ) : (
            <Button variant="outline" onClick={() => setConfirmMfa(true)}><ShieldOff /> Zwei-Faktor zurücksetzen</Button>
          )
        )}
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {notice && <Alert variant="success">{notice}</Alert>}
    </div>
  );
}

// ─── MFA-Pflicht je Rolle ────────────────────────────────────

export function RoleMfaToggle({ role, locked }: { role: { id: string; name: string; requiresMfa: boolean }; locked: boolean }) {
  const { busy, error, run } = useSubmit();
  return (
    <div className="flex flex-col items-start gap-1">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={role.requiresMfa}
          disabled={locked || busy}
          onChange={(e) => run(`/api/v1/roles/${role.id}`, { method: "PATCH", body: { requiresMfa: e.target.checked } })}
          aria-label={`Zwei-Faktor-Pflicht für ${role.name}`}
        />
        {role.requiresMfa ? "Pflicht" : "freiwillig"}
        {locked && <span className="text-xs text-muted-foreground">(immer)</span>}
        {busy && <Loader2 className="size-3 animate-spin" />}
      </label>
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
