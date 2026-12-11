import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect } from "effect";

import { CognitoClients } from "#/infra/aws/cognito/clients";

const settings = (values: Record<string, string>) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(values)));

describe("CognitoClients", () => {
  it.effect("should read service client names, ignoring blanks", () =>
    Effect.gen(function* () {
      expect(yield* CognitoClients).toEqual(["ci", "laptop"]);
    }).pipe(settings({ AWS_COGNITO_CLIENTS: " ci, laptop ,," })),
  );

  it.effect("should read no client names when the setting is absent", () =>
    Effect.gen(function* () {
      expect(yield* CognitoClients).toEqual([]);
    }).pipe(settings({})),
  );
});
