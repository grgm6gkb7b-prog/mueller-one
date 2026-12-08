"use client";
import * as React from "react";
import { layoutLabel, slotPosition, type LabelData, type LabelElement, type LabelLayout } from "@/modules/labels/layout";

/**
 * SVG-Vorschau eines Etiketts. Nutzt dieselbe Layout-Berechnung wie die PDF-Erzeugung,
 * daher entspricht die Vorschau dem Druck (Maße in mm).
 */
function Elements({ elements, logoUrl }: { elements: LabelElement[]; logoUrl: string | null }) {
  return (
    <>
      {elements.map((el, i) => {
        switch (el.type) {
          case "rect":
            return <rect key={i} x={el.x} y={el.y} width={el.w} height={el.h} rx={el.radius ?? 0} fill={el.fill ?? "none"} stroke={el.stroke ?? "none"} strokeWidth={el.fill ? 0 : 0.15} />;
          case "text":
            return (
              <text
                key={i}
                x={el.x}
                y={el.baseline}
                fontFamily="Helvetica, Arial, sans-serif"
                fontWeight={el.font === "Helvetica-Bold" ? 700 : 400}
                fontSize={el.sizePt * (25.4 / 72)}
                fill={el.color}
                textAnchor={el.anchor}
              >
                {el.text}
              </text>
            );
          case "bars":
            return (
              <g key={i} fill="#000">
                {el.bars.map((b, j) => (
                  <rect key={j} x={el.x + b.start * el.moduleMm} y={el.y} width={b.width * el.moduleMm} height={el.h} />
                ))}
              </g>
            );
          case "qr": {
            const cell = el.size / el.modules.length;
            return (
              <g key={i} fill="#000">
                {el.modules.flatMap((row, r) => row.map((on, c) => (on ? <rect key={`${r}-${c}`} x={el.x + c * cell} y={el.y + r * cell} width={cell + 0.01} height={cell + 0.01} /> : null)))}
              </g>
            );
          }
          case "image":
            return logoUrl ? <image key={i} href={logoUrl} x={el.x} y={el.y} width={el.w} height={el.h} preserveAspectRatio="xMinYMid meet" /> : null;
        }
      })}
    </>
  );
}

function useLogoAspect(logoUrl: string | null): number | undefined {
  const [aspect, setAspect] = React.useState<number | undefined>(undefined);
  React.useEffect(() => {
    if (!logoUrl) return;
    const img = new Image();
    img.onload = () => setAspect(img.naturalWidth / img.naturalHeight);
    img.src = logoUrl;
  }, [logoUrl]);
  return logoUrl ? aspect : undefined;
}

export function LabelPreview({ layout, data, logoUrl, className, title }: { layout: LabelLayout; data: LabelData; logoUrl: string | null; className?: string; title?: string }) {
  const aspect = useLogoAspect(logoUrl);
  const { labelWidthMm: w, labelHeightMm: h } = layout.format;
  let elements: LabelElement[] = [];
  try {
    elements = layoutLabel(layout, data, { hasLogo: Boolean(logoUrl), logoAspect: aspect });
  } catch {
    elements = [];
  }
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} role="img" aria-label={title ?? `Etikett ${data.name}`} style={{ background: "#fff" }}>
      <Elements elements={elements} logoUrl={logoUrl} />
    </svg>
  );
}

/** Ganze Seite (Bogen) mit Etikettenpositionen */
export function SheetPreview({ layout, labels, logoUrl, className }: { layout: LabelLayout; labels: LabelData[]; logoUrl: string | null; className?: string }) {
  const aspect = useLogoAspect(logoUrl);
  const f = layout.format;
  const slots = f.columns * f.rows;
  return (
    <svg viewBox={`0 0 ${f.pageWidthMm} ${f.pageHeightMm}`} className={className} role="img" aria-label="Seitenvorschau" style={{ background: "#fff" }}>
      {Array.from({ length: slots }, (_, i) => {
        const pos = slotPosition(f, i);
        const data = labels[i];
        return (
          <g key={i} transform={`translate(${pos.x} ${pos.y})`}>
            {data ? (
              <Elements elements={layoutLabel(layout, data, { hasLogo: Boolean(logoUrl), logoAspect: aspect })} logoUrl={logoUrl} />
            ) : (
              <rect x={0.2} y={0.2} width={f.labelWidthMm - 0.4} height={f.labelHeightMm - 0.4} fill="none" stroke="#D0D4D9" strokeDasharray="1 1" strokeWidth={0.2} />
            )}
          </g>
        );
      })}
    </svg>
  );
}
