import * as Lambda from "@distilled.cloud/aws/lambda";
import * as Region from "@distilled.cloud/aws/Region";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";

import { flociClients } from "#test/aws/floci";

/** Floci's AWS clients, in the one region Alchemy deploys to floci, whatever `AWS_REGION` says. */
export const devStackClients = Layer.mergeAll(
  flociClients,
  Region.of("us-east-1"),
  FetchHttpClient.layer,
);

/**
 * The stack `vp run dev:aws` deployed to floci: its Lambda, found by name,
 * and the settings the stack gave it.
 */
export const devStack = Effect.gen(function* () {
  const { Functions = [] } = yield* Lambda.listFunctions({});
  const functionName = Functions.map((fn) => fn.FunctionName ?? "").find((candidate) =>
    candidate.startsWith("Toth-Api-"),
  );
  if (functionName === undefined) {
    return yield* Effect.die(new Error("No stack of vp run dev:aws on floci: run it first"));
  }
  const { FunctionUrl } = yield* Lambda.getFunctionUrlConfig({ FunctionName: functionName });
  const { Environment } = yield* Lambda.getFunctionConfiguration({ FunctionName: functionName });
  const setting = (key: string) => {
    const value = Environment?.Variables?.[key];
    return Redacted.isRedacted(value) ? Redacted.value(value) : value;
  };
  return { functionName, functionUrl: FunctionUrl, setting };
});
