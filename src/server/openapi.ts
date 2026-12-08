import { z } from "zod";
import { productFieldsSchema, productListQuerySchema, productUpdateSchema } from "@/modules/products/schema";
import { validateRequestSchema } from "@/modules/products/import/service";
import { approvalDecisionSchema, priceProposalSchema, pricingListQuerySchema, pricingParamsSchema, pricingSettingsSchema } from "@/modules/pricing/schema";
import { jobActionSchema, jobCreateSchema, jobItemsSchema, templateCreateSchema, templateUpdateSchema } from "@/modules/labels/schema";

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
  const pricingQuery = schema(pricingListQuerySchema) as { properties: Record<string, object> };
  const body = (ref: string) => ({ required: true, content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } } });
  const ok = (description: string) => ({ "200": { description }, ...errResponses });
  return {
    openapi: "3.1.0",
    info: {
      title: "MÜLLER ONE REST-API",
      version: "0.2.0",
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
        PriceProposal: schema(priceProposalSchema),
        PricingParams: schema(pricingParamsSchema),
        PricingSettings: schema(pricingSettingsSchema),
        ApprovalDecision: schema(approvalDecisionSchema),
        LabelTemplateInput: schema(templateCreateSchema),
        LabelTemplateUpdate: schema(templateUpdateSchema),
        LabelJobInput: schema(jobCreateSchema),
        LabelJobItems: schema(jobItemsSchema),
        LabelJobAction: schema(jobActionSchema),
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
      "/api/v1/pricing/products": {
        get: {
          summary: "Preisübersicht mit Prüfliste (paginiert)",
          description: "Benötigt price.read. Gültiger Zentralpreis, Einstandspreis, Handelsspanne; Filter für fehlenden VK/EK, negative Marge, Zielspanne, offene Freigaben, laufende Aktionen.",
          parameters: Object.entries(pricingQuery.properties).map(([name, s]) => ({ name, in: "query", required: false, schema: s })),
          responses: ok("Trefferliste mit Zählern je Prüffilter"),
        },
      },
      "/api/v1/pricing/products/{id}": {
        get: { summary: "Kalkulation, gültige Preise je Preisliste und Preishistorie eines Artikels", description: "Benötigt price.read.", parameters: [idParam], responses: ok("Preisdetails") },
        put: {
          summary: "Kalkulationsparameter und Einkaufskonditionen speichern",
          description: "Benötigt price.manage. Optionales Feld version (optimistische Sperre, 409 bei zwischenzeitlicher Änderung).",
          parameters: [idParam],
          requestBody: body("PricingParams"),
          responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet" }, "422": { description: "Validierungsfehler" } },
        },
      },
      "/api/v1/pricing/products/{id}/preview": {
        post: { summary: "Preisvorschlag prüfen (ohne Speichern)", description: "Liefert Netto-VK, Spanne, Aufschlag, Warnungen und Freigabepflicht.", parameters: [idParam], requestBody: body("PriceProposal"), responses: ok("Prüfergebnis") },
      },
      "/api/v1/pricing/products/{id}/prices": {
        post: {
          summary: "Preisänderung anlegen",
          description: "Benötigt price.manage. Ohne Auffälligkeiten sofort freigegeben (wirksam ab validFrom); bei negativer Marge, fehlendem EK, Unterschreiten der Preisuntergrenze oder Überschreiten der Änderungsschwelle entsteht ein Freigabeantrag (Vier-Augen-Prinzip). Nie rückwirkend.",
          parameters: [idParam],
          requestBody: body("PriceProposal"),
          responses: { "201": { description: "Angelegt (status APPROVED oder PENDING_APPROVAL)" }, "422": { description: "Validierungsfehler" }, ...errResponses },
        },
      },
      "/api/v1/pricing/prices/{id}/cancel": {
        post: { summary: "Beantragten oder noch nicht wirksamen Preis zurückziehen", parameters: [idParam], responses: { ...ok("Zurückgezogen"), "409": { description: "Bereits wirksam" } } },
      },
      "/api/v1/pricing/approvals": {
        get: { summary: "Freigabeanträge", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["PENDING", "APPROVED", "REJECTED", "CANCELLED", "ALL"] } }], responses: ok("Liste") },
      },
      "/api/v1/pricing/approvals/{id}": {
        post: {
          summary: "Freigeben oder ablehnen",
          description: "Benötigt price.approve. Antragsteller dürfen nicht selbst entscheiden (403). Ablehnung erfordert eine Begründung.",
          parameters: [idParam],
          requestBody: body("ApprovalDecision"),
          responses: { ...ok("Entschieden"), "409": { description: "Bereits entschieden" } },
        },
      },
      "/api/v1/pricing/settings": {
        get: { summary: "Preisregeln lesen", responses: ok("Einstellungen") },
        put: { summary: "Preisregeln ändern", description: "Benötigt price.settings.", requestBody: body("PricingSettings"), responses: ok("Gespeichert") },
      },
      "/api/v1/pricing/scheduler": {
        post: { summary: "Fällige Preiswechsel sofort verarbeiten", description: "Benötigt price.settings. Läuft sonst automatisch im Hintergrund (PRICE_SCHEDULER_INTERVAL_SECONDS).", responses: ok("Anzahl aktivierter und beendeter Preise") },
      },
      "/api/v1/pricing/pos-export": {
        get: { summary: "Offene Preisänderungen für die Kasse", responses: ok("Warteschlange und letzte Exporte") },
        post: { summary: "Kassenpreisdatei (CSV) erzeugen", description: "Benötigt price.settings. Jede Änderung wird genau einmal exportiert (409, wenn nichts offen ist).", responses: { "200": { description: "CSV-Datei" }, "409": { description: "Nichts zu exportieren" }, ...errResponses } },
      },
      "/api/v1/pricing/pos-export/{batchId}": {
        get: { summary: "Frühere Kassenpreisdatei erneut herunterladen", parameters: [{ name: "batchId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("CSV-Datei") },
      },
      "/api/v1/labels/templates": {
        get: { summary: "Etikettenvorlagen", parameters: [{ name: "all", in: "query", schema: { type: "string", enum: ["1"] } }], responses: ok("Liste") },
        post: { summary: "Vorlage anlegen", description: "Benötigt label.design.", requestBody: body("LabelTemplateInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/labels/templates/{id}": {
        get: { summary: "Vorlage mit Versionsliste", parameters: [idParam], responses: ok("Vorlage") },
        put: { summary: "Neue Version speichern", description: "Benötigt label.design. Bisherige Versionen bleiben unverändert.", parameters: [idParam], requestBody: body("LabelTemplateUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet" } } },
      },
      "/api/v1/labels/templates/preview": {
        post: { summary: "PDF-Druckvorschau eines Layouts", requestBody: body("LabelTemplateInput"), responses: { "200": { description: "PDF" }, ...errResponses } },
      },
      "/api/v1/labels/jobs": {
        get: { summary: "Druckwarteschlange", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["OPEN", "DONE", "ALL"] } }], responses: ok("Aufträge") },
        post: { summary: "Druckauftrag anlegen", description: "Benötigt label.print. Artikel ohne gültigen Preis werden übersprungen und gemeldet.", requestBody: body("LabelJobInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/labels/jobs/{id}": {
        get: { summary: "Druckauftrag mit Etiketten", parameters: [idParam], responses: ok("Auftrag") },
        post: { summary: "Auszeichnung bestätigen oder stornieren", parameters: [idParam], requestBody: body("LabelJobAction"), responses: { ...ok("Aktualisiert"), "409": { description: "Statuswechsel nicht möglich" } } },
      },
      "/api/v1/labels/jobs/{id}/items": {
        post: { summary: "Artikel ergänzen", parameters: [idParam], requestBody: body("LabelJobItems"), responses: ok("Ergänzt") },
      },
      "/api/v1/labels/jobs/{id}/items/{itemId}": {
        delete: { summary: "Etikett entfernen (nur offene Aufträge)", parameters: [idParam, { name: "itemId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("Entfernt") },
      },
      "/api/v1/labels/jobs/{id}/pdf": {
        post: { summary: "PDF erzeugen und Druck vermerken", parameters: [idParam], responses: { "200": { description: "PDF" }, "409": { description: "Storniert oder leer" }, ...errResponses } },
      },
      "/api/health": { get: { summary: "Health-Check", security: [], responses: { "200": { description: "OK" }, "503": { description: "Datenbank nicht erreichbar" } } } },
    },
  };
}
