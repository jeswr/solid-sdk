// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { TrashScreen } from "@/apps/photos/components/trash-screen";
export default function Page() {
  return (
    <Suspense>
      <TrashScreen />
    </Suspense>
  );
}
