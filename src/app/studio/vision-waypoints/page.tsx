import Link from "next/link";
import { WatchglassCapture } from "@/components/watchglass/WatchglassCapture";
import { watchglassCaptureEnabled } from "@/watchglass/capture-policy";
import { redirect } from "next/navigation";
import { requireOwnedStudioTale, requireStudioWorkspace } from "@/chronicle/studio-authorization";
import { signInHref } from "@/homeport/return-to";
import { watchglassFoundationEnabled } from "@/watchglass/foundation";
import { inspectWatchglassBinding, listWatchglassBindings, listWatchglassLibrary } from "@/watchglass/service";

export const dynamic = "force-dynamic";
const titleCase = (value: string) => value.toLowerCase().replaceAll("_", " ");
const labels: Record<string, string> = {
  FIXTURE_ONLY: "Synthetic fixture",
  FOUNDATION_READY: "Foundation ready",
  PROVIDER_UNAVAILABLE: "Provider unavailable",
  COMPATIBILITY_UNVERIFIED: "Compatibility unverified",
  UNKNOWN: "Compatibility unknown",
};

export default async function VisionWaypointsPage({
  searchParams,
}: {
  searchParams: Promise<{ binding?: string; chronicle?: string }>;
}) {
  const session = await requireStudioWorkspace();
  if (!session) redirect(signInHref("/studio/vision-waypoints", "auth-required"));
  const actor = { accountId: session.accountId, roles: session.account.roles, creatorWorkspace: true };
  const enabled = watchglassFoundationEnabled();
  const { binding, chronicle } = await searchParams;
  const requestedBinding = typeof binding === "string" && typeof chronicle === "string";
  const [records, bindings, authorization] = await Promise.all([
    listWatchglassLibrary(actor),
    listWatchglassBindings(actor),
    enabled && requestedBinding ? requireOwnedStudioTale(chronicle) : null,
  ]);
  const inspection =
    enabled && authorization && requestedBinding
      ? await inspectWatchglassBinding(actor, binding, authorization.tale.id)
      : null;

  return (
    <main className="studio-home">
      <header className="studio-home-header">
        <div>
          <h1>Vision Waypoints</h1>
          <p>Inspect saved waypoint versions, compatibility, and Chronicle bindings.</p>
        </div>
        <Link className="button-secondary" href="/studio/library">
          Back to Studio Library
        </Link>
      </header>
      {!enabled ? (
        <section aria-labelledby="watchglass-disabled">
          <h2 id="watchglass-disabled">Watchglass is disabled</h2>
          <p>The Vision Waypoint Library is unavailable in this environment.</p>
        </section>
      ) : (
        <>
          {watchglassCaptureEnabled() && <WatchglassCapture creator csrf={session.csrfToken} />}
          <section aria-labelledby="watchglass-library">
            <h2 id="watchglass-library">Library</h2>
            {records.length === 0 ? (
              <p>No Vision Waypoints are available in your workspace.</p>
            ) : (
              <ul>
                {records.map((item) => (
                  <li key={item.id}>
                    <h3>{item.name}</h3>
                    {item.versions.length === 0 ? (
                      <p>No saved versions.</p>
                    ) : (
                      <ul>
                        {item.versions.map((version) => (
                          <li key={version.id}>
                            Version {version.version}
                            {version.readable ? <> · {titleCase(version.type)}</> : <> · Unsupported version</>}
                            {version.readable &&
                              (version.packages.length === 0 ? (
                                <p>No package recorded.</p>
                              ) : (
                                <ul>
                                  {version.packages.map((entry) => (
                                    <li key={entry.id}>
                                      {labels[entry.state] ?? titleCase(entry.state)} ·{" "}
                                      {labels[entry.compatibility] ?? titleCase(entry.compatibility)}
                                    </li>
                                  ))}
                                </ul>
                              ))}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="watchglass-bindings">
            <h2 id="watchglass-bindings">Binding inspector</h2>
            <p>Foundational inspection. Synthetic receipts leave Chronicle progression unchanged.</p>
            {bindings.length ? (
              <ul>
                {bindings.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={{
                        pathname: "/studio/vision-waypoints",
                        query: { binding: item.id, chronicle: item.chronicleId },
                      }}
                    >
                      {item.chronicle.title} · {item.package.version.waypoint.name} version{" "}
                      {item.package.version.version}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No bindings are available in your workspace.</p>
            )}
            {requestedBinding &&
              (inspection && "waypointVersion" in inspection ? (
                <dl>
                  <dt>Waypoint version</dt>
                  <dd>{inspection.waypointVersion}</dd>
                  <dt>Package identity</dt>
                  <dd style={{ overflowWrap: "anywhere" }}>{inspection.packageDigest}</dd>
                  <dt>Provider status</dt>
                  <dd>{labels[inspection.state] ?? titleCase(inspection.state)}</dd>
                  <dt>Accessible fallback</dt>
                  <dd>{inspection.fallback === "captainManual" ? "Captain review" : "Player confirmation"}</dd>
                </dl>
              ) : (
                <p>This binding is unavailable.</p>
              ))}
          </section>
        </>
      )}
    </main>
  );
}
