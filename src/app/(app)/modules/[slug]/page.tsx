import { CalendarClock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { findModule } from "@/components/layout/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Geplantes Modul" };

/** Infoseite für noch nicht implementierte Module – ohne funktionslose Bedienelemente. */
export default async function PlannedModulePage({ params }: { params: Promise<{ slug: string }> }) {
  await pageContext();
  const { slug } = await params;
  const mod = findModule(slug);
  if (!mod) notFound();
  if (mod.status !== "planned") redirect(mod.href.startsWith("/modules/") ? "/" : mod.href);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={<Badge variant="outline">Geplant · Phase {mod.phase}</Badge>} title={mod.label} description={mod.description} />
      <Card>
        <CardHeader className="flex-row items-center gap-2">
          <CalendarClock className="size-4 text-accent" aria-hidden />
          <CardTitle>Dieses Modul ist noch nicht verfügbar</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            {mod.label} ist für <strong>Phase {mod.phase}</strong> der Roadmap vorgesehen. Es gibt hier bewusst noch keine Bedienelemente, damit keine
            nicht vorhandene Funktionalität vorgetäuscht wird.
          </p>
          {mod.scope && (
            <>
              <p className="font-medium">Geplanter Umfang:</p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                {mod.scope.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </>
          )}
          <p className="text-muted-foreground">
            Details: <code>docs/04-roadmap.md</code> und <code>docs/09-backlog.md</code> im Repository. Verfügbar ist bereits{" "}
            <Link className="text-accent underline" href="/products">Product Intelligence</Link>.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
