// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { PlacesScreen } from "@/apps/photos/components/places-screen";
export default function Page() {
  return (
    <Suspense>
      <PlacesScreen />
    </Suspense>
  );
}
