import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import type { Input } from "alchemy/Input";
import { Config, Effect } from "effect";

/**
 * Routes every address on the zone named by `CLOUDFLARE_EMAIL_ZONE` to the
 * Worker: enables Email Routing and points the zone's catch-all at it. Skipped
 * under `alchemy dev`, where mail arrives through `/cdn-cgi/local/email`.
 *
 * Declared here rather than through `Cloudflare.email({ zone })` to keep the
 * logical ids existing stages were deployed with: that helper names them
 * differently, and swapping them would delete the old pair afterwards, which
 * disables routing on the zone.
 */
export const EmailRouting = Effect.fn("EmailRouting")(function* (workerName: Input<string>) {
  if ((yield* Alchemy.ProviderMode.defaultProviderMode) !== "live") {
    return;
  }

  const zone = yield* Config.NonEmptyString("CLOUDFLARE_EMAIL_ZONE");

  // Routing is a per-zone setting other rules rely on: destroying this stack
  // must not turn it off.
  const routing = yield* Cloudflare.Email.Routing("Routing", { zone }).pipe(
    Alchemy.RemovalPolicy.retain(),
  );

  yield* Cloudflare.Email.CatchAll("CatchAllWorker", {
    zone: routing.zoneId,
    actions: [{ type: "worker", value: [workerName] }],
  });
});
