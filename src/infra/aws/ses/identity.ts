import * as SES from "@alchemy.run/aws/SES";
import { Effect } from "effect";

import { SendingDomain } from "./domains";

export const MailFromDomain = Effect.map(
  SendingDomain,
  (sendingDomain) => `bounce.${sendingDomain}`,
);

/**
 * The sending domain, verified with SES by Easy DKIM: SES signs each message
 * with a 2048-bit key, and the DNS records its `dkimTokens` name verify the
 * domain. The id "SendingIdentity" names the identity: changing it would
 * delete and recreate it, and sending would stop until DNS verified it again.
 */
export const SendingIdentity = Effect.gen(function* () {
  return yield* SES.EmailIdentity("SendingIdentity", {
    emailIdentity: yield* SendingDomain,
    dkimSigningKeyLength: "RSA_2048_BIT",
    mailFromDomain: yield* MailFromDomain,
  });
});
