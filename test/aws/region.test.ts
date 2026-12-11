import { AWSEnvironment } from "@alchemy.run/aws";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

import { StackRegion } from "#/infra/aws/region";

const deployingTo = (region: string) =>
  Effect.provideService(
    AWSEnvironment,
    Effect.succeed({ accountId: "123456789012", region, credentials: Effect.never }),
  );

describe("StackRegion", () => {
  it.effect("should accept a region where SES receives mail and Aurora DSQL runs", () =>
    Effect.gen(function* () {
      expect(yield* StackRegion.pipe(deployingTo("eu-west-1"))).toBe("eu-west-1");
    }),
  );

  it.effect("should refuse a region missing SES receiving or Aurora DSQL, naming it", () =>
    Effect.gen(function* () {
      // SES receives mail in us-west-1, where DSQL does not run; DSQL runs in eu-south-2, where SES receives none.
      for (const region of ["us-west-1", "eu-south-2"]) {
        const exit = yield* StackRegion.pipe(deployingTo(region), Effect.exit);

        expect(Exit.isFailure(exit)).toBe(true);
        expect(String(exit)).toContain(`cannot deploy to ${region}`);
      }
    }),
  );
});
