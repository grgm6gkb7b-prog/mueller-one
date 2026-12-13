import type { Metadata } from "next";
import { AdminTabs, RoleMfaToggle } from "@/components/admin/users";
import { Forbidden } from "@/components/forbidden";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";
import { listRoles } from "@/modules/users/service";

export const metadata: Metadata = { title: "Rollen und MFA" };

export default async function RolesPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "admin.users")) return <Forbidden />;
  const roles = await listRoles(ctx);
  const canManage = hasPermission(ctx, "admin.manage");
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administration"
        title="Rollen und Zwei-Faktor-Pflicht"
        description="Für Rollen mit Pflicht müssen Benutzer bei der nächsten Anmeldung eine Authenticator-App einrichten und danach bei jeder Anmeldung einen Code eingeben."
      />
      <AdminTabs current="/administration/roles" />
      <Card>
        <CardHeader>
          <CardTitle>Rollen</CardTitle>
          <CardDescription>Für die Administration ist die Zwei-Faktor-Anmeldung immer Pflicht.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><tr><TH>Rolle</TH><TH>Beschreibung</TH><TH className="text-right">Aktive Benutzer</TH><TH>Zwei-Faktor</TH></tr></THead>
            <TBody>
              {roles.map((r) => (
                <TR key={r.id}>
                  <TD className="font-medium">{r.name} <code className="ml-1 text-xs text-muted-foreground">{r.key}</code></TD>
                  <TD className="text-muted-foreground">{r.description}</TD>
                  <TD className="text-right tabular-nums">{r.userCount}</TD>
                  <TD>
                    {canManage ? <RoleMfaToggle role={r} locked={r.mfaLocked} /> : r.requiresMfa ? <Badge variant="accent">Pflicht</Badge> : "freiwillig"}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
