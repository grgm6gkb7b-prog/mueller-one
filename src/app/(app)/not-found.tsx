import Link from "next/link";
import { EmptyState } from "@/components/ui/feedback";

export default function NotFound() {
  return <EmptyState title="Nicht gefunden" description="Die angeforderte Seite oder der Datensatz existiert nicht oder gehört nicht zu Ihrer Organisation." action={<Link className="text-accent underline" href="/control-center">Zum Control Center</Link>} />;
}
