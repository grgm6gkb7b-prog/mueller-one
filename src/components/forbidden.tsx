import { ShieldAlert } from "lucide-react";
import { EmptyState } from "@/components/ui/feedback";

export function Forbidden({ message }: { message?: string }) {
  return (
    <EmptyState
      icon={<ShieldAlert className="size-6" aria-hidden />}
      title="Keine Berechtigung"
      description={message ?? "Für diese Seite fehlt Ihnen die Berechtigung. Wenden Sie sich an die Administration."}
    />
  );
}
