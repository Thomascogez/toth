import { Config, Schema } from "effect";

import { Domain } from "#/models/inbox";

/**
 * A domain name of the zone. Email Routing also accepts a zone's id, which
 * has no dot: inboxes on it would bounce every message, so neither the stack
 * nor the Worker takes one.
 */
const ZoneName = Domain.check(
  Schema.isPattern(/\./u, { message: "Expected a domain name of the zone, not its id" }),
);

/** The zone whose mail Email Routing sends to the Worker: every inbox's domain. */
export const MailZone = Config.schema(ZoneName, "CLOUDFLARE_EMAIL_ZONE");

/** The domain, within the zone, inboxes send from. */
export const SendingDomain = Config.schema(ZoneName, "CLOUDFLARE_EMAIL_SENDING_DOMAIN");
