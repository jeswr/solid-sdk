// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { SearchScreen } from "@/apps/photos/components/search-screen";
export default function Page() {
  return (
    <Suspense>
      <SearchScreen />
    </Suspense>
  );
}
