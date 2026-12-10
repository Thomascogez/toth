import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import type { Input } from "alchemy/Input";
import { Effect } from "effect";

import { MailZone, SendingDomain } from "./domains";

/**
 * The zone's email, on deploy: Email Routing sends every address on the zone
 * to the Worker, and the sending domain is onboarded to Email Sending, which
 * adds its DKIM, SPF and bounce records, and a DMARC record when the domain
 * has none. Skipped under `alchemy dev`, where mail arrives through
 * `/cdn-cgi/local/email` and sent mail stays on the machine.
 *
 * Routing and onboarding belong to the zone, not to a stage, and other rules
 * rely on them: destroying a stage leaves both in place, and a stage takes
 * over a sending domain already onboarded.
 *
 * Declared here rather than through `Cloudflare.email({ zone })` to keep the
 * logical ids existing stages were deployed with: that helper names them
 * differently, and swapping them would delete the old pair afterwards, which
 * disables routing on the zone.
 */
export const EmailZone = Effect.fn("EmailZone")(function* (workerName: Input<string>) {
  if ((yield* Alchemy.ProviderMode.defaultProviderMode) !== "live") {
    return;
  }

  const routing = yield* Cloudflare.Email.Routing("Routing", { zone: yield* MailZone }).pipe(
    Alchemy.RemovalPolicy.retain(),
  );

  yield* Cloudflare.Email.CatchAll("CatchAllWorker", {
    zone: routing.zoneId,
    actions: [{ type: "worker", value: [workerName] }],
  });

  yield* Cloudflare.Email.SendingSubdomain("Sending", {
    zoneId: routing.zoneId,
    name: yield* SendingDomain,
  }).pipe(Alchemy.RemovalPolicy.retain(), Alchemy.AdoptPolicy.adopt());
});
