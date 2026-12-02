import Link from "next/link";
import { admiraltyPageOperator } from "@/admiralty/page-authorization";
import { ChartroomPage, Panel } from "@/components/admiralty/AdminPrimitives";
import { readFoundationHealth } from "@/watchglass/service";
import { strategyRegistry } from "@/watchglass/provider-contracts";

export const dynamic = "force-dynamic";
const states = {
  DISABLED: "Disabled",
  SCHEMA_UNAVAILABLE: "Database schema unavailable",
  FOUNDATION_READY: "Foundation ready",
};

export default async function WatchglassOperationsPage() {
  await admiraltyPageOperator("CONTENT_OBSERVE");
  const health = await readFoundationHealth();
  return (
    <ChartroomPage
      eyebrow="Provider registry"
      title="Watchglass registry"
      description="Schema, package and provider readiness for visual verification."
    >
      <Link href="/admin/providers">Back to Providers</Link>
      <Panel title="Foundation status">
        <dl className="chartroom-details">
          <div>
            <dt>Schema and registry</dt>
            <dd>{states[health.state]}</dd>
          </div>
          <div>
            <dt>Synthetic packages</dt>
            <dd>{health.fixtures ?? "Unavailable"}</dd>
          </div>
          <div>
            <dt>Live provider</dt>
            <dd>Unconfigured</dd>
          </div>
          <div>
            <dt>Live compatibility</dt>
            <dd>Unverified</dd>
          </div>
        </dl>
      </Panel>
      <Panel title="Versioned strategy contracts">
        <ul>
          {Object.values(strategyRegistry).map((entry) => (
            <li key={entry.family}>
              {entry.family.toLowerCase().replaceAll("_", " ")} · schema {entry.schemaVersion} · Unconfigured
            </li>
          ))}
        </ul>
      </Panel>
    </ChartroomPage>
  );
}
