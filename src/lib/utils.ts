import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const dateTimeFormat = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "–";
  return dateTimeFormat.format(typeof value === "string" ? new Date(value) : value);
}

/** Formatiert Dezimalzahlen (als String aus der DB) deutsch, ohne Gleitkomma-Rundung zu verfälschen. */
export function formatDecimal(value: string | number | null | undefined, maxFractionDigits = 3): string {
  if (value === null || value === undefined || value === "") return "–";
  const str = String(value);
  const [intPart, fracPart = ""] = str.split(".");
  const negative = intPart.startsWith("-");
  const digits = negative ? intPart.slice(1) : intPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const frac = fracPart.slice(0, maxFractionDigits).replace(/0+$/, "");
  return `${negative ? "-" : ""}${grouped}${frac ? "," + frac : ""}`;
}
