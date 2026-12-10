import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit } from "effect";
import type { Config } from "effect";

import { MailZone, SendingDomain } from "#/infra/cloudflare/email/domains";

describe.each([
  ["CLOUDFLARE_EMAIL_ZONE", MailZone],
  ["CLOUDFLARE_EMAIL_SENDING_DOMAIN", SendingDomain],
] as const)("%s", (key, setting: Config.Config<string>) => {
  const domainFrom = (value: string) =>
    Effect.gen(function* () {
      return yield* setting;
    }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ [key]: value }))));

  it.effect("should read the domain, lower-cased", () =>
    Effect.gen(function* () {
      const domain = yield* domainFrom("Mail.Example.COM");

      expect(domain).toBe("mail.example.com");
    }),
  );

  // Email Routing takes a zone id too, but inboxes on one would bounce every message.
  it.effect("should refuse a zone id", () =>
    Effect.gen(function* () {
      const exit = yield* domainFrom("023e105f4ecef8ad9ca31a8372d0c353").pipe(Effect.exit);

      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});
