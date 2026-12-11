import * as AWS from "@alchemy.run/aws";
import * as Test from "@alchemy.run/test/Vitest";
import { ConfigProvider, Effect } from "effect";
import { HttpClient } from "effect/http";

import type { Deployment, Target } from "#test/support/deployment";
import { mcpClient } from "#test/support/mcp";
import { localDelivery } from "./delivery";
import { verifyInboxAddresses, warmUp } from "./floci";
import { makeLocalCognito } from "./local-cognito";
import { Stack } from "./stack";

const mailDomain = "example.com";
const sendingDomain = "mail.example.com";

/** The local stack's settings, whatever the developer's `.env` names. */
const settings = ConfigProvider.layerAdd(
  ConfigProvider.fromUnknown({
    AWS_REGION: "us-east-1",
    AWS_COGNITO_CLIENTS: "ci",
    AWS_EMAIL_ZONE: mailDomain,
    AWS_EMAIL_SENDING_DOMAIN: sendingDomain,
  }),
  { asPrimary: true },
);

/**
 * Runs the stack (`./stack`) in floci for the calling test file, with a
 * stand-in for Cognito (`./local-cognito`) signing its clients' tokens, and
 * delivers mail as SES would (`./delivery`). Call it once, at the top of the
 * file: it registers the deploy as the file's `beforeAll`.
 */
export const setupLocalFunction = (): Target & {
  readonly lambda: Effect.Effect<{ readonly functionName: string; readonly inboundBucket: string }>;
} => {
  const { test, beforeAll, deploy } = Test.make({ providers: AWS.providers(), dev: true });
  const stack = beforeAll(
    Effect.gen(function* () {
      const cognito = yield* makeLocalCognito;
      const { url, functionName, inboundBucket, issuer, clientIds } = yield* deploy(Stack).pipe(
        Effect.provide(cognito.config),
        Effect.provide(settings),
      );
      const endpoint = new URL(url);
      yield* warmUp(endpoint);
      // The Lambda admits the stack's clients only: the tokens name the first.
      const [clientId] = clientIds;
      if (clientId === undefined) {
        return yield* Effect.die(new Error("The stack created no Cognito client"));
      }
      return { endpoint, functionName, inboundBucket, issuer, clientId, cognito };
    }),
    // A machine's first run pulls floci's images: the cluster's, then the Lambda runtime's.
    { timeout: 300_000 },
  );

  const connect = Effect.gen(function* () {
    const { endpoint, functionName, inboundBucket, issuer, clientId, cognito } = yield* stack;
    const tokens = yield* cognito.tokensFor(issuer, clientId);
    const deployment: Deployment = {
      client: yield* mcpClient(
        endpoint,
        tokens.signedIn,
        verifyInboxAddresses(sendingDomain, yield* HttpClient.HttpClient),
      ),
      endpoint,
      wrongToken: tokens.wrongToken,
      deliver: yield* localDelivery(functionName, inboundBucket),
      mailDomain,
      sendingDomain,
    };
    return deployment;
  });

  return {
    lambda: Effect.map(stack, ({ functionName, inboundBucket }) => ({
      functionName,
      inboundBucket,
    })),
    // Each call reaches the Lambda through floci's Docker containers, slower than workerd's
    // in-process calls: storing 101 messages, as one case does, takes some 12 seconds.
    test: (testName, effect) => {
      test(testName, effect, { timeout: 60_000 });
    },
    connect,
  };
};
