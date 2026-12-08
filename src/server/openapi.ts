import { z } from "zod";
import { productFieldsSchema, productListQuerySchema, productUpdateSchema } from "@/modules/products/schema";
import { validateRequestSchema } from "@/modules/products/import/service";

/**
 * OpenAPI-3.1-Beschreibung der REST-API. Die Schemas werden direkt aus den Zod-Validierungen
 * erzeugt, damit Dokumentation und tatsächliche Prüfung nicht auseinanderlaufen.
 */
const schema = (s: z.ZodType) => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(s, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return rest;
};

const error = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: { code: { type: "string" }, message: { type: "string" }, details: {} },
      required: ["code", "message"],
    },
  },
};

const errResponses = {
  "401": { description: "Nicht angemeldet", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
  "403": { description: "Berechtigung fehlt", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
};

const idParam = { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } };

export function buildOpenApiDocument() {
  const listQuery = schema(productListQuerySchema) as { properties: Record<string, object> };
  return {
    openapi: "3.1.0",
    info: {
      title: "MÜLLER ONE REST-API",
      version: "0.1.0",
      description:
        "REST-API des MÜLLER ONE Retail Management Systems. Authentifizierung über Sitzungs-Cookie (Better Auth, /api/auth/sign-in/email). Alle Endpunkte sind mandantengetrennt; Berechtigungen werden serverseitig geprüft.",
    },
    servers: [{ url: "/" }],
    components: {
      securitySchemes: { session: { type: "apiKey", in: "cookie", name: "better-auth.session_token" } },
      schemas: {
        Error: error,
        ProductInput: schema(productFieldsSchema),
        ProductUpdate: schema(productUpdateSchema),
        ImportValidateRequest: schema(validateRequestSchema),
      },
    },
    security: [{ session: [] }],
    paths: {
      "/api/v1/products": {
        get: {
          summary: "Artikel suchen (paginiert)",
          description: "Benötigt product.read. Volltextsuche über Artikelnummer, Bezeichnung, Marke, Hersteller-Nr.; exakte Suche über Barcode und Lieferantenartikelnummer.",
          parameters: Object.entries(listQuery.properties).map(([name, s]) => ({ name, in: "query", required: false, schema: s })),
          responses: { "200": { description: "Trefferliste" }, "422": { description: "Ungültige Parameter" }, ...errResponses },
        },
        post: {
          summary: "Artikel anlegen",
          description: "Benötigt product.create.",
          requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ProductInput" } } } },
          responses: { "201": { description: "Angelegt" }, "409": { description: "Konflikt (Eindeutigkeit)" }, "422": { description: "Validierungsfehler" }, ...errResponses },
        },
      },
      "/api/v1/products/{id}": {
        get: { summary: "Artikel lesen", parameters: [idParam], responses: { "200": { description: "Artikel" }, "404": { description: "Nicht gefunden" }, ...errResponses } },
        put: {
          summary: "Artikel aktualisieren",
          description: "Benötigt product.update, bei Statuswechsel zusätzlich product.status. Optimistische Sperre über das Feld version (409 bei zwischenzeitlicher Änderung).",
          parameters: [idParam],
          requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ProductUpdate" } } } },
          responses: { "200": { description: "Aktualisiert" }, "409": { description: "Version veraltet" }, "422": { description: "Validierungsfehler" }, ...errResponses },
        },
      },
      "/api/v1/products/{id}/history": {
        get: { summary: "Änderungshistorie", description: "Benötigt product.history.", parameters: [idParam], responses: { "200": { description: "Einträge" }, ...errResponses } },
      },
      "/api/v1/products/lookups": {
        get: { summary: "Auswahllisten (Warengruppen, Steuerschlüssel, Einheiten, Lieferanten)", responses: { "200": { description: "Listen" }, ...errResponses } },
      },
      "/api/v1/products/export": {
        get: {
          summary: "Artikelliste exportieren",
          description: "Benötigt product.export. Gleiche Filter wie die Suche, zusätzlich format=csv|xlsx. Maximal 50.000 Zeilen.",
          parameters: [{ name: "format", in: "query", schema: { type: "string", enum: ["csv", "xlsx"] } }],
          responses: { "200": { description: "Datei" }, ...errResponses },
        },
      },
      "/api/v1/imports": {
        get: { summary: "Importhistorie", responses: { "200": { description: "Liste" }, ...errResponses } },
        post: {
          summary: "Importdatei hochladen (CSV/XLSX, max. 10 MB, 10.000 Zeilen)",
          description: "Benötigt product.import. Legt einen Importvorgang an und liefert Spalten, Vorschau und Zuordnungsvorschlag.",
          requestBody: { content: { "multipart/form-data": { schema: { type: "object", properties: { file: { type: "string", format: "binary" } } } } } },
          responses: { "201": { description: "Hochgeladen" }, "422": { description: "Datei ungültig" }, ...errResponses },
        },
      },
      "/api/v1/imports/{id}": { get: { summary: "Importvorgang lesen", parameters: [idParam], responses: { "200": { description: "Import" }, ...errResponses } } },
      "/api/v1/imports/{id}/validate": {
        post: {
          summary: "Import prüfen (Testimport ohne Produktivbuchung)",
          parameters: [idParam],
          requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/ImportValidateRequest" } } } },
          responses: { "200": { description: "Prüfergebnis je Zeile" }, ...errResponses },
        },
      },
      "/api/v1/imports/{id}/commit": {
        post: {
          summary: "Geprüften Import übernehmen",
          description: "Idempotent: ein zweiter Aufruf liefert 409 und bucht nichts doppelt.",
          parameters: [idParam],
          responses: { "200": { description: "Übernommen" }, "409": { description: "Bereits übernommen oder nicht geprüft" }, ...errResponses },
        },
      },
      "/api/health": { get: { summary: "Health-Check", security: [], responses: { "200": { description: "OK" }, "503": { description: "Datenbank nicht erreichbar" } } } },
    },
  };
}
