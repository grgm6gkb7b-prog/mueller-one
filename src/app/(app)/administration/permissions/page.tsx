import { Check, Minus } from "lucide-react";
import type { Metadata } from "next";
import { AdminTabs } from "@/components/admin/users";
import { Forbidden } from "@/components/forbidden";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Rechtematrix" };

export default async function PermissionsPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "admin.users")) return <Forbidden />;
  const [roles, permissions] = await Promise.all([
    db.role.findMany({ where: { organizationId: ctx.organizationId }, include: { permissions: true }, orderBy: { name: "asc" } }),
    db.permission.findMany({ orderBy: [{ module: "asc" }, { key: "asc" }] }),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Administration" title="Rechtematrix" description="Die Rechte der Systemrollen sind im Code festgelegt (src/server/authz/permissions.ts) und werden bei jeder Anfrage serverseitig geprüft." />
      <AdminTabs current="/administration/permissions" />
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
