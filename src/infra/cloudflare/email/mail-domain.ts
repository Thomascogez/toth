import { Config, Effect, Layer, Schema } from "effect";

import { Domain } from "#/models/inbox";
import { MailDomain } from "#/services/mail-domain";

/**
 * A zone's domain name. Email Routing also accepts a zone's id, which has no
 * dot: inboxes on it would bounce every message, so the Worker refuses to
 * start instead.
 */
const ZoneName = Domain.check(
  Schema.isPattern(/\./u, { message: "Expected the zone's domain name, not its id" }),
);

/**
 * `MailDomain` from `CLOUDFLARE_EMAIL_ZONE`, the zone Email Routing sends to
 * the Worker. Read when the Worker starts, so Alchemy binds it into the
 * Worker.
 */
export const MailDomainEmailRouting = Layer.effect(
  MailDomain,
  Effect.gen(function* () {
    const domain = yield* Config.schema(ZoneName, "CLOUDFLARE_EMAIL_ZONE");
    return MailDomain.of({ domain });
  }),
);
