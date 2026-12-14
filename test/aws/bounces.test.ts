import * as SES from "@alchemy.run/aws/SES";
import type { SendBounceRequest } from "@distilled.cloud/aws/ses";
import { MessageRejected } from "@distilled.cloud/aws/ses";
import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Layer, Logger } from "effect";

import { makeBouncesSes } from "#/infra/aws/ses/bounces";
import { RecipientRejected } from "#/ingest/ingest-mail";

const rejected = [
  new RecipientRejected({ recipient: "nobody@example.com", reason: "No inbox has this address" }),
  new RecipientRejected({ recipient: "bad@elsewhere.org", reason: "Not a domain inboxes are on" }),
];

/** Settings whose mail zone and sending domain differ, so a test sees which one a bounce comes from. */
const settings = (more: Record<string, string> = {}) =>
  ConfigProvider.layer(
    ConfigProvider.fromUnknown({
      AWS_EMAIL_ZONE: "example.com",
      AWS_EMAIL_SENDING_DOMAIN: "mail.example.com",
      ...more,
    }),
  );

const bouncesWith = (options: { readonly refuse?: boolean; readonly local?: boolean } = {}) => {
  const sent: Array<SendBounceRequest> = [];
  const logged: Array<unknown> = [];
  const sendBounce = Layer.succeed(SES.SendBounce, () =>
    Effect.succeed((request: SendBounceRequest) =>
      options.refuse === true
        ? Effect.fail(new MessageRejected({ message: "The identity is not verified" }))
        : Effect.sync(() => {
            sent.push(request);
            return { MessageId: "bounce-1" };
          }),
    ),
  );
  const bounces = makeBouncesSes.pipe(
    Effect.provide(sendBounce),
    Effect.provide(settings(options.local === true ? { AWS_SES_LOG_BOUNCES: "true" } : {})),
  );
  const logger = Logger.layer([
    Logger.make((log) => {
      logged.push(log.message);
    }),
  ]);
  return { bounces, sent, logged, logger };
};

describe("BouncesSes", () => {
  it.effect(
    "should bounce a message's rejected recipients as nonexistent, from mailer-daemon at the sending domain",
    () =>
      Effect.gen(function* () {
        const { bounces, sent } = bouncesWith();

        yield* (yield* bounces).bounce("ses-1", rejected);

        expect(sent).toMatchObject([
          {
            OriginalMessageId: "ses-1",
            BounceSender: "mailer-daemon@mail.example.com",
            BouncedRecipientInfoList: [
              { Recipient: "nobody@example.com", BounceType: "DoesNotExist" },
              { Recipient: "bad@elsewhere.org", BounceType: "DoesNotExist" },
            ],
          },
        ]);
        expect(sent[0]?.Explanation).toContain("No inbox has this address");
        expect(sent[0]?.Explanation).toContain("Not a domain inboxes are on");
      }),
  );

  it.effect("should die when SES refuses the bounce, so the invocation fails and is retried", () =>
    Effect.gen(function* () {
      const { bounces } = bouncesWith({ refuse: true });

      const exit = yield* Effect.exit((yield* bounces).bounce("ses-1", rejected));

      expect(Exit.hasDies(exit)).toBe(true);
    }),
  );

  it.effect("should log the bounce instead of sending it when deployed to floci", () =>
    Effect.gen(function* () {
      const { bounces, sent, logged, logger } = bouncesWith({ local: true });

      yield* (yield* bounces).bounce("ses-1", rejected).pipe(Effect.provide(logger));

      expect(sent).toEqual([]);
      expect(logged.flat()).toContainEqual(expect.objectContaining({ OriginalMessageId: "ses-1" }));
    }),
  );
});
