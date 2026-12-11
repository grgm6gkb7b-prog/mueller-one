import type { Metadata } from "next";
import { ChangePasswordForm, MfaPanel } from "@/components/account/account";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { pageContext } from "@/server/page-context";
import { getAccount } from "@/modules/users/service";

export const metadata: Metadata = { title: "Mein Konto" };

export default async function AccountPage() {
  // Auch mit offenem Pflichtschritt erreichbar (Startpasswort ändern, Zwei-Faktor einrichten)
  const ctx = await pageContext({ allowSetup: true });
  const account = await getAccount(ctx);
  const step = ctx.setupStep ?? null;

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Mein Konto" title={account.name} description={`${account.email} · ${account.roles.join(", ") || "Keine Rolle"}`} />
      {step === "PASSWORD" || step === null ? (
        <Card>
          <CardHeader>
            <CardTitle>Passwort</CardTitle>
            <CardDescription>Nach der Änderung werden Ihre übrigen Sitzungen abgemeldet.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChangePasswordForm required={step === "PASSWORD"} />
          </CardContent>
        </Card>
      ) : null}
      {step !== "PASSWORD" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Zwei-Faktor-Anmeldung
              {account.mfaRequired && <Badge variant="accent">Pflicht für Ihre Rolle</Badge>}
            </CardTitle>
            <CardDescription>Bei der Anmeldung wird zusätzlich ein Code aus einer Authenticator-App abgefragt.</CardDescription>
          </CardHeader>
          <CardContent>
            <MfaPanel enabled={account.twoFactorEnabled} required={account.mfaRequired} setupRequired={step === "MFA"} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
