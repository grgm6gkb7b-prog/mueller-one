import { z } from "zod";
import { ownPasswordSchema, passwordResetSchema, roleMfaSchema, userCreateSchema, userUpdateSchema } from "@/modules/users/schema";
import { companySchema, exportQuerySchema } from "@/modules/pos/dsfinvk/service";
import { relationCreateSchema, variantCreateSchema, variantUpdateSchema } from "@/modules/products/relations";
import { addToReceiptSchema, cashMovementSchema, completeSchema, lineUpdateSchema, receiptListQuerySchema, registerCreateSchema, registerUpdateSchema, shiftCloseSchema, shiftOpenSchema, voidSchema } from "@/modules/pos/schema";
import { customerReturnCreateSchema, customerReturnItemCreateSchema, customerReturnItemUpdateSchema, customerReturnUpdateSchema, returnCancelSchema, returnListQuerySchema, supplierCreditSchema, supplierReturnCreateSchema, supplierReturnItemCreateSchema, supplierReturnItemUpdateSchema, supplierReturnUpdateSchema } from "@/modules/returns/schema";
import { fixtureCreateSchema, fixtureUpdateSchema, floorSchema, placementCreateSchema, placementUpdateSchema, spaceQuerySchema } from "@/modules/space/schema";
import { assortmentApplySchema, assortmentQuerySchema, assortmentSettingsSchema } from "@/modules/assortment/schema";
import { customerFieldsSchema, customerListQuerySchema, customerUpdateSchema, salesCloseSchema, salesHandoverSchema, salesItemCreateSchema, salesItemUpdateSchema, salesListQuerySchema, salesOrderCreateSchema, salesOrderUpdateSchema, salesProcureSchema } from "@/modules/sales/schema";
import { productFieldsSchema, productListQuerySchema, productUpdateSchema } from "@/modules/products/schema";
import { validateRequestSchema } from "@/modules/products/import/service";
import { approvalDecisionSchema, priceProposalSchema, pricingListQuerySchema, pricingParamsSchema, pricingSettingsSchema } from "@/modules/pricing/schema";
import { jobActionSchema, jobCreateSchema, jobItemsSchema, templateCreateSchema, templateUpdateSchema } from "@/modules/labels/schema";
import {
  countSchema,
  inventorySettingsSchema,
  locationUpdateSchema,
  storeUpdateSchema,
  warehouseUpdateSchema,
  locationSeriesSchema,
  manualPostingSchema,
  receiptCancelSchema,
  receiptCreateSchema,
  receiptItemUpdateSchema,
  receiptScanSchema,
  receiptUpdateSchema,
  recountSchema,
  reservationCloseSchema,
  reservationCreateSchema,
  reversalSchema,
  sessionCreateSchema,
  sessionPostSchema,
  stockListQuerySchema,
  structureCreateSchema,
} from "@/modules/inventory/schema";
import {
  orderCloseSchema,
  orderConfirmSchema,
  orderCreateSchema,
  orderDecisionSchema,
  orderItemCreateSchema,
  orderItemUpdateSchema,
  orderListQuerySchema,
  orderUpdateSchema,
  invoiceCancelSchema,
  invoiceCreateSchema,
  invoiceDecisionSchema,
  invoiceItemCreateSchema,
  invoiceItemUpdateSchema,
  invoiceListQuerySchema,
  invoiceUpdateSchema,
  purchasingSettingsSchema,
  suggestionAcceptSchema,
  supplierFieldsSchema,
  supplierUpdateSchema,
  conditionCreateSchema,
  conditionEndSchema,
} from "@/modules/purchasing/schema";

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
  const stockQuery = schema(stockListQuerySchema) as { properties: Record<string, object> };
  const idem = { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string" }, description: "Alternativ zum Feld idempotencyKey im Body. Gleicher Schlüssel und Inhalt → genau eine Buchung (Antwort 200 mit replayed=true)." };
  const conflict = { "409": { description: "Konflikt: zu wenig Bestand (INSUFFICIENT_STOCK), Inventursperre (STOCK_LOCKED) oder abweichender Inhalt bei gleichem Idempotenzschlüssel (CONFLICT)" } };
  const itemParam = { name: "itemId", in: "path", required: true, schema: { type: "string", format: "uuid" } };
  const queryParams = (q: z.ZodType) => Object.keys((schema(q) as { properties: Record<string, object> }).properties).map((name) => ({ name, in: "query", required: false, schema: { type: "string" } }));
  const body = (ref: string) => ({ required: true, content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } } });
  const ok = (description: string) => ({ "200": { description }, ...errResponses });
  return {
    openapi: "3.1.0",
    info: {
      title: "MÜLLER ONE REST-API",
      version: "0.17.0",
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
        ManualPosting: schema(manualPostingSchema),
        Reversal: schema(reversalSchema),
        ReservationInput: schema(reservationCreateSchema),
        ReservationClose: schema(reservationCloseSchema),
        InventorySettings: schema(inventorySettingsSchema),
        StructureInput: schema(structureCreateSchema),
        LocationUpdate: schema(locationUpdateSchema),
        StoreUpdate: schema(storeUpdateSchema),
        WarehouseUpdate: schema(warehouseUpdateSchema),
        LocationSeries: schema(locationSeriesSchema),
        ReceiptInput: schema(receiptCreateSchema),
        ReceiptUpdate: schema(receiptUpdateSchema),
        ReceiptScan: schema(receiptScanSchema),
        ReceiptItemUpdate: schema(receiptItemUpdateSchema),
        ReceiptCancel: schema(receiptCancelSchema),
        StocktakingInput: schema(sessionCreateSchema),
        StocktakingCount: schema(countSchema),
        StocktakingRecount: schema(recountSchema),
        StocktakingPost: schema(sessionPostSchema),
        SupplierInput: schema(supplierFieldsSchema),
        SupplierUpdate: schema(supplierUpdateSchema),
        SupplierConditionInput: schema(conditionCreateSchema),
        SupplierConditionEnd: schema(conditionEndSchema),
        PurchaseOrderInput: schema(orderCreateSchema),
        PurchaseOrderUpdate: schema(orderUpdateSchema),
        PurchaseOrderItemInput: schema(orderItemCreateSchema),
        PurchaseOrderItemUpdate: schema(orderItemUpdateSchema),
        PurchaseOrderDecision: schema(orderDecisionSchema),
        SupplierInvoiceInput: schema(invoiceCreateSchema),
        SupplierInvoiceUpdate: schema(invoiceUpdateSchema),
        SupplierInvoiceItemInput: schema(invoiceItemCreateSchema),
        SupplierInvoiceItemUpdate: schema(invoiceItemUpdateSchema),
        SupplierInvoiceDecision: schema(invoiceDecisionSchema),
        SupplierInvoiceCancel: schema(invoiceCancelSchema),
        PurchaseOrderConfirm: schema(orderConfirmSchema),
        PurchaseOrderCancel: schema(orderCloseSchema),
        SuggestionAccept: schema(suggestionAcceptSchema),
        PurchasingSettings: schema(purchasingSettingsSchema),
        CustomerInput: schema(customerFieldsSchema),
        CustomerUpdate: schema(customerUpdateSchema),
        CustomerOrderInput: schema(salesOrderCreateSchema),
        CustomerOrderUpdate: schema(salesOrderUpdateSchema),
        CustomerOrderItemInput: schema(salesItemCreateSchema),
        CustomerOrderItemUpdate: schema(salesItemUpdateSchema),
        CustomerOrderCancel: schema(salesCloseSchema),
        CustomerOrderHandover: schema(salesHandoverSchema),
        CustomerOrderProcure: schema(salesProcureSchema),
        AssortmentApply: schema(assortmentApplySchema),
        AssortmentSettings: schema(assortmentSettingsSchema),
        CustomerReturnInput: schema(customerReturnCreateSchema),
        CustomerReturnUpdate: schema(customerReturnUpdateSchema),
        CustomerReturnItemInput: schema(customerReturnItemCreateSchema),
        CustomerReturnItemUpdate: schema(customerReturnItemUpdateSchema),
        SupplierReturnInput: schema(supplierReturnCreateSchema),
        SupplierReturnUpdate: schema(supplierReturnUpdateSchema),
        SupplierReturnItemInput: schema(supplierReturnItemCreateSchema),
        SupplierReturnItemUpdate: schema(supplierReturnItemUpdateSchema),
        SupplierReturnCredit: schema(supplierCreditSchema),
        ReturnCancel: schema(returnCancelSchema),
        SpaceFixtureInput: schema(fixtureCreateSchema),
        SpaceFixtureUpdate: schema(fixtureUpdateSchema),
        SpacePlacementInput: schema(placementCreateSchema),
        SpacePlacementUpdate: schema(placementUpdateSchema),
        SpaceFloor: schema(floorSchema),
        UserCreate: schema(userCreateSchema),
        UserUpdate: schema(userUpdateSchema),
        PasswordReset: schema(passwordResetSchema),
        OwnPasswordChange: schema(ownPasswordSchema),
        RoleMfa: schema(roleMfaSchema),
        PosRegisterInput: schema(registerCreateSchema),
        PosRegisterUpdate: schema(registerUpdateSchema),
        PosCompany: schema(companySchema),
        ProductVariantInput: schema(variantCreateSchema),
        ProductVariantUpdate: schema(variantUpdateSchema),
        ProductRelationInput: schema(relationCreateSchema),
        PosShiftOpen: schema(shiftOpenSchema),
        PosShiftClose: schema(shiftCloseSchema),
        PosCashMovement: schema(cashMovementSchema),
        PosAddToReceipt: schema(addToReceiptSchema),
        PosLineUpdate: schema(lineUpdateSchema),
        PosComplete: schema(completeSchema),
        PosVoid: schema(voidSchema),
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
      "/api/v1/products/{id}/links": { get: { summary: "Hauptartikel, Varianten mit Merkmalen, Ersatz-, Alternativ- und Zubehörartikel", description: "Benötigt product.read.", parameters: [idParam], responses: ok("Bezüge") } },
      "/api/v1/products/{id}/variants": { post: { summary: "Artikel als Variante zuordnen", description: "Benötigt product.update. Eine Ebene: Hauptartikel sind keine Varianten, Varianten haben keine Varianten; jeder Artikel gehört höchstens einem Hauptartikel.", parameters: [idParam], requestBody: body("ProductVariantInput"), responses: { "201": { description: "Zugeordnet" }, ...errResponses } } },
      "/api/v1/products/{id}/variants/{variantId}": {
        patch: { summary: "Merkmale einer Variante ändern", parameters: [idParam, { name: "variantId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], requestBody: body("ProductVariantUpdate"), responses: ok("Gespeichert") },
        delete: { summary: "Variante lösen (der Artikel bleibt bestehen)", parameters: [idParam, { name: "variantId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("Gelöst") },
      },
      "/api/v1/products/{id}/relations": { post: { summary: "Ersatz-, Alternativ- oder Zubehörartikel hinzufügen", description: "Benötigt product.update. Höchstens ein Ersatzartikel je Artikel, ohne Kreis (409/422). Alternativen gelten in beide Richtungen.", parameters: [idParam], requestBody: body("ProductRelationInput"), responses: { "201": { description: "Hinzugefügt" }, ...errResponses } } },
      "/api/v1/products/{id}/relations/{relationId}": { delete: { summary: "Bezug entfernen", parameters: [idParam, { name: "relationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("Entfernt") } },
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
      "/api/v1/inventory/stock": {
        get: { summary: "Bestandsübersicht je Artikel", description: "Benötigt inventory.read. Buchbestand = Summe aller Bestandsarten; frei = UNRESTRICTED.", parameters: Object.entries(stockQuery.properties).map(([name, s]) => ({ name, in: "query", required: false, schema: s })), responses: ok("Liste mit Zählern je Filter") },
      },
      "/api/v1/inventory/stock/{productId}": {
        get: { summary: "Bestand eines Artikels je Lagerplatz und Bestandsart, Bewegungen, Reservierungen, letzte Zählung", parameters: [{ name: "productId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("Bestand") },
      },
      "/api/v1/inventory/postings": {
        get: { summary: "Buchungsjournal (Stock Movement Ledger)", parameters: ["productId", "locationId", "type", "page", "pageSize"].map((name) => ({ name, in: "query", required: false, schema: { type: "string" } })), responses: ok("Belege mit Zeilen") },
        post: { summary: "Manuelle Bestandsbuchung", description: "Benötigt inventory.post. Arten: Verkauf, Kunden-/Lieferantenretoure, Umlagerung, Abschrift, Bruch, Diebstahl, Umbuchung der Bestandsart, Gebindeumwandlung, Display-Auflösung, Anfangsbestand. Idempotent.", parameters: [idem], requestBody: body("ManualPosting"), responses: { "201": { description: "Gebucht" }, "200": { description: "Wiederholung, bereits gebucht" }, "422": { description: "Validierungsfehler" }, ...conflict, ...errResponses } },
      },
      "/api/v1/inventory/postings/{id}": { get: { summary: "Buchungsbeleg", parameters: [idParam], responses: ok("Beleg") } },
      "/api/v1/inventory/postings/{id}/reverse": {
        post: { summary: "Storno per Gegenbuchung", description: "Benötigt inventory.reverse. Nur manuelle Buchungen, höchstens einmal.", parameters: [idParam], requestBody: body("Reversal"), responses: { "201": { description: "Storniert" }, ...conflict, ...errResponses } },
      },
      "/api/v1/inventory/reservations": {
        get: { summary: "Reservierungen", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["ACTIVE", "CLOSED", "ALL"] } }, { name: "productId", in: "query", schema: { type: "string", format: "uuid" } }], responses: ok("Liste") },
        post: { summary: "Ware reservieren", description: "Benötigt inventory.reserve. Nur aus freiem Bestand. Idempotent.", parameters: [idem], requestBody: body("ReservationInput"), responses: { "201": { description: "Reserviert" }, ...conflict, ...errResponses } },
      },
      "/api/v1/inventory/reservations/{id}": {
        post: { summary: "Reservierung auflösen oder ausgeben", parameters: [idParam], requestBody: body("ReservationClose"), responses: { ...ok("Abgeschlossen"), ...conflict } },
      },
      "/api/v1/inventory/settings": {
        get: { summary: "Bestandsregeln", responses: ok("Einstellungen") },
        put: { summary: "Bestandsregeln ändern", description: "Benötigt inventory.settings.", requestBody: body("InventorySettings"), responses: ok("Gespeichert") },
      },
      "/api/v1/inventory/structure": {
        get: { summary: "Märkte, Lager und Lagerplätze", responses: ok("Struktur") },
        post: { summary: "Markt, Lager oder Lagerplatz anlegen", description: "Benötigt inventory.settings.", requestBody: body("StructureInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/inventory/stores/{id}": { patch: { summary: "Markt ändern (Name, Anschrift) oder deaktivieren/aktivieren", description: "Benötigt inventory.settings. Das Kürzel ist unveränderlich. Deaktivieren nicht bei Bestand, offener Bestellung oder offenem Kundenauftrag, aktiver Kasse, laufender Inventur, Standard-Wareneingangsplatz oder als einziger aktiver Markt (409 mit blockers).", parameters: [idParam], requestBody: body("StoreUpdate"), responses: { "204": { description: "Gespeichert" }, ...errResponses } } },
      "/api/v1/inventory/warehouses/{id}": { patch: { summary: "Lager umbenennen oder deaktivieren/aktivieren", description: "Benötigt inventory.settings. Gleiche Sperrgründe wie beim Markt (409); aktivieren nur in einem aktiven Markt.", parameters: [idParam], requestBody: body("WarehouseUpdate"), responses: { "204": { description: "Gespeichert" }, ...errResponses } } },
      "/api/v1/inventory/location-series": { post: { summary: "Lagerplätze in Serie (Gang-Regal[-Fach]) anlegen oder als Vorschau berechnen", description: "Benötigt inventory.settings. Höchstens 2.000 Plätze je Serie; vorhandene Nummern werden übersprungen. preview: true legt nichts an.", requestBody: body("LocationSeries"), responses: { "201": { description: "Angelegt" }, "200": { description: "Vorschau bzw. nichts Neues" }, ...errResponses } } },
      "/api/v1/inventory/locations/{id}": {
        patch: { summary: "Lagerplatz ändern oder deaktivieren", parameters: [idParam], requestBody: body("LocationUpdate"), responses: { "204": { description: "Gespeichert" }, ...errResponses } },
      },
      "/api/v1/goods-receipts": {
        get: { summary: "Wareneingänge", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["DRAFT", "POSTED", "CANCELLED", "ALL"] } }], responses: ok("Liste") },
        post: { summary: "Wareneingang zu einem Lieferschein anlegen", description: "Benötigt receiving.process. Ein Lieferschein je Lieferant nur einmal (409).", requestBody: body("ReceiptInput"), responses: { "201": { description: "Angelegt" }, "409": { description: "Lieferschein bereits erfasst" }, ...errResponses } },
      },
      "/api/v1/goods-receipts/{id}": {
        get: { summary: "Wareneingang mit Positionen, Differenzprotokoll, Einräumaufträgen", parameters: [idParam], responses: ok("Wareneingang") },
        patch: { summary: "Kopfdaten ändern", parameters: [idParam], requestBody: body("ReceiptUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet oder bereits gebucht" } } },
      },
      "/api/v1/goods-receipts/{id}/scan": {
        post: { summary: "Barcode scannen bzw. Artikel hinzufügen", description: "Sucht über Barcode, Artikelnummer oder Lieferantenartikelnummer und erhöht die Menge.", parameters: [idParam], requestBody: body("ReceiptScan"), responses: ok("Position") },
      },
      "/api/v1/goods-receipts/{id}/items/{itemId}": {
        patch: { summary: "Position ändern (Mengen, Lagerplatz, Zurückweisung)", parameters: [idParam, { name: "itemId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], requestBody: body("ReceiptItemUpdate"), responses: ok("Position") },
        delete: { summary: "Position entfernen", parameters: [idParam, { name: "itemId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: { "204": { description: "Entfernt" }, ...errResponses } },
      },
      "/api/v1/goods-receipts/{id}/post": {
        post: { summary: "Wareneingang buchen", description: "Bestandsbuchung, Differenzprotokoll, Einräumaufträge, Preisschilder. Wiederholungen buchen nicht erneut (replayed=true).", parameters: [idParam], responses: { ...ok("Gebucht"), ...conflict } },
      },
      "/api/v1/goods-receipts/{id}/cancel": {
        post: { summary: "Entwurf verwerfen oder gebuchten Eingang stornieren", description: "Storno benötigt zusätzlich inventory.reverse.", parameters: [idParam], requestBody: body("ReceiptCancel"), responses: { ...ok("Verworfen/storniert"), ...conflict } },
      },
      "/api/v1/goods-receipts/putaway/{taskId}": {
        post: { summary: "Einräumen bestätigen", parameters: [{ name: "taskId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: { "204": { description: "Erledigt" }, ...errResponses } },
      },
      "/api/v1/stocktaking": {
        get: { summary: "Inventuren", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["COUNTING", "DONE", "ALL"] } }], responses: ok("Liste") },
        post: { summary: "Inventur anlegen", description: "Benötigt stocktaking.manage. Hält den Buchbestand zum Stichtag fest und sperrt die Lagerplätze für Buchungen.", requestBody: body("StocktakingInput"), responses: { "201": { description: "Angelegt" }, "409": { description: "Überschneidet sich mit laufender Inventur" }, ...errResponses } },
      },
      "/api/v1/stocktaking/{id}": {
        get: { summary: "Inventur mit Positionen", description: "Bei Blindzählung ohne Buchbestand und Differenz für Zählende.", parameters: [idParam], responses: ok("Inventur") },
        delete: { summary: "Inventur abbrechen", parameters: [idParam], responses: ok("Abgebrochen") },
      },
      "/api/v1/stocktaking/{id}/count": { post: { summary: "Zählung erfassen", parameters: [idParam], requestBody: body("StocktakingCount"), responses: ok("Erfasst") } },
      "/api/v1/stocktaking/{id}/recount": { post: { summary: "Nachzählung anfordern", parameters: [idParam], requestBody: body("StocktakingRecount"), responses: ok("Angefordert") } },
      "/api/v1/stocktaking/{id}/post": {
        post: { summary: "Differenzen buchen und abschließen", description: "Vier-Augen-Prinzip ab Differenzwert laut Bestandsregeln.", parameters: [idParam], requestBody: body("StocktakingPost"), responses: { ...ok("Gebucht"), "422": { description: "Nicht gezählte Positionen" } } },
      },
      "/api/v1/suppliers": {
        get: { summary: "Lieferanten", description: "Benötigt supplier.read.", parameters: [{ name: "q", in: "query", schema: { type: "string" } }, { name: "status", in: "query", schema: { type: "string", enum: ["ACTIVE", "INACTIVE", "ALL"] } }], responses: ok("Liste") },
        post: { summary: "Lieferant anlegen", description: "Benötigt supplier.manage. Lieferantennummer je Organisation eindeutig (409).", requestBody: body("SupplierInput"), responses: { "201": { description: "Angelegt" }, "409": { description: "Nummer bereits vergeben" }, ...errResponses } },
      },
      "/api/v1/suppliers/{id}": {
        get: { summary: "Lieferant mit Artikeln, Bestellungen und Änderungshistorie", parameters: [idParam], responses: ok("Lieferant") },
        patch: { summary: "Lieferant ändern oder deaktivieren", description: "Benötigt supplier.manage. Optimistische Sperre über version. Deaktivieren ist bei offenen Bestellungen nicht möglich.", parameters: [idParam], requestBody: body("SupplierUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet" } } },
      },
      "/api/v1/suppliers/{id}/conditions": {
        get: { summary: "Einkaufskonditionen: Staffelpreise, befristete EK, Jahresboni und Bonusstand", description: "Benötigt supplier.read; der Bonusstand (Bezugsvolumen) zusätzlich purchase.read.", parameters: [idParam], responses: ok("Konditionen") },
        post: { summary: "Kondition anlegen", description: "Benötigt supplier.manage. TIER_PRICE: Netto-EK je Basiseinheit ab Menge, optional befristet; BONUS: Prozent auf das Bezugsvolumen ab Schwelle im Zeitraum. Gleiche Staffel bzw. Schwelle im gleichen Zeitraum nur einmal aktiv (409).", parameters: [idParam], requestBody: body("SupplierConditionInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/suppliers/{id}/conditions/{conditionId}/end": { post: { summary: "Kondition beenden (unveränderlich, nicht löschbar)", description: "Benötigt supplier.manage. Begründung Pflicht.", parameters: [idParam, { name: "conditionId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], requestBody: body("SupplierConditionEnd"), responses: ok("Konditionen") } },
      "/api/v1/purchase-orders": {
        get: { summary: "Bestellungen mit Zählern je Filter", description: "Benötigt purchase.read.", parameters: Object.keys((schema(orderListQuerySchema) as { properties: Record<string, object> }).properties).map((name) => ({ name, in: "query", required: false, schema: { type: "string" } })), responses: ok("Liste") },
        post: { summary: "Bestellentwurf anlegen", description: "Benötigt purchase.order.", requestBody: body("PurchaseOrderInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/purchase-orders/{id}": {
        get: { summary: "Bestellung mit Positionen, Wareneingängen und Verlauf", parameters: [idParam], responses: ok("Bestellung") },
        patch: { summary: "Kopfdaten eines Entwurfs ändern", parameters: [idParam], requestBody: body("PurchaseOrderUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet oder kein Entwurf" } } },
      },
      "/api/v1/purchase-orders/{id}/items": {
        post: { summary: "Position hinzufügen", description: "Menge in Bestell- oder Basiseinheit; ohne Preis wird der Netto-EK aus den Lieferantenkonditionen übernommen.", parameters: [idParam], requestBody: body("PurchaseOrderItemInput"), responses: { "201": { description: "Hinzugefügt" }, ...errResponses } },
      },
      "/api/v1/purchase-orders/{id}/items/{itemId}": {
        patch: { summary: "Position ändern", parameters: [idParam, { name: "itemId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], requestBody: body("PurchaseOrderItemUpdate"), responses: ok("Bestellung") },
        delete: { summary: "Position entfernen", parameters: [idParam, { name: "itemId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("Bestellung") },
      },
      "/api/v1/purchase-orders/{id}/submit": { post: { summary: "Zur Freigabe senden", description: "Unter der Freigabeschwelle wird automatisch freigegeben, sonst wartet die Bestellung auf eine zweite Person.", parameters: [idParam], responses: ok("Bestellung") } },
      "/api/v1/purchase-orders/{id}/decision": { post: { summary: "Freigeben oder ablehnen", description: "Benötigt purchase.approve. Nicht durch die einreichende Person (Vier-Augen-Prinzip, 403). Ablehnen setzt die Bestellung mit Kommentar auf Entwurf zurück.", parameters: [idParam], requestBody: body("PurchaseOrderDecision"), responses: ok("Bestellung") } },
      "/api/v1/purchase-orders/{id}/reopen": { post: { summary: "Freigabeanfrage zurückziehen", parameters: [idParam], responses: ok("Bestellung") } },
      "/api/v1/purchase-orders/{id}/ordered": { post: { summary: "Als an den Lieferanten übermittelt markieren", parameters: [idParam], responses: ok("Bestellung") } },
      "/api/v1/purchase-orders/{id}/confirm": { post: { summary: "Auftragsbestätigung erfassen", parameters: [idParam], requestBody: body("PurchaseOrderConfirm"), responses: ok("Bestellung") } },
      "/api/v1/purchase-orders/{id}/cancel": { post: { summary: "Stornieren oder Rest schließen", description: "Ohne Wareneingang wird storniert, sonst wird der offene Rest geschlossen.", parameters: [idParam], requestBody: body("PurchaseOrderCancel"), responses: { ...ok("Bestellung"), "409": { description: "Wareneingang in Erfassung" } } } },
      "/api/v1/purchase-orders/{id}/pdf": { get: { summary: "Bestellschein als PDF", parameters: [idParam], responses: { "200": { description: "PDF" }, ...errResponses } } },
      "/api/v1/purchase-suggestions": {
        get: { summary: "Bestellvorschlag nach Bestellpunktverfahren, gruppiert nach Lieferant", description: "Benötigt purchase.read.", parameters: [{ name: "supplierId", in: "query", schema: { type: "string", format: "uuid" } }], responses: ok("Vorschlag mit Rechenweg je Artikel") },
        post: { summary: "Vorschlagszeilen als Bestellentwürfe übernehmen (je Lieferant ein Entwurf)", description: "Benötigt purchase.order. Artikel, die bereits in einem Entwurf oder einer Freigabe stehen, werden abgewiesen (409 ALREADY_PLANNED).", requestBody: body("SuggestionAccept"), responses: { "201": { description: "Entwürfe angelegt" }, "409": { description: "Bereits geplant" }, ...errResponses } },
      },
      "/api/v1/supplier-invoices": {
        get: { summary: "Lieferantenrechnungen mit Zählern je Filter", description: "Benötigt purchase.read.", parameters: queryParams(invoiceListQuerySchema), responses: ok("Liste") },
        post: { summary: "Rechnung zu einer Bestellung erfassen", description: "Benötigt purchase.order. Positionen werden mit gelieferter, noch nicht berechneter Menge zum Bestellpreis vorbelegt. Rechnungsnummer je Lieferant eindeutig (409 DUPLICATE_INVOICE).", requestBody: body("SupplierInvoiceInput"), responses: { "201": { description: "Angelegt" }, "409": { description: "Rechnungsnummer bereits erfasst" }, ...errResponses } },
      },
      "/api/v1/supplier-invoices/{id}": {
        get: { summary: "Rechnung mit Abgleich gegen Bestellung und Lieferung, Abweichungen und Verlauf", parameters: [idParam], responses: ok("Rechnung") },
        patch: { summary: "Kopfdaten ändern (nur in Erfassung)", parameters: [idParam], requestBody: body("SupplierInvoiceUpdate"), responses: { ...ok("Rechnung"), "409": { description: "Version veraltet, abgeschlossen oder Rechnungsnummer doppelt" } } },
      },
      "/api/v1/supplier-invoices/{id}/items": { post: { summary: "Position hinzufügen", description: "Artikel ohne Bestellposition werden als nicht bestellt markiert.", parameters: [idParam], requestBody: body("SupplierInvoiceItemInput"), responses: { "201": { description: "Hinzugefügt" }, ...errResponses } } },
      "/api/v1/supplier-invoices/{id}/items/{itemId}": {
        patch: { summary: "Menge und Preis einer Position ändern", parameters: [idParam, { name: "itemId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], requestBody: body("SupplierInvoiceItemUpdate"), responses: ok("Rechnung") },
        delete: { summary: "Position entfernen", parameters: [idParam, { name: "itemId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("Rechnung") },
      },
      "/api/v1/supplier-invoices/{id}/submit": { post: { summary: "Abschließen und abgleichen", description: "Prüft die Rechnungssumme (Rundungstoleranz 0,05 €) und gleicht Menge und Preis gegen Bestellung und Lieferung ab. Ohne Abweichung sofort zur Zahlung freigegeben, sonst wartet die Rechnung auf eine zweite Person.", parameters: [idParam], responses: ok("Rechnung") } },
      "/api/v1/supplier-invoices/{id}/decision": { post: { summary: "Abweichung freigeben oder beanstanden", description: "Benötigt purchase.approve. Nicht durch die abschließende Person (Vier-Augen-Prinzip, 403). Begründung Pflicht.", parameters: [idParam], requestBody: body("SupplierInvoiceDecision"), responses: ok("Rechnung") } },
      "/api/v1/supplier-invoices/{id}/reopen": { post: { summary: "Wartende oder beanstandete Rechnung wieder bearbeiten", parameters: [idParam], responses: ok("Rechnung") } },
      "/api/v1/supplier-invoices/{id}/cancel": { post: { summary: "Rechnung stornieren", description: "Nicht für freigegebene Rechnungen (dafür Gutschrift des Lieferanten).", parameters: [idParam], requestBody: body("SupplierInvoiceCancel"), responses: ok("Rechnung") } },
      "/api/v1/purchasing/settings": {
        get: { summary: "Einkaufsregeln", responses: ok("Einstellungen") },
        put: { summary: "Einkaufsregeln ändern", description: "Benötigt purchase.settings.", requestBody: body("PurchasingSettings"), responses: ok("Gespeichert") },
      },
      "/api/v1/customers": {
        get: { summary: "Kunden suchen", description: "Benötigt customer.read. Suche über Name, Kundennummer, Telefon, E-Mail und Ort.", parameters: queryParams(customerListQuerySchema), responses: ok("Liste") },
        post: { summary: "Kunden anlegen", description: "Benötigt customer.manage. Die Kundennummer (KD-xxxxx) wird vergeben.", requestBody: body("CustomerInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/customers/{id}": {
        get: { summary: "Kunde mit Aufträgen und Änderungshistorie", description: "Aufträge nur mit order.read.", parameters: [idParam], responses: ok("Kunde") },
        patch: { summary: "Kunden ändern oder deaktivieren", description: "Benötigt customer.manage. Optimistische Sperre über version. Deaktivieren ist bei offenen Angeboten oder Aufträgen nicht möglich.", parameters: [idParam], requestBody: body("CustomerUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet oder offene Aufträge" } } },
      },
      "/api/v1/customer-orders": {
        get: { summary: "Angebote und Kundenaufträge mit Zählern je Filter", description: "Benötigt order.read.", parameters: queryParams(salesListQuerySchema), responses: ok("Liste") },
        post: { summary: "Angebot oder Auftrag anlegen", description: "Benötigt order.manage. kind=QUOTE legt ein Angebot an (gültig 14 Tage, wenn nichts angegeben).", requestBody: body("CustomerOrderInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/customer-orders/{id}": {
        get: { summary: "Beleg mit Positionen, Verfügbarkeit, Reservierungen, Bestellungen, Ausgaben und Verlauf", parameters: [idParam], responses: ok("Beleg") },
        patch: { summary: "Kopfdaten ändern", description: "Benötigt order.manage. Optimistische Sperre über version. Der Kunde ist nach der Bestätigung nicht mehr änderbar.", parameters: [idParam], requestBody: body("CustomerOrderUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet" } } },
      },
      "/api/v1/customer-orders/{id}/items": {
        post: { summary: "Position hinzufügen", description: "Menge in Basiseinheit. Ohne Preis wird der aktuelle Verkaufspreis (Markt, sonst zentral) brutto übernommen.", parameters: [idParam], requestBody: body("CustomerOrderItemInput"), responses: { "201": { description: "Hinzugefügt" }, ...errResponses } },
      },
      "/api/v1/customer-orders/{id}/items/{itemId}": {
        patch: { summary: "Position ändern (nur Angebot oder Auftrag in Erfassung)", parameters: [idParam, itemParam], requestBody: body("CustomerOrderItemUpdate"), responses: ok("Beleg") },
        delete: { summary: "Position entfernen", parameters: [idParam, itemParam], responses: ok("Beleg") },
      },
      "/api/v1/customer-orders/{id}/confirm": { post: { summary: "Bestätigen und reservieren", description: "Benötigt order.manage. Reserviert freien Bestand des Marktes (größter freier Bestand zuerst). Fehlmengen bleiben offen. Optionales Feld version.", parameters: [idParam], responses: ok("Beleg mit Hinweisen") } },
      "/api/v1/customer-orders/{id}/reserve": { post: { summary: "Fehlmengen aus inzwischen freiem Bestand nachreservieren", parameters: [idParam], responses: ok("Beleg") } },
      "/api/v1/customer-orders/{id}/reopen": { post: { summary: "Zur Bearbeitung öffnen", description: "Nur ohne Ausgabe. Reservierungen werden aufgelöst.", parameters: [idParam], responses: ok("Beleg") } },
      "/api/v1/customer-orders/{id}/cancel": { post: { summary: "Stornieren bzw. Rest stornieren", description: "Löst Reservierungen auf. Bestellungen beim Lieferanten bleiben bestehen (Hinweis im Beleg).", parameters: [idParam], requestBody: body("CustomerOrderCancel"), responses: ok("Beleg") } },
      "/api/v1/customer-orders/{id}/handover": { post: { summary: "Ware an den Kunden ausgeben", description: "Benötigt order.fulfill. Bucht einen Verkauf aus dem reservierten Bestand (fehlende Reservierung wird aus freiem Bestand ergänzt). Idempotent über idempotencyKey bzw. Header Idempotency-Key (200 bei Wiederholung).", parameters: [idParam], requestBody: body("CustomerOrderHandover"), responses: { "201": { description: "Gebucht" }, "200": { description: "Wiederholung, nichts gebucht" }, ...errResponses } } },
      "/api/v1/customer-orders/{id}/procure": { post: { summary: "Fehlware beim Lieferanten bestellen", description: "Benötigt order.read und purchase.order. Legt je Vorzugslieferant einen Bestellentwurf mit Kundenbezug an. Die Ware wird beim Wareneingang für den Auftrag reserviert und zählt nicht als Zulauf für die Disposition.", parameters: [idParam], requestBody: body("CustomerOrderProcure"), responses: { "201": { description: "Bestellentwürfe angelegt" }, "409": { description: "Bereits bestellt" }, ...errResponses } } },
      "/api/v1/customer-orders/{id}/pdf": { get: { summary: "Angebot, Auftragsbestätigung oder Abholschein als PDF", parameters: [idParam, { name: "type", in: "query", schema: { type: "string", enum: ["quote", "confirmation", "pickup"] } }], responses: { "200": { description: "PDF" }, ...errResponses } } },
      "/api/v1/customer-returns": {
        get: { summary: "Kundenretouren mit Zählern je Status", description: "Benötigt return.read. status=DRAFT|POSTED|CANCELLED, q sucht in Nummer, Kunde, Auftrag und Artikel.", parameters: queryParams(returnListQuerySchema), responses: ok("Liste") },
        post: { summary: "Kundenretoure anlegen", description: "Benötigt return.customer. Mit customerOrderId werden Kunde und Markt aus dem Auftrag übernommen; der Auftrag muss ausgegebene Ware haben. Ohne Kunde: Laufkundschaft (customerName optional).", requestBody: body("CustomerReturnInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/customer-returns/{id}": {
        get: { summary: "Kundenretoure mit Positionen, zurücknehmbaren Auftragspositionen und Verlauf", parameters: [idParam], responses: ok("Beleg") },
        patch: { summary: "Name und Hinweis ändern (nur Entwurf)", parameters: [idParam], requestBody: body("CustomerReturnUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet oder gebucht" } } },
      },
      "/api/v1/customer-returns/{id}/items": {
        post: { summary: "Position hinzufügen", description: "Mit Auftragsbezug höchstens ausgegeben minus bereits zurückgenommen (inkl. offener Entwürfe). Ohne Preis: Preis aus dem Auftrag nach Rabatt, sonst aktueller Verkaufspreis brutto. Ohne Lagerplatz: Standardplatz des Artikels im Markt, sonst erster Platz.", parameters: [idParam], requestBody: body("CustomerReturnItemInput"), responses: { "201": { description: "Hinzugefügt" }, ...errResponses } },
      },
      "/api/v1/customer-returns/{id}/items/{itemId}": {
        patch: { summary: "Position ändern (nur Entwurf)", parameters: [idParam, itemParam], requestBody: body("CustomerReturnItemUpdate"), responses: ok("Beleg") },
        delete: { summary: "Position entfernen (nur Entwurf)", parameters: [idParam, itemParam], responses: ok("Beleg") },
      },
      "/api/v1/customer-returns/{id}/post": { post: { summary: "Retoure buchen", description: "Benötigt return.customer. Bucht „Kundenretoure“ je Zustand: einwandfrei → frei verfügbar, zu prüfen → gesperrt, beschädigt → beschädigt. Idempotent (201 bei Buchung, 200 bei Wiederholung).", parameters: [idParam], responses: { "201": { description: "Gebucht" }, "200": { description: "Bereits gebucht" }, ...errResponses } } },
      "/api/v1/customer-returns/{id}/cancel": { post: { summary: "Entwurf verwerfen", description: "Gebuchte Retouren können nicht verworfen werden.", parameters: [idParam], requestBody: body("ReturnCancel"), responses: ok("Beleg") } },
      "/api/v1/customer-returns/{id}/pdf": { get: { summary: "Retourenbeleg als PDF", parameters: [idParam], responses: { "200": { description: "PDF" }, ...errResponses } } },
      "/api/v1/supplier-returns": {
        get: { summary: "Lieferantenretouren mit Zählern und offenen Gutschriften", description: "Benötigt return.read. status=DRAFT|SHIPPED|CREDITED|CANCELLED. creditOverdue markiert Versand vor mehr als 30 Tagen ohne Gutschrift.", parameters: queryParams(returnListQuerySchema), responses: ok("Liste") },
        post: { summary: "Lieferantenretoure anlegen", description: "Benötigt return.supplier. Mit goodsReceiptId (gebuchter Wareneingang) wird der Lieferant übernommen.", requestBody: body("SupplierReturnInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/supplier-returns/{id}": {
        get: { summary: "Lieferantenretoure mit Positionen, Bestand am Platz, rücksendbaren Wareneingangspositionen und Verlauf", parameters: [idParam], responses: ok("Beleg") },
        patch: { summary: "RMA-Nummer und Hinweis ändern (Entwurf und versendet)", parameters: [idParam], requestBody: body("SupplierReturnUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet" } } },
      },
      "/api/v1/supplier-returns/{id}/items": {
        post: { summary: "Position hinzufügen", description: "Mit Wareneingangsbezug höchstens geliefert (einwandfrei + beschädigt) minus bereits zurückgesendet. Bestandsart ohne Angabe nach Grund. Preis ohne Angabe aus der Bestellung, sonst Netto-EK des Lieferanten.", parameters: [idParam], requestBody: body("SupplierReturnItemInput"), responses: { "201": { description: "Hinzugefügt" }, ...errResponses } },
      },
      "/api/v1/supplier-returns/{id}/items/{itemId}": {
        patch: { summary: "Position ändern (nur Entwurf)", parameters: [idParam, itemParam], requestBody: body("SupplierReturnItemUpdate"), responses: ok("Beleg") },
        delete: { summary: "Position entfernen (nur Entwurf)", parameters: [idParam, itemParam], responses: ok("Beleg") },
      },
      "/api/v1/supplier-returns/{id}/ship": { post: { summary: "Versenden und ausbuchen", description: "Benötigt return.supplier. Bucht „Lieferantenretoure“ aus der gewählten Bestandsart; nur vorhandener Bestand. Idempotent.", parameters: [idParam], responses: { "201": { description: "Versendet" }, "200": { description: "Bereits versendet" }, ...errResponses } } },
      "/api/v1/supplier-returns/{id}/credit": { post: { summary: "Gutschrift erfassen", description: "Nur nach dem Versand. Die Abweichung zum erwarteten Wert wird festgehalten.", parameters: [idParam], requestBody: body("SupplierReturnCredit"), responses: ok("Beleg") } },
      "/api/v1/supplier-returns/{id}/cancel": { post: { summary: "Entwurf verwerfen", description: "Versendete Rücksendungen können nicht verworfen werden.", parameters: [idParam], requestBody: body("ReturnCancel"), responses: ok("Beleg") } },
      "/api/v1/supplier-returns/{id}/pdf": { get: { summary: "Rücksendeschein als PDF", parameters: [idParam], responses: { "200": { description: "PDF" }, ...errResponses } } },
      "/api/v1/space": { get: { summary: "Marktplan mit Regalen, Kennzahlen, Facing-Hinweisen und verkauften Artikeln ohne Regalplatz", description: "Benötigt space.read. Ohne storeId der erste aktive Markt. Absatz der letzten 90 Tage aus dem Bestandsbuch (Lagerplätze des Marktes).", parameters: queryParams(spaceQuerySchema), responses: ok("Übersicht") } },
      "/api/v1/space/fixtures": { post: { summary: "Regal anlegen", description: "Benötigt space.manage. Maße und Lage in Zentimetern; Regalnummer je Markt eindeutig.", requestBody: body("SpaceFixtureInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } } },
      "/api/v1/space/fixtures/{id}": {
        get: { summary: "Regal mit Böden, Platzierungen, Kapazität, Reichweite und Facing-Vorschlag", parameters: [idParam], responses: ok("Regal") },
        put: { summary: "Regal ändern", description: "Optimistische Sperre über version. Böden mit Artikeln können nicht entfernt werden.", parameters: [idParam], requestBody: body("SpaceFixtureUpdate"), responses: { ...ok("Gespeichert"), "409": { description: "Version veraltet oder Regalnummer vergeben" } } },
        delete: { summary: "Leeres Regal löschen", parameters: [idParam], responses: { ...ok("Gelöscht"), "409": { description: "Regal hat noch Platzierungen" } } },
      },
      "/api/v1/space/fixtures/{id}/placements": { post: { summary: "Artikel platzieren", description: "Ohne Position ans Ende des Bodens. Ausgelistete Artikel können nicht platziert werden.", parameters: [idParam], requestBody: body("SpacePlacementInput"), responses: { "201": { description: "Platziert" }, ...errResponses } } },
      "/api/v1/space/fixtures/{id}/placements/{placementId}": {
        put: { summary: "Platzierung ändern (Boden, Position, Facings)", parameters: [idParam, { name: "placementId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], requestBody: body("SpacePlacementUpdate"), responses: ok("Regal") },
        delete: { summary: "Platzierung entfernen", parameters: [idParam, { name: "placementId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("Regal") },
      },
      "/api/v1/space/stores/{storeId}/floor": { put: { summary: "Grundfläche des Verkaufsraums setzen (Zentimeter)", parameters: [{ name: "storeId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], requestBody: body("SpaceFloor"), responses: ok("Gespeichert") } },
      "/api/v1/assortment": { get: { summary: "ABC/XYZ-Analyse, Matrix und Langsamdreher", description: "Benötigt assortment.read. Rechnet bei jedem Aufruf aus dem Bestandsbuch (Verkäufe abzüglich Kundenretouren und Stornos), bewertet zum heutigen Verkaufspreis brutto, ohne Preis zum Einstandspreis.", parameters: queryParams(assortmentQuerySchema), responses: ok("Analyse") } },
      "/api/v1/assortment/export": { get: { summary: "Analyse als CSV (Semikolon, deutsches Zahlenformat)", parameters: queryParams(assortmentQuerySchema), responses: { "200": { description: "CSV" }, ...errResponses } } },
      "/api/v1/assortment/apply": { post: { summary: "Berechnete Klassen in den Artikelstamm übernehmen", description: "Benötigt assortment.manage. Ohne productIds alle Artikel mit geänderter Klasse. Eine offene XYZ-Klasse lässt den bisherigen Wert stehen. Jede Änderung steht in der Artikelhistorie, die Übernahme im unveränderlichen Protokoll.", requestBody: body("AssortmentApply"), responses: { "201": { description: "Übernommen" }, ...errResponses } } },
      "/api/v1/assortment/settings": {
        get: { summary: "Vorgaben der Sortimentsanalyse", responses: ok("Vorgaben") },
        put: { summary: "Vorgaben ändern", description: "Benötigt assortment.manage.", requestBody: body("AssortmentSettings"), responses: ok("Gespeichert") },
      },
      "/api/v1/users": {
        get: { summary: "Benutzer der Organisation", description: "Benötigt admin.users. Filter q (Name/E-Mail) und status=active|inactive.", responses: ok("Liste") },
        post: { summary: "Benutzer anlegen", description: "Benötigt admin.manage. Startpasswort (mind. 12 Zeichen) muss bei der ersten Anmeldung geändert werden. E-Mail-Adresse systemweit eindeutig (409).", requestBody: body("UserCreate"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/users/{id}": {
        get: { summary: "Benutzer mit Änderungsverlauf", description: "Benötigt admin.users.", parameters: [idParam], responses: ok("Benutzer") },
        patch: { summary: "Name, Rollen, sperren/entsperren", description: "Benötigt admin.manage. Nicht das eigene Konto sperren oder sich selbst die Benutzerverwaltung entziehen; mindestens ein aktiver Administrator bleibt (409). Sperren beendet alle Sitzungen.", parameters: [idParam], requestBody: body("UserUpdate"), responses: ok("Gespeichert") },
      },
      "/api/v1/users/{id}/password-reset": { post: { summary: "Neues Startpasswort setzen", description: "Benötigt admin.manage. Beendet alle Sitzungen des Benutzers.", parameters: [idParam], requestBody: body("PasswordReset"), responses: ok("Zurückgesetzt") } },
      "/api/v1/users/{id}/mfa-reset": { post: { summary: "Zwei-Faktor-Einrichtung entfernen", description: "Benötigt admin.manage. Nicht für das eigene Konto. Beendet alle Sitzungen; bei Pflichtrollen wird die Einrichtung erneut verlangt.", parameters: [idParam], responses: ok("Zurückgesetzt") } },
      "/api/v1/roles": { get: { summary: "Rollen mit MFA-Pflicht", description: "Benötigt admin.users.", responses: ok("Liste") } },
      "/api/v1/roles/{id}": { patch: { summary: "MFA-Pflicht einer Rolle festlegen", description: "Benötigt admin.manage. Für ADMIN immer Pflicht (409).", parameters: [idParam], requestBody: body("RoleMfa"), responses: ok("Gespeichert") } },
      "/api/v1/account": { get: { summary: "Eigenes Konto mit offenem Pflichtschritt (PASSWORD, MFA)", description: "Auch erreichbar, solange ein Pflichtschritt offen ist. Andere Endpunkte antworten dann mit 403 ACCOUNT_SETUP_REQUIRED.", responses: ok("Konto") } },
      "/api/v1/account/password": { post: { summary: "Eigenes Passwort ändern", description: "Prüft das bisherige Passwort; beendet alle anderen Sitzungen.", requestBody: body("OwnPasswordChange"), responses: { "204": { description: "Geändert" }, ...errResponses } } },
      "/api/v1/pos/registers": {
        get: { summary: "Kassen mit offener Schicht", description: "Benötigt pos.read.", responses: ok("Liste") },
        post: { summary: "Kasse anlegen", description: "Benötigt pos.manage. Kassennummer je Organisation eindeutig; jede Kasse erhält eine eigene TSE-Client-ID.", requestBody: body("PosRegisterInput"), responses: { "201": { description: "Angelegt" }, ...errResponses } },
      },
      "/api/v1/pos/registers/{id}": {
        get: { summary: "Kassenansicht: Kasse, offene Schicht mit X-Bon-Summen, Bon in Erfassung", description: "Benötigt pos.read.", parameters: [idParam], responses: ok("Kasse") },
        patch: { summary: "Kasse ändern (Name, Lagerplatz, aktiv)", description: "Benötigt pos.manage. Eine geöffnete Kasse kann nicht deaktiviert werden.", parameters: [idParam], requestBody: body("PosRegisterUpdate"), responses: ok("Gespeichert") },
      },
      "/api/v1/pos/registers/{id}/shifts": { post: { summary: "Kasse öffnen (Schicht mit Wechselgeld)", description: "Benötigt pos.sell. Je Kasse höchstens eine offene Schicht (409).", parameters: [idParam], requestBody: body("PosShiftOpen"), responses: { "201": { description: "Geöffnet" }, ...errResponses } } },
      "/api/v1/pos/registers/{id}/lines": { post: { summary: "Artikel, Kundenauftrag oder Kundenretoure auf den offenen Bon legen", description: "Benötigt pos.sell. Genau eines von code (Barcode/Artikelnummer, mit quantity), orderNumber (offener Betrag je Steuersatz, keine Bestandsbuchung) oder returnNumber (Erstattung einer gebuchten Retoure, einmalig). Legt bei Bedarf einen neuen Bon an und startet den TSE-Vorgang.", parameters: [idParam], requestBody: body("PosAddToReceipt"), responses: ok("Bon") } },
      "/api/v1/pos/registers/{id}/cash-movements": { post: { summary: "Einlage oder Entnahme", description: "Benötigt pos.sell. Eigener, sofort abgeschlossener und signierter Beleg. Entnahme höchstens bis zum Soll-Bestand.", parameters: [idParam], requestBody: body("PosCashMovement"), responses: { "201": { description: "Gebucht" }, ...errResponses } } },
      "/api/v1/pos/shifts/{id}": { get: { summary: "Schicht mit Summen (X-Bon bzw. Z-Bon) und Belegen", parameters: [idParam], responses: ok("Schicht") } },
      "/api/v1/pos/shifts/{id}/close": { post: { summary: "Tagesabschluss (Z-Bon)", description: "Benötigt pos.sell. Kein Bon darf in Erfassung sein. Soll aus allen Barzahlungen, Ist gezählt, Differenz wird festgehalten; danach unveränderlich.", parameters: [idParam], requestBody: body("PosShiftClose"), responses: ok("Abgeschlossen") } },
      "/api/v1/pos/shifts/{id}/pdf": { get: { summary: "X-Bon bzw. Z-Bon als PDF (80 mm)", parameters: [idParam], responses: { "200": { description: "PDF" }, ...errResponses } } },
      "/api/v1/bi/kpis": { get: { summary: "Alle Kennzahlen des KPI-Katalogs mit Vorperiode", description: "Benötigt report.read. Ohne Zeitraum: letzte 30 Tage. Warengruppe = oberste Ebene.", parameters: [{ name: "from", in: "query", schema: { type: "string", format: "date" } }, { name: "to", in: "query", schema: { type: "string", format: "date" } }, { name: "storeId", in: "query", schema: { type: "string", format: "uuid" } }, { name: "categoryId", in: "query", schema: { type: "string", format: "uuid" } }], responses: ok("Kennzahlen") } },
      "/api/v1/bi/kpis/{key}": { get: { summary: "Kennzahl mit Formel, Datenherkunft, Verlauf und Drill-down bis zum Beleg", description: "Benötigt report.read.", parameters: [{ name: "key", in: "path", required: true, schema: { type: "string" } }, ...[{ name: "from", in: "query", schema: { type: "string", format: "date" } }, { name: "to", in: "query", schema: { type: "string", format: "date" } }, { name: "storeId", in: "query", schema: { type: "string", format: "uuid" } }, { name: "categoryId", in: "query", schema: { type: "string", format: "uuid" } }]], responses: ok("Kennzahl") } },
      "/api/v1/supplier-ratings": { get: { summary: "Lieferantenbewertung: Rangliste mit Punktzahl, Note und Kriterien", description: "Benötigt purchase.read. Ohne Zeitraum: ab dem Monatsersten vor zwölf Monaten bis heute. Kriterien: Termintreue (35), Mengentreue (25), Qualität (25), Rechnungstreue (15); fehlende Kriterien verteilen ihr Gewicht anteilig. Unter drei Belegen gilt die Bewertung als vorläufig und erhält keinen Rang.", parameters: [{ name: "from", in: "query", schema: { type: "string", format: "date" } }, { name: "to", in: "query", schema: { type: "string", format: "date" } }], responses: ok("Rangliste") } },
      "/api/v1/supplier-ratings/{supplierId}": { get: { summary: "Bewertung eines Lieferanten mit Auffälligkeiten bis zum Beleg und Monatsverlauf (zwölf Monate bis zum Enddatum)", description: "Benötigt purchase.read.", parameters: [{ name: "supplierId", in: "path", required: true, schema: { type: "string", format: "uuid" } }, { name: "from", in: "query", schema: { type: "string", format: "date" } }, { name: "to", in: "query", schema: { type: "string", format: "date" } }], responses: ok("Bewertung") } },
      "/api/v1/pos/company": {
        get: { summary: "Unternehmensdaten für Kassenbelege und DSFinV-K", description: "Benötigt pos.read.", responses: ok("Unternehmensdaten") },
        patch: { summary: "Unternehmensdaten ändern (Firmenname, Anschrift, Steuernummer, USt-IdNr.)", description: "Benötigt pos.manage. Wird protokolliert.", requestBody: body("PosCompany"), responses: ok("Gespeichert") },
      },
      "/api/v1/pos/exports/dsfinvk": { get: { summary: "DSFinV-K-Export (Version 2.4) als ZIP", description: "Benötigt pos.export. Alle Tagesabschlüsse, deren Abschluss im Zeitraum (Ortszeit Berlin) liegt, optional nur einer Kasse: 20 CSV-Dateien, index.xml und DTD. Unternehmensdaten müssen vollständig sein. Jeder Export wird protokolliert.", parameters: queryParams(exportQuerySchema), responses: { "200": { description: "ZIP-Archiv (application/zip)" }, ...errResponses } } },
      "/api/v1/pos/exports/dsfinvk/preview": { get: { summary: "Vorschau zum DSFinV-K-Export: Tagesabschlüsse, Bons, Trainingsbelege", description: "Benötigt pos.export.", parameters: queryParams(exportQuerySchema), responses: ok("Vorschau") } },
      "/api/v1/pos/receipts": { get: { summary: "Bonjournal", description: "Benötigt pos.read.", parameters: queryParams(receiptListQuerySchema), responses: ok("Liste") } },
      "/api/v1/pos/receipts/{id}": { get: { summary: "Kassenbon mit Positionen, Zahlungen und TSE-Daten (inkl. QR-Code-Inhalt)", parameters: [idParam], responses: ok("Bon") } },
      "/api/v1/pos/receipts/{id}/lines/{lineId}": {
        patch: { summary: "Menge und Rabatt einer Artikelposition ändern (nur offener Bon)", parameters: [idParam, { name: "lineId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], requestBody: body("PosLineUpdate"), responses: ok("Bon") },
        delete: { summary: "Position entfernen (nur offener Bon)", parameters: [idParam, { name: "lineId", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: ok("Bon") },
      },
      "/api/v1/pos/receipts/{id}/complete": { post: { summary: "Bezahlen und abschließen", description: "Benötigt pos.sell. Zahlungen müssen den Bonbetrag genau decken (Rückgeld aus tendered bei Barzahlung, Auszahlungen negativ). Bucht verkaufte Artikel aus (SALE, Quelle PosReceipt) und holt die TSE-Signatur. Idempotent (201 bzw. 200 bei Wiederholung). 409, wenn sich der offene Betrag eines Auftrags geändert hat.", parameters: [idParam], requestBody: body("PosComplete"), responses: { "201": { description: "Abgeschlossen" }, "200": { description: "Bereits abgeschlossen" }, ...errResponses } } },
      "/api/v1/pos/receipts/{id}/void": { post: { summary: "Offenen Bon abbrechen", description: "Benötigt pos.sell. Der Bon bleibt mit Nummer erhalten und wird in der TSE als Abbruch signiert; Erstattungsansprüche werden frei.", parameters: [idParam], requestBody: body("PosVoid"), responses: ok("Bon") } },
      "/api/v1/pos/receipts/{id}/pdf": { get: { summary: "Kassenbon als PDF (80 mm) mit TSE-Daten und QR-Code", parameters: [idParam], responses: { "200": { description: "PDF" }, ...errResponses } } },
      "/api/health": { get: { summary: "Health-Check", security: [], responses: { "200": { description: "OK" }, "503": { description: "Datenbank nicht erreichbar" } } } },
    },
  };
}
