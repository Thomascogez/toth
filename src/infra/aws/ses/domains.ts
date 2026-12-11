import { Config, Schema } from "effect";

import { Domain } from "#/models/inbox";

/**
 * A domain name. A Route 53 hosted zone also goes by an id, which has no dot,
 * and DNS writes a name with a trailing dot: SES would receive no mail for
 * inboxes on either, so neither the stack nor the Lambda takes one.
 */
const ZoneName = Domain.check(
  Schema.isPattern(/\./u, { message: "Expected a domain name, not a hosted zone's id" }),
  Schema.isPattern(/[^.]$/u, { message: "Expected a domain name without a trailing dot" }),
);

/** The domain SES receives toth's mail for: every inbox's domain. */
export const MailZone = Config.schema(ZoneName, "AWS_EMAIL_ZONE");

export const SendingDomain = Config.schema(ZoneName, "AWS_EMAIL_SENDING_DOMAIN");
