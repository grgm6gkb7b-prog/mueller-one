import type { Metadata } from "next";
import Link from "next/link";
import { AdminTabs, UserCreateDialog } from "@/components/admin/users";
import { Forbidden } from "@/components/forbidden";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";
import { formatDateTime } from "@/lib/utils";
import { listRoles, listUsers } from "@/modules/users/service";

export const metadata: Metadata = { title: "Administration" };

export default async function AdministrationPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "admin.users")) return <Forbidden />;
  const sp = await searchParams;
  const status = sp.status === "active" || sp.status === "inactive" ? sp.status : undefined;
  const [users, roles] = await Promise.all([listUsers(ctx, { q: sp.q, status }), listRoles(ctx)]);
  const canManage = hasPermission(ctx, "admin.manage");
  const missingMfa = users.filter((u) => u.isActive && u.mfaRequired && !u.twoFactorEnabled).length;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administration"
        title="Benutzer"
        description="Benutzer anlegen, Rollen zuweisen, sperren, Passwort und Zwei-Faktor zurücksetzen. Jede Änderung steht im Änderungsverlauf."
        actions={canManage ? <UserCreateDialog roles={roles} /> : undefined}
      />
      <AdminTabs current="/administration" />
      <Card>
        <CardHeader>
          <CardTitle>Benutzer</CardTitle>
          <CardDescription>
            {users.length} Benutzer in „{ctx.organizationName}“
            {missingMfa > 0 && ` · ${missingMfa} mit MFA-Pflicht noch ohne Einrichtung (werden bei der Anmeldung dazu aufgefordert)`}
          </CardDescription>
          <form className="flex flex-wrap gap-2 pt-2" role="search" aria-label="Benutzer filtern">
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Name oder E-Mail" aria-label="Name oder E-Mail" className="h-9 w-64 rounded-md border border-input bg-card px-3 text-sm" />
            <select name="status" defaultValue={status ?? ""} aria-label="Status" className="h-9 rounded-md border border-input bg-card px-2 text-sm">
              <option value="">Alle</option>
              <option value="active">Aktiv</option>
              <option value="inactive">Gesperrt</option>
            </select>
            <button type="submit" className="h-9 rounded-md border px-3 text-sm hover:bg-muted">Filtern</button>
          </form>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><tr><TH>Name</TH><TH>E-Mail</TH><TH>Rollen</TH><TH>Zwei-Faktor</TH><TH>Status</TH><TH>Letzte Anmeldung</TH></tr></THead>
            <TBody>
              {users.map((u) => (
                <TR key={u.id}>
                  <TD className="font-medium"><Link className="underline-offset-2 hover:underline" href={`/administration/users/${u.id}`}>{u.name}</Link></TD>
                  <TD>{u.email}</TD>
                  <TD className="space-x-1">{u.roles.map((r) => <Badge key={r.id} variant="accent">{r.name}</Badge>)}</TD>
                  <TD>
                    {u.twoFactorEnabled ? <Badge variant="success">Aktiv</Badge> : u.mfaRequired ? <Badge variant="warning">Pflicht, fehlt</Badge> : <span className="text-muted-foreground">–</span>}
                  </TD>
                  <TD className="space-x-1">
                    {u.isActive ? <Badge variant="success">Aktiv</Badge> : <Badge variant="danger">Gesperrt</Badge>}
                    {u.mustChangePassword && <Badge variant="outline">Startpasswort</Badge>}
                  </TD>
                  <TD className="whitespace-nowrap text-muted-foreground">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "noch nie"}</TD>
                </TR>
              ))}
              {!users.length && <TR><TD colSpan={6} className="text-center text-muted-foreground">Keine Benutzer gefunden.</TD></TR>}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
