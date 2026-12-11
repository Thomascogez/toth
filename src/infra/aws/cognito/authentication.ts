import * as Output from "alchemy/Output";
import type { Scope } from "effect";
import { Config, Effect, Layer, Schema } from "effect";
import { SecureRandom, Signature } from "effect/crypto";
import type { HttpClient } from "effect/http";
import { FetchHttpClient } from "effect/http";
import { Jwks, Jwt } from "effect/jose";

import { deployingToFloci, readFromStack } from "#/infra/aws/stack-settings";
import { Authentication, Unauthenticated } from "#/services/authentication";
import { ServiceClients } from "./clients";
import { mcpScope, UserPoolIssuer } from "./user-pool";

interface CognitoLambdaEnv {
  AWS_COGNITO_ISSUER: Output.Output<string>;
  AWS_COGNITO_CLIENT_IDS: Output.Output<string>;
  AWS_COGNITO_LOCAL_KEYS?: string;
}

/**
 * What the Lambda checks tokens against, in its environment: the pool's
 * issuer and the ids of the clients the stack lists. Floci's Cognito signs no
 * token a Lambda can check, so a deploy to floci passes on the key set
 * `AWS_COGNITO_LOCAL_KEYS` names instead, whose private keys sign the tokens;
 * a deploy to a real account never does.
 */
export const CognitoEnv = Effect.gen(function* () {
  const { clientIds } = yield* ServiceClients;
  const env: CognitoLambdaEnv = {
    AWS_COGNITO_ISSUER: yield* UserPoolIssuer,
    AWS_COGNITO_CLIENT_IDS: Output.all(...clientIds).pipe(Output.map((ids) => ids.join(","))),
  };
  const localKeys = yield* Config.String("AWS_COGNITO_LOCAL_KEYS").pipe(Config.withDefault(""));
  if (localKeys !== "" && (yield* deployingToFloci)) {
    env.AWS_COGNITO_LOCAL_KEYS = localKeys;
  }
  return env;
}).pipe(Effect.orDie);

/** `CognitoEnv`, as the Lambda reads it. */
const CognitoSettings = Config.all({
  issuer: Config.String("AWS_COGNITO_ISSUER"),
  clientIds: Config.String("AWS_COGNITO_CLIENT_IDS").pipe(
    Config.withDefault(""),
    Config.map((listed) =>
      listed
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id !== ""),
    ),
  ),
  localKeys: Config.schema(Schema.fromJsonString(Jwks.KeySet), "AWS_COGNITO_LOCAL_KEYS").pipe(
    Config.withDefault(null),
  ),
});

/**
 * What makes a Cognito token one for the MCP tools. A pool signs ID tokens
 * with the same keys, so the token must say it is an access token, and
 * carry `toth/mcp` among its space-separated scopes. Its `client_id` must be
 * one of `clientIds`, the app clients the stack lists: a token of a client
 * the stack deleted stays signed and unexpired for up to 24 hours, so only
 * this check ends it.
 */
const mcpAccessClaims = (clientIds: ReadonlyArray<string>) =>
  Schema.Struct({
    token_use: Schema.Literal("access"),
    scope: Schema.String.check(
      Schema.makeFilter(
        (scope: string) => scope.split(" ").includes(mcpScope) || `Expected the ${mcpScope} scope`,
      ),
    ),
    client_id: Schema.String.check(
      Schema.makeFilter(
        (clientId: string) => clientIds.includes(clientId) || "Expected a client the stack lists",
      ),
    ),
  });

const bearerToken = (authorization: string | undefined) =>
  /^Bearer +(?<token>\S+)$/iu.exec(authorization ?? "")?.groups?.["token"];

/**
 * `Authentication` with Cognito: a request is admitted when it carries an
 * unexpired access token for the MCP tools that the pool signed. Cognito
 * access tokens name no audience, so none is checked. The pool publishes the
 * keys it signs with under its issuer's `/.well-known/jwks.json`.
 */
export const AuthenticationCognito = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const settings = yield* readFromStack(CognitoSettings);
    const services = yield* Effect.context<HttpClient.HttpClient | Scope.Scope>();
    const signature = yield* Signature.Signature;

    const userPool = yield* Effect.cached(
      Effect.gen(function* () {
        const { issuer, clientIds, localKeys } = yield* settings;
        const jwks =
          localKeys === null
            ? yield* Jwks.makeRemote({ url: `${issuer}/.well-known/jwks.json` })
            : yield* Jwks.makeLocal(localKeys);
        return { issuer, jwks, claims: mcpAccessClaims(clientIds) };
      }).pipe(Effect.provideContext(services), Effect.orDie),
    );

    return Authentication.of({
      authenticate: Effect.fnUntraced(function* (request) {
        const token = bearerToken(request.headers["authorization"]);
        if (token === undefined) {
          return yield* new Unauthenticated({
            message: "The request has no Authorization: Bearer token",
          });
        }
        const { issuer, jwks, claims } = yield* userPool;
        yield* Jwt.verifyWithKeySet(claims, token, {
          issuer,
          algorithms: ["RS256"],
          requiredClaims: ["exp"],
        }).pipe(
          Effect.provideService(Jwks.Jwks, jwks),
          Effect.provideService(Signature.Signature, signature),
          Effect.mapError((cause) => new Unauthenticated({ message: cause.message, cause })),
        );
      }),
    });
  }),
).pipe(
  Layer.provide([
    Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto)),
    // The pool's keys come from Cognito's own URL: a redirect elsewhere is refused unfollowed.
    FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
    ),
  ]),
);
