import { Suspense } from "react";
import { VaultSkeleton, VaultView } from "@/components/VaultView";

export default function VaultPage() {
  // useSearchParams needs a Suspense boundary in a static export.
  return (
    <Suspense fallback={<VaultSkeleton />}>
      <VaultView />
    </Suspense>
  );
}
