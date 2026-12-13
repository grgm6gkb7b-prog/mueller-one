/**
 * Fachliche Fehlerklassen. Sie werden in der API-Schicht einheitlich in
 * HTTP-Antworten mit verständlichen deutschen Fehlermeldungen übersetzt.
 */
export type FieldErrors = Record<string, string[]>;

export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, public readonly fieldErrors: FieldErrors = {}) {
    super("VALIDATION_FAILED", message, 422, { fieldErrors });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Bitte melden Sie sich an.") {
    super("UNAUTHENTICATED", message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Für diese Aktion fehlt Ihnen die Berechtigung.") {
    super("FORBIDDEN", message, 403);
  }
}

/** Startpasswort ändern oder Zwei-Faktor-Anmeldung einrichten, bevor die Anwendung genutzt werden kann */
export class AccountSetupRequiredError extends AppError {
  constructor(step: "PASSWORD" | "MFA") {
    super(
      "ACCOUNT_SETUP_REQUIRED",
      step === "PASSWORD"
        ? "Bitte ändern Sie zuerst Ihr Startpasswort unter „Mein Konto“."
        : "Ihre Rolle verlangt die Zwei-Faktor-Anmeldung. Bitte richten Sie sie unter „Mein Konto“ ein.",
      403,
      { step },
    );
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Der Datensatz wurde nicht gefunden.") {
    super("NOT_FOUND", message, 404);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: unknown) {
    super("CONFLICT", message, 409, details);
  }
}

/** Bestandsregel verletzt, z. B. zu wenig freier oder reservierter Bestand */
export class InsufficientStockError extends AppError {
  constructor(message: string, details?: unknown) {
    super("INSUFFICIENT_STOCK", message, 409, details);
  }
}

/** Lagerplatz ist durch eine laufende Inventur für Buchungen gesperrt */
export class StockLockedError extends AppError {
  constructor(message: string, details?: unknown) {
    super("STOCK_LOCKED", message, 409, details);
  }
}
