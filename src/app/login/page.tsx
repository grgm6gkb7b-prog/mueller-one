import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentContext } from "@/server/authz/context";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Anmeldung" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/control-center";
  if (await getCurrentContext()) redirect(safeNext);
  return (
    <div className="grid min-h-dvh place-items-center bg-sidebar px-4">
      <div className="w-full max-w-sm rounded-xl border border-white/10 bg-card p-6 shadow-2xl sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-[var(--ring)] text-sm font-bold text-white" aria-hidden>
            M1
          </span>
          <div>
            <h1 className="text-lg font-semibold">MÜLLER ONE</h1>
            <p className="text-xs text-muted-foreground">Retail Management &amp; Intelligence System</p>
          </div>
        </div>
        <LoginForm next={safeNext} />
      </div>
    </div>
  );
}
