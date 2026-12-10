import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Layer } from "effect";

import { MailDomainEmailRouting } from "#/infra/cloudflare/email/mail-domain";
import { MailDomain } from "#/services/mail-domain";

/** The mail domain the Worker would serve with `zone` as `CLOUDFLARE_EMAIL_ZONE`. */
const mailDomainFor = (zone: string) =>
  Effect.gen(function* () {
    return yield* MailDomain;
  }).pipe(
    Effect.provide(
      MailDomainEmailRouting.pipe(
        Layer.provide(
          ConfigProvider.layer(ConfigProvider.fromUnknown({ CLOUDFLARE_EMAIL_ZONE: zone })),
        ),
      ),
    ),
  );

describe("CLOUDFLARE_EMAIL_ZONE", () => {
  it.effect("should give inboxes the zone's domain, lower-cased", () =>
    Effect.gen(function* () {
      const { domain } = yield* mailDomainFor("Example.COM");

      expect(domain).toBe("example.com");
    }),
  );

  // Alchemy's Email Routing accepts a zone id, but inboxes on one would bounce every message.
  it.effect("should refuse a zone id, so the Worker fails to start", () =>
    Effect.gen(function* () {
      const exit = yield* mailDomainFor("023e105f4ecef8ad9ca31a8372d0c353").pipe(Effect.exit);

      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});
