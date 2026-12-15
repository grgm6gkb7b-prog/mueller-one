"use client";
import * as React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

export type Section = { id: string; label: string; count?: number; content: React.ReactNode };

/**
 * Zusatzinformationen einer Detailseite als Reiter statt untereinander: man klickt auf
 * „Verlauf“ oder „Rechnungen“, statt die Seite nach unten zu schieben.
 */
export function SectionTabs({ sections }: { sections: Section[] }) {
  const visible = sections.filter((s) => s.content);
  const [value, setValue] = React.useState(visible[0]?.id ?? "");
  if (visible.length === 0) return null;
  return (
    <Tabs
      value={value}
      onValueChange={setValue}
    >
      <TabsList aria-label="Weitere Angaben">
        {visible.map((s) => (
          <TabsTrigger key={s.id} value={s.id}>
            {s.label}
            {s.count !== undefined && <span className="ml-1 text-xs text-muted-foreground">{s.count}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
      {visible.map((s) => (
        <TabsContent key={s.id} value={s.id} className="pt-3">
          {s.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
