import { Suspense } from "react";
import { verifyJarvisAdmin, verifyJarvisDriveNestNavigation } from "@/lib/jarvis/buxmeAdmin";
import { SettingsContent } from "@/components/settings/SettingsContent";

// The workspace navigation capability must be computed for each request.
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const showJarvis = (await verifyJarvisAdmin().then((result) => result.ok, () => false)) || (await verifyJarvisDriveNestNavigation());
  return (
    <Suspense fallback={null}>
      <SettingsContent showJarvis={showJarvis} />
    </Suspense>
  );
}
