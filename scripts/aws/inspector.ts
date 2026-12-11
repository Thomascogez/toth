/**
 * Opens the MCP Inspector on the stack `vp run dev:aws` deployed to floci.
 * Floci's Cognito signs no token a Lambda can check, so this signs one for the
 * next hour as the pool's first client, with the local signing key the stack
 * trusts through `AWS_COGNITO_LOCAL_KEYS`.
 *
 *     vp run inspector:aws
 *     vp run inspector:aws --cli --method tools/list
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { SecureRandom, Signature } from "effect/crypto";

import { mcpPath } from "#/mcp/server";
import { cognitoBearer } from "#test/aws/local-cognito";
import { openInspector } from "../inspector";
import { localSigningKey } from "../local-signing-key";
import { devStack, devStackClients } from "./dev-stack";

const program = Effect.gen(function* () {
  const { functionUrl, setting } = yield* devStack;
  const issuer = setting("AWS_COGNITO_ISSUER");
  const [clientId] = (setting("AWS_COGNITO_CLIENT_IDS") ?? "").split(",");
  if (issuer === undefined || clientId === undefined || clientId === "") {
    return yield* Effect.die(
      new Error("The stack has no service client: name one in AWS_COGNITO_CLIENTS"),
    );
  }
  const headers = yield* cognitoBearer(yield* localSigningKey, {
    iss: issuer,
    client_id: clientId,
  });
  yield* openInspector(new URL(mcpPath, functionUrl).href, headers);
});

NodeRuntime.runMain(
  program.pipe(
    Effect.provide(devStackClients),
    Effect.provide(Signature.layerWebCrypto),
    Effect.provide(SecureRandom.layerWebCrypto),
    Effect.provide(NodeServices.layer),
  ),
);
