import { AWSEnvironment } from "@alchemy.run/aws";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { deployingToFloci } from "#/infra/aws/stack-settings";

const inAccount = (accountId: string) =>
  Effect.provideService(
    AWSEnvironment,
    Effect.succeed({ accountId, region: "us-east-1", credentials: Effect.never }),
  );

// What it decides is what keeps floci's local keys and logged bounces off a real account.
describe("deployingToFloci", () => {
  it.effect("should be true for a deploy to floci's account", () =>
    Effect.gen(function* () {
      expect(yield* deployingToFloci.pipe(inAccount("000000000000"))).toBe(true);
    }),
  );

  it.effect("should be false for a deploy to a real account", () =>
    Effect.gen(function* () {
      expect(yield* deployingToFloci.pipe(inAccount("123456789012"))).toBe(false);
    }),
  );

  it.effect("should be false inside the deployed Lambda, which has no AWS environment", () =>
    Effect.gen(function* () {
      expect(yield* deployingToFloci).toBe(false);
    }),
  );
});
