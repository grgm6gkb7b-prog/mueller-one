import { Check, Minus } from "lucide-react";
import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "Administration" };

export default async function AdministrationPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "admin.users")) return <Forbidden />;
  const [roles, permissions, users] = await Promise.all([
    db.role.findMany({ where: { organizationId: ctx.organizationId }, include: { permissions: { include: { permission: true } } }, orderBy: { name: "asc" } }),
    db.permission.findMany({ orderBy: [{ module: "asc" }, { key: "asc" }] }),
    db.user.findMany({ where: { organizationId: ctx.organizationId }, include: { roles: { include: { role: true } } }, orderBy: { name: "asc" } }),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administration"
        title="Benutzer, Rollen und Berechtigungen"
        description="Lesende Übersicht. Benutzerverwaltung im UI, Rollenpflege und MFA folgen im nächsten Entwicklungsschritt (siehe Backlog)."
      />
      <Card>
        <CardHeader>
          <CardTitle>Benutzer</CardTitle>
          <CardDescription>{users.length} Benutzer in „{ctx.organizationName}“</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><tr><TH>Name</TH><TH>E-Mail</TH><TH>Rollen</TH><TH>Status</TH><TH>Angelegt</TH></tr></THead>
            <TBody>
              {users.map((u) => (
                <TR key={u.id}>
                  <TD className="font-medium">{u.name}</TD>
                  <TD>{u.email}</TD>
                  <TD className="space-x-1">{u.roles.map((r) => <Badge key={r.roleId} variant="accent">{r.role.name}</Badge>)}</TD>
                  <TD>{u.isActive ? <Badge variant="success">Aktiv</Badge> : <Badge variant="danger">Gesperrt</Badge>}</TD>
                  <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(u.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Rechtematrix</CardTitle>
          <CardDescription>Berechtigungen je Rolle – serverseitig bei jeder Anfrage geprüft</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead>
              <tr>
                <TH>Berechtigung</TH>
                {roles.map((r) => <TH key={r.id} className="text-center">{r.name}</TH>)}
              </tr>
            </THead>
            <TBody>
              {permissions.map((p) => (
                <TR key={p.id}>
                  <TD>
                    <div>{p.description}</div>
                    <code className="text-xs text-muted-foreground">{p.key}</code>
                  </TD>
                  {roles.map((r) => {
                    const has = r.permissions.some((rp) => rp.permissionId === p.id);
                    return (
                      <TD key={r.id} className="text-center">
                        {has ? <Check className="mx-auto size-4 text-success" aria-label="erlaubt" /> : <Minus className="mx-auto size-4 text-muted-foreground/50" aria-label="nicht erlaubt" />}
                      </TD>
                    );
                  })}
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
