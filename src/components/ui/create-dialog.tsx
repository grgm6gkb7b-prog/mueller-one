"use client";
import { Plus } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * Knopf „Neu …“ im Seitenkopf, der das Anlegeformular in einem Fenster öffnet.
 * Dadurch steht die Liste in voller Breite zur Verfügung und muss nicht seitlich verschoben werden.
 */
export function CreateDialog({
  label,
  title,
  description,
  size = "md",
  defaultOpen = false,
  children,
}: {
  label: string;
  title: string;
  description?: string;
  size?: "md" | "lg" | "xl";
  /** Gleich geöffnet, z. B. wenn die Seite aus einer Bestellung heraus aufgerufen wurde */
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> {label}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={title}
        description={description ?? " "}
        className={cn("top-[5vh] max-h-[90vh]", size === "md" && "max-w-xl", size === "lg" && "max-w-3xl", size === "xl" && "max-w-5xl")}
      >
        <div className="px-5 pb-5 pt-2">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
