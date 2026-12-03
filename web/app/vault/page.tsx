import { Suspense } from "react";
import { VaultView } from "@/components/VaultView";

export default function VaultPage() {
  // useSearchParams needs a Suspense boundary in a static export.
  return (
    <Suspense fallback={<div className="page muted">Loading vault…</div>}>
      <VaultView />
    </Suspense>
  );
}
