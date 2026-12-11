import type { FixtureSummary } from "@/modules/space/service";
import { FIXTURE_TYPE_LABELS } from "@/modules/space/labels";

/**
 * 2D-Marktplan als SVG (Draufsicht, Zentimeter). Jedes Regal ist ein Link zur Regalansicht.
 * Farbe: rot = Überschneidung oder außerhalb der Fläche, gelb = Facing-Hinweise, grau = deaktiviert.
 * Eine Tabelle unter dem Plan bietet dieselben Informationen ohne Grafik.
 */
export function FloorPlan({ fixtures, floor, selectedId }: { fixtures: FixtureSummary[]; floor: { widthCm: number; depthCm: number } | null; selectedId?: string }) {
  const maxX = Math.max(floor?.widthCm ?? 0, ...fixtures.map((f) => f.plan.x + f.plan.w), 500);
  const maxY = Math.max(floor?.depthCm ?? 0, ...fixtures.map((f) => f.plan.y + f.plan.h), 300);
  const pad = Math.round(Math.max(maxX, maxY) * 0.02);
  const font = Math.max(18, Math.round(Math.max(maxX, maxY) / 70));
  const tone = (f: FixtureSummary) =>
    !f.isActive
      ? "fill-muted stroke-border"
      : f.overlapsWith.length || f.outsideFloor
        ? "fill-danger-soft stroke-danger"
        : f.warnings
          ? "fill-warning-soft stroke-warning"
          : "fill-accent-soft stroke-accent";
  return (
    <svg
      role="group"
      aria-label={`Marktplan mit ${fixtures.length} Regalen${floor ? `, Fläche ${floor.widthCm / 100} × ${floor.depthCm / 100} m` : ""}`}
      viewBox={`${-pad} ${-pad} ${maxX + 2 * pad} ${maxY + 2 * pad}`}
      className="h-auto max-h-[70vh] w-full rounded-md border bg-card"
    >
      {floor && <rect x={0} y={0} width={floor.widthCm} height={floor.depthCm} className="fill-surface stroke-muted-foreground" strokeWidth={Math.max(2, font / 6)} strokeDasharray={`${font} ${font / 2}`} />}
      {fixtures.map((f) => (
        <a key={f.id} href={`/space/fixtures/${f.id}`} aria-label={`${f.code} ${f.name}, ${FIXTURE_TYPE_LABELS[f.type]}${f.warnings ? `, ${f.warnings} Hinweise` : ""}`}>
          <title>{`${f.code} · ${f.name}\n${FIXTURE_TYPE_LABELS[f.type]}, ${f.widthCm / 100} m, ${f.placements} Artikel, ${f.facings} Facings`}</title>
          <rect x={f.plan.x} y={f.plan.y} width={f.plan.w} height={f.plan.h} className={tone(f)} strokeWidth={f.id === selectedId ? font / 3 : Math.max(2, font / 8)} />
          <text x={f.plan.x + f.plan.w / 2} y={f.plan.y + f.plan.h / 2} fontSize={Math.min(font, Math.max(10, Math.min(f.plan.w, f.plan.h) * 0.6))} textAnchor="middle" dominantBaseline="central" className="pointer-events-none fill-foreground font-medium">
            {f.code}
          </text>
        </a>
      ))}
    </svg>
  );
}
