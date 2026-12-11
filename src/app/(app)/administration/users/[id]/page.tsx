import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { UserActions, UserEditForm } from "@/components/admin/users";
import { Forbidden } from "@/components/forbidden";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";
import { formatDateTime } from "@/lib/utils";
import { getUser, listRoles } from "@/modules/users/service";

export const metadata: Metadata = { title: "Benutzer" };

const ACTIONS: Record<string, string> = {
  CREATE: "Angelegt",
  UPDATE: "Geändert",
  LOCK: "Gesperrt",
  UNLOCK: "Entsperrt",
  PASSWORD_RESET: "Passwort zurückgesetzt",
  PASSWORD_CHANGE: "Passwort selbst geändert",
  MFA_RESET: "Zwei-Faktor zurückgesetzt",
};

function describe(changes: unknown): string {
  if (!changes || typeof changes !== "object") return "";
  const c = changes as Record<string, unknown>;
  const parts: string[] = [];
  const val = (v: unknown) => (Array.isArray(v) ? v.join(", ") || "–" : typeof v === "boolean" ? (v ? "ja" : "nein") : String(v ?? "–"));
  for (const [k, v] of Object.entries(c)) {
    const label = k === "roles" ? "Rollen" : k === "name" ? "Name" : k === "isActive" ? "Aktiv" : k === "email" ? "E-Mail" : k === "twoFactorEnabled" ? "Zwei-Faktor" : k;
    if (v && typeof v === "object" && !Array.isArray(v) && "new" in v) {
      const d = v as { old?: unknown; new: unknown };
      parts.push(`${label}: ${val(d.old)} → ${val(d.new)}`);
    }
    else parts.push(`${label}: ${val(v)}`);
  }
  return parts.join(" · ");
}

export default async function UserPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "admin.users")) return <Forbidden />;
  const { id } = await params;
  const { created } = await searchParams;
  const user = await getUser(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const roles = await listRoles(ctx);
  const canManage = hasPermission(ctx, "admin.manage");
  const isSelf = user.id === ctx.userId;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/administration" className="hover:underline">Administration · Benutzer</Link>}
        title={user.name}
        description={user.email}
      />
      {created && <Alert variant="success">Benutzer angelegt. Bitte das Startpasswort persönlich übergeben; bei der ersten Anmeldung wird ein eigenes Passwort verlangt.</Alert>}
      <div className="flex flex-wrap gap-2">
        {user.isActive ? <Badge variant="success">Aktiv</Badge> : <Badge variant="danger">Gesperrt</Badge>}
        {user.twoFactorEnabled ? <Badge variant="success">Zwei-Faktor aktiv</Badge> : user.mfaRequired ? <Badge variant="warning">Zwei-Faktor Pflicht, noch nicht eingerichtet</Badge> : <Badge variant="outline">Ohne Zwei-Faktor</Badge>}
        {user.mustChangePassword && <Badge variant="outline">Startpasswort noch nicht geändert</Badge>}
        <Badge variant="outline">Letzte Anmeldung: {user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "noch nie"}</Badge>
      </div>
      {canManage && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Name und Rollen</CardTitle></CardHeader>
            <CardContent>
              <UserEditForm key={user.roles.map((r) => r.id).join()} user={{ id: user.id, name: user.name, roleIds: user.roles.map((r) => r.id) }} roles={roles} isSelf={isSelf} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Zugang</CardTitle>
              <CardDescription>Sperren, Passwort- und Zwei-Faktor-Reset beenden alle Sitzungen des Benutzers sofort.</CardDescription>
            </CardHeader>
            <CardContent>
              <UserActions user={user} isSelf={isSelf} />
            </CardContent>
          </Card>
        </div>
      )}
      <Card>
        <CardHeader><CardTitle>Änderungsverlauf</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><tr><TH>Zeitpunkt</TH><TH>Aktion</TH><TH>Details</TH><TH>Durch</TH></tr></THead>
            <TBody>
              {user.history.map((h) => (
                <TR key={h.id}>
                  <TD className="whitespace-nowrap">{formatDateTime(h.createdAt)}</TD>
                  <TD>{ACTIONS[h.action] ?? h.action}</TD>
                  <TD className="text-muted-foreground">{describe(h.changes)}</TD>
                  <TD>{h.userName ?? "System"}</TD>
                </TR>
              ))}
              {!user.history.length && <TR><TD colSpan={4} className="text-center text-muted-foreground">Keine Einträge (z. B. per Seed angelegt).</TD></TR>}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
