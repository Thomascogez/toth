import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit } from "effect";

import { MailZone } from "#/infra/aws/ses/domains";

const zoneFrom = (zone: string) =>
  MailZone.parse(ConfigProvider.fromUnknown({ AWS_EMAIL_ZONE: zone }));

describe("MailZone", () => {
  it.effect("should read a domain name", () =>
    Effect.gen(function* () {
      expect(yield* zoneFrom("agents.example.com")).toBe("agents.example.com");
    }),
  );

  it.effect("should refuse a hosted zone's id and a name with a trailing dot", () =>
    Effect.gen(function* () {
      for (const zone of ["Z0123456789ABC", "agents.example.com."]) {
        expect(Exit.isFailure(yield* zoneFrom(zone).pipe(Effect.exit))).toBe(true);
      }
    }),
  );
});
