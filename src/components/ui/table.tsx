import * as React from "react";
import { cn } from "@/lib/utils";
import { FitScroll } from "./fit-scroll";

/**
 * Tabelle mit horizontalem Scrollen auf schmalen Bildschirmen. Für breite Tabellen `scrollLabel`
 * angeben: der Scrollbereich wird dann per Tastatur erreichbar und benannt (WCAG 2.1.1).
 * Lange Listen scrollen ab Laptopbreite in ihrem eigenen Bereich, der bis zum unteren Bildschirmrand
 * reicht; die Spaltenköpfe bleiben dabei stehen. So bleiben Seitenkopf, Filter und Aktionen sichtbar.
 */
export function Table({ className, scrollLabel, wrapperClassName, ...props }: React.ComponentProps<"table"> & { scrollLabel?: string; wrapperClassName?: string }) {
  return (
    <FitScroll
      className={cn("w-full overflow-auto lg:max-h-[calc(100dvh-9rem)]", wrapperClassName)}
      {...(scrollLabel ? { tabIndex: 0, role: "region", "aria-label": scrollLabel } : {})}
    >
      <table className={cn("w-full caption-bottom text-sm", className)} {...props} />
    </FitScroll>
  );
}
export function THead({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead className={cn("text-left text-xs uppercase tracking-wide text-muted-foreground", className)} {...props} />;
}
export function TBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody className={cn("divide-y", className)} {...props} />;
}
export function TR({ className, ...props }: React.ComponentProps<"tr">) {
  return <tr className={cn("hover:bg-muted/40", className)} {...props} />;
}
export function TH({ className, ...props }: React.ComponentProps<"th">) {
  return <th className={cn("sticky top-0 z-[1] bg-muted px-3 py-2 font-medium whitespace-nowrap", className)} {...props} />;
}
export function TD({ className, ...props }: React.ComponentProps<"td">) {
  return <td className={cn("px-3 py-1.5 align-middle", className)} {...props} />;
}
