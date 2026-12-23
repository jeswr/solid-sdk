// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { AlbumsScreen } from "@/apps/photos/components/albums-screen";
export default function Page() {
  return (
    <Suspense>
      <AlbumsScreen />
    </Suspense>
  );
}
