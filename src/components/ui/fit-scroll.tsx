"use client";
import * as React from "react";

/** Kleiner wird ein Listenbereich nie, sonst ist er unpraktisch */
const MIN_HEIGHT = 180;

/**
 * Scrollbereich für lange Listen, der ab Laptopbreite genau den restlichen Platz bis zum unteren
 * Bildschirmrand einnimmt. Die Seite selbst muss dann nicht mehr verschoben werden; Seitenkopf,
 * Filter und Aktionen bleiben sichtbar, die Spaltenköpfe stehen fest.
 */
export function FitScroll({ style, ...props }: React.ComponentProps<"div">) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => {
      if (!mq.matches) {
        el.style.maxHeight = "";
        return;
      }
      // Ohne Begrenzung messen, was oberhalb und unterhalb der Liste steht (Kopf, Blätterleiste, Fußzeile)
      el.style.maxHeight = "none";
      const rect = el.getBoundingClientRect();
      const top = rect.top + window.scrollY;
      const below = document.documentElement.scrollHeight - (top + rect.height);
      const vh = window.innerHeight;
      const room = vh - top - below;
      // Liegt die Liste weiter unten (z. B. zweite Tabelle der Seite), höchstens eine Bildschirmhöhe
      el.style.maxHeight = `${room >= MIN_HEIGHT ? room : Math.max(vh - 144, MIN_HEIGHT)}px`;
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    window.addEventListener("resize", update);
    mq.addEventListener("change", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
      mq.removeEventListener("change", update);
    };
  }, []);
  return <div ref={ref} style={style} {...props} />;
}
