import { beforeAll, describe, expect, it } from "vitest";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { createUser } from "@/server/setup/organization";
import { GET as listRoute, POST as createRoute } from "@/app/api/v1/products/route";
import { GET as getRoute, PUT as putRoute } from "@/app/api/v1/products/[id]/route";
import { GET as openapiRoute } from "@/app/api/v1/openapi.json/route";
import { createTestOrg, productInput, resetDatabase, type TestOrg } from "../support/fixtures";

const PASSWORD = "Test-Passwort-2026!";
let org: TestOrg;
const cookies: Record<string, string> = {};

async function login(email: string): Promise<string> {
  const res = await auth.api.signInEmail({ body: { email, password: PASSWORD }, asResponse: true });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie") ?? "";
  return setCookie.split(/,(?=\s*[\w.-]+=)/).map((c) => c.split(";")[0].trim()).join("; ");
}

const req = (url: string, init: RequestInit & { cookie?: string } = {}) =>
  new Request(`http://localhost:3000${url}`, { ...init, headers: { "Content-Type": "application/json", ...(init.cookie ? { cookie: init.cookie } : {}) } });
const noParams = { params: Promise.resolve({}) } as never;
const idParams = (id: string) => ({ params: Promise.resolve({ id }) }) as never;

beforeAll(async () => {
  await resetDatabase();
  org = await createTestOrg();
  await createUser(org.id, "admin@test.local", "Admin", PASSWORD, ["ADMIN"]);
  await createUser(org.id, "lager@test.local", "Lager", PASSWORD, ["LAGER"]);
  await createUser(org.id, "gesperrt@test.local", "Gesperrt", PASSWORD, ["ADMIN"]);
  cookies.admin = await login("admin@test.local");
  cookies.lager = await login("lager@test.local");
});

describe("REST-API mit Authentifizierung und Berechtigungen", () => {
  it("antwortet ohne Anmeldung mit 401", async () => {
    const res = await listRoute(req("/api/v1/products"), noParams);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("sperrt die API, bis die verlangte Zwei-Faktor-Anmeldung eingerichtet ist", async () => {
    const blocked = await listRoute(req("/api/v1/products", { cookie: cookies.admin }), noParams);
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ error: { code: "ACCOUNT_SETUP_REQUIRED", details: { step: "MFA" } } });
    // Einrichtung simuliert (der TOTP-Ablauf selbst ist im E2E-Test abgedeckt)
    await db.user.updateMany({ where: { email: "admin@test.local" }, data: { twoFactorEnabled: true } });
    expect((await listRoute(req("/api/v1/products", { cookie: cookies.admin }), noParams)).status).toBe(200);
  });

  it("lehnt falsche Passwörter ab", async () => {
    const res = await auth.api.signInEmail({ body: { email: "admin@test.local", password: "falsch-falsch-falsch" }, asResponse: true });
    expect(res.status).toBe(401);
  });

  it("legt mit Admin-Rechten an (201) und liefert Validierungsfehler als 422 mit Feldern", async () => {
    const ok = await createRoute(req("/api/v1/products", { method: "POST", body: JSON.stringify(productInput(org)), cookie: cookies.admin }), noParams);
    expect(ok.status).toBe(201);
    expect(ok.headers.get("Location")).toMatch(/^\/api\/v1\/products\//);

    const bad = await createRoute(req("/api/v1/products", { method: "POST", body: JSON.stringify({ articleNumber: "mit Leerzeichen", name: "" }), cookie: cookies.admin }), noParams);
    expect(bad.status).toBe(422);
    const body = await bad.json();
    expect(body.error.details.fieldErrors.articleNumber).toBeDefined();
    expect(body.error.details.fieldErrors.name).toBeDefined();

    const broken = await createRoute(req("/api/v1/products", { method: "POST", body: "{kein json", cookie: cookies.admin }), noParams);
    expect(broken.status).toBe(422);
  });

  it("verweigert Lager-Benutzern das Anlegen (403), erlaubt aber das Lesen", async () => {
    const res = await createRoute(req("/api/v1/products", { method: "POST", body: JSON.stringify(productInput(org)), cookie: cookies.lager }), noParams);
    expect(res.status).toBe(403);
    const list = await listRoute(req("/api/v1/products", { cookie: cookies.lager }), noParams);
    expect(list.status).toBe(200);
    expect((await list.json()).total).toBeGreaterThan(0);
  });

  it("meldet veraltete Versionen mit 409 und unbekannte Artikel mit 404", async () => {
    const created = await (await createRoute(req("/api/v1/products", { method: "POST", body: JSON.stringify(productInput(org)), cookie: cookies.admin }), noParams)).json();
    const first = await putRoute(req(`/api/v1/products/${created.id}`, { method: "PUT", body: JSON.stringify({ ...created.fields, brand: "A", version: 1 }), cookie: cookies.admin }), idParams(created.id));
    expect(first.status).toBe(200);
    const stale = await putRoute(req(`/api/v1/products/${created.id}`, { method: "PUT", body: JSON.stringify({ ...created.fields, brand: "B", version: 1 }), cookie: cookies.admin }), idParams(created.id));
    expect(stale.status).toBe(409);
    const missing = await getRoute(req("/api/v1/products/0190f2a0-0000-7000-8000-000000000999", { cookie: cookies.admin }), idParams("0190f2a0-0000-7000-8000-000000000999"));
    expect(missing.status).toBe(404);
  });

  it("sperrt deaktivierte Benutzer trotz gültiger Sitzung aus", async () => {
    const cookie = await login("gesperrt@test.local");
    const { db } = await import("@/server/db");
    await db.user.update({ where: { email: "gesperrt@test.local" }, data: { isActive: false } });
    const res = await listRoute(req("/api/v1/products", { cookie }), noParams);
    expect(res.status).toBe(401);
  });

  it("liefert eine gültige OpenAPI-Beschreibung", async () => {
    const doc = await openapiRoute().json();
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(["/api/v1/products", "/api/v1/products/{id}", "/api/v1/imports/{id}/commit", "/api/v1/pos/receipts/{id}/complete", "/api/v1/users/{id}/mfa-reset"]));
    expect(doc.components.schemas.ProductInput.properties.articleNumber).toBeDefined();
  });
});
