import { Effect, Layer } from "effect";

import { MailDomain } from "#/services/mail-domain";
import { MailZone } from "./domains";

/** Read when the Lambda starts, so Alchemy binds the setting into the Lambda. */
export const MailDomainSes = Layer.effect(
  MailDomain,
  Effect.gen(function* () {
    return MailDomain.of({ domain: yield* MailZone });
  }),
);
