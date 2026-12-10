import { Effect, Layer } from "effect";

import { MailDomain } from "#/services/mail-domain";
import { MailZone } from "./domains";

/** Read when the Worker starts, so Alchemy binds the setting into the Worker. */
export const MailDomainEmailRouting = Layer.effect(
  MailDomain,
  Effect.gen(function* () {
    return MailDomain.of({ domain: yield* MailZone });
  }),
);
