import { ConfigProvider, Effect, Layer, Redacted, Schema } from "effect";
import { SecureRandom, Signature } from "effect/crypto";
import { Jwk, Jwt } from "effect/jose";

import { mcpScope } from "#/infra/aws/cognito/user-pool";

const WebCrypto = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

/** The claims of a Cognito access token issued to a program by the client credentials flow. */
const CognitoClaims = Schema.Struct({
  iss: Schema.String,
  sub: Schema.String,
  client_id: Schema.String,
  token_use: Schema.String,
  scope: Schema.optionalKey(Schema.String),
  iat: Schema.Number,
  exp: Schema.Number,
});

export const cognitoBearer = (
  keyPair: Jwk.KeyPair,
  claims: Pick<typeof CognitoClaims.Type, "iss" | "client_id"> & Partial<typeof CognitoClaims.Type>,
) =>
  Effect.gen(function* () {
    const key = yield* Jwk.importPrivate(keyPair.privateKey, "RS256");
    const now = Math.floor(Date.now() / 1000);
    const token = yield* Jwt.sign(
      CognitoClaims,
      {
        sub: "program",
        token_use: "access",
        scope: mcpScope,
        iat: now,
        exp: now + 3600,
        ...claims,
      },
      key,
    );
    return { authorization: `Bearer ${Redacted.value(token)}` } as const;
  });

/**
 * Stands in for Cognito in front of a local Lambda, from a fresh key pair.
 * Deploying with `config` makes the Lambda trust its public key as the user
 * pool's. Once the pool's issuer and the id of one of the stack's clients are
 * known, `tokensFor` gives `signedIn`, carrying an access token it signed as
 * the pool would, and `wrongToken`, carrying one signed the same way by a key
 * of the same id the Lambda does not trust.
 */
export const makeLocalCognito = Effect.gen(function* () {
  const trusted = yield* Jwk.generateKeyPair({ algorithm: "RS256", kid: "local" });
  const untrusted = yield* Jwk.generateKeyPair({ algorithm: "RS256", kid: "local" });
  return {
    config: ConfigProvider.layerAdd(
      ConfigProvider.fromUnknown({
        AWS_COGNITO_LOCAL_KEYS: JSON.stringify({ keys: [trusted.publicKey] }),
      }),
      { asPrimary: true },
    ),
    tokensFor: (
      issuer: string,
      clientId: string,
    ): Effect.Effect<{
      readonly signedIn: Readonly<Record<string, string>>;
      readonly wrongToken: Readonly<Record<string, string>>;
    }> =>
      Effect.all({
        signedIn: cognitoBearer(trusted, { iss: issuer, client_id: clientId }),
        wrongToken: cognitoBearer(untrusted, { iss: issuer, client_id: clientId }),
      }).pipe(Effect.provide(WebCrypto), Effect.orDie),
  };
}).pipe(Effect.provide(WebCrypto));
