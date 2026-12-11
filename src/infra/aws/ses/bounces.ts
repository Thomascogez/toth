import * as SES from "@alchemy.run/aws/SES";
import { Config, Effect, Layer } from "effect";

import { deployingToFloci, readFromStack } from "#/infra/aws/stack-settings";
import { SendingDomain } from "./domains";
import { Bounces } from "./receipt-services";

/**
 * What the Lambda bounces with, in its environment: a deploy to floci makes
 * it log each bounce instead, since floci sends none for a message it did
 * not receive itself, which the harness's never are.
 */
export const BouncesEnv = Effect.map(deployingToFloci, (local) => ({
  AWS_SES_LOG_BOUNCES: String(local),
}));

/**
 * SES only sends a bounce from a verified identity, and the sending domain is
 * the one the stack verifies. A bounce SES refuses dies, failing the
 * invocation, which Lambda retries.
 */
export const makeBouncesSes = Effect.gen(function* () {
  const sendingDomain = yield* SendingDomain;
  const logOnly = yield* readFromStack(
    Config.Boolean("AWS_SES_LOG_BOUNCES").pipe(Config.withDefault(false)),
  );
  const sendBounce = yield* SES.SendBounce();

  return Bounces.of({
    bounce: (sesMessageId, rejected) =>
      Effect.gen(function* () {
        const request = {
          OriginalMessageId: sesMessageId,
          BounceSender: `mailer-daemon@${sendingDomain}`,
          Explanation: rejected.map(({ reason }) => reason).join("\n"),
          BouncedRecipientInfoList: rejected.map(({ recipient }) => ({
            Recipient: recipient,
            BounceType: "DoesNotExist" as const,
          })),
        };
        if (yield* logOnly) {
          return yield* Effect.logInfo("On floci, the bounce is logged, not sent", request);
        }
        yield* sendBounce(request).pipe(Effect.orDie);
      }),
  });
});

export const BouncesSes = Layer.effect(Bounces, makeBouncesSes).pipe(
  Layer.provide(SES.SendBounceHttp),
);
