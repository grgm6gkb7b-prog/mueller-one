/**
 * Kleine Hilfen für Aufrufe der eigenen REST-API aus Client-Komponenten: einheitliche
 * Fehlertexte (deutsch) und Datei-Downloads.
 */
export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; title: string; message: string; fieldErrors: Record<string, string[]> };

export async function apiCall<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const body = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data: body as T };
    return failure(res.status, body);
  } catch {
    return { ok: false, status: 0, title: "Keine Verbindung", message: "Der Server ist nicht erreichbar. Bitte erneut versuchen.", fieldErrors: {} };
  }
}

function failure(status: number, body: unknown): ApiResult<never> {
  const err = (body as { error?: { message?: string; details?: { fieldErrors?: Record<string, string[]> } } } | null)?.error;
  // Sitzung abgelaufen: harter Wechsel zur Anmeldung (verwirft auch den Client-Zustand)
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (status === 401 && typeof window !== "undefined") window.location.assign("/login");
  const title = status === 422 ? "Bitte Eingaben prüfen" : status === 409 ? "Konflikt" : status === 403 ? "Keine Berechtigung" : status === 404 ? "Nicht gefunden" : "Fehler";
  return { ok: false, status, title, message: err?.message ?? "Die Aktion ist fehlgeschlagen. Bitte erneut versuchen.", fieldErrors: err?.details?.fieldErrors ?? {} };
}

/** Lädt eine Datei per POST/GET herunter und speichert sie im Browser. */
export async function downloadFile(url: string, init: { method?: string; body?: unknown; fallbackName: string }): Promise<ApiResult<{ fileName: string; headers: Headers }>> {
  try {
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (!res.ok) return failure(res.status, await res.json().catch(() => null));
    const blob = await res.blob();
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? init.fallbackName;
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    return { ok: true, data: { fileName: name, headers: res.headers } };
  } catch {
    return { ok: false, status: 0, title: "Keine Verbindung", message: "Der Server ist nicht erreichbar. Bitte erneut versuchen.", fieldErrors: {} };
  }
}

/** Öffnet ein per POST erzeugtes PDF in einem neuen Tab (Druckvorschau). */
export async function openPdf(url: string, body: unknown): Promise<ApiResult<null>> {
  const win = window.open("", "_blank");
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) {
      win?.close();
      return failure(res.status, await res.json().catch(() => null));
    }
    const href = URL.createObjectURL(await res.blob());
    if (win) win.location.href = href;
    else window.location.href = href;
    return { ok: true, data: null };
  } catch {
    win?.close();
    return { ok: false, status: 0, title: "Keine Verbindung", message: "Der Server ist nicht erreichbar.", fieldErrors: {} };
  }
}
