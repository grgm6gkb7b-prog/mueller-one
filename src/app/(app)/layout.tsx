import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { getCurrentContext } from "@/server/authz/context";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCurrentContext();
  if (!ctx) redirect("/login");
  return (
    <AppShell
      user={{ name: ctx.userName, email: ctx.email, roles: ctx.roles.map((r) => r.name), permissions: [...ctx.permissions] }}
      org={{ name: ctx.organizationName, isDemo: ctx.isDemoOrganization }}
    >
      {children}
    </AppShell>
  );
}
