import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { SecureRandom, Signature } from "effect/crypto";
import { HttpServerRequest } from "effect/http";
import { Jwk } from "effect/jose";

import { AuthenticationCognito } from "#/infra/aws/cognito/authentication";
import { Authentication, Unauthenticated } from "#/services/authentication";
import { cognitoBearer } from "./local-cognito";

const issuer = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_test";

const WebCrypto = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

const bearer = (keyPair: Jwk.KeyPair, claims: Partial<Parameters<typeof cognitoBearer>[1]> = {}) =>
  cognitoBearer(keyPair, { iss: issuer, client_id: "program", ...claims });

/** A pool's signing key, which the adapter trusts. */
const poolKeyPair = Jwk.generateKeyPair({ algorithm: "RS256", kid: "pool" });

const withAuthentication = <A, E>(
  trusted: Jwk.KeyPair,
  use: (authentication: Authentication["Service"]) => Effect.Effect<A, E>,
  clientIds = "program,another",
) =>
  Effect.flatMap(Effect.service(Authentication), use).pipe(
    Effect.provide(
      AuthenticationCognito.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              AWS_COGNITO_ISSUER: issuer,
              AWS_COGNITO_CLIENT_IDS: clientIds,
              AWS_COGNITO_LOCAL_KEYS: JSON.stringify({ keys: [trusted.publicKey] }),
            }),
          ),
        ),
      ),
    ),
  );

const requestWith = (headers: Readonly<Record<string, string>>) =>
  HttpServerRequest.fromWeb(new Request("https://toth.test/mcp", { method: "POST", headers }));

const refusalOf = (
  trusted: Jwk.KeyPair,
  headers: Readonly<Record<string, string>>,
  clientIds?: string,
) =>
  withAuthentication(
    trusted,
    (authentication) => authentication.authenticate(requestWith(headers)).pipe(Effect.flip),
    clientIds,
  );

describe("AuthenticationCognito", () => {
  it.live("should admit an unexpired access token with the toth/mcp scope", () =>
    Effect.gen(function* () {
      const trusted = yield* poolKeyPair;
      const headers = yield* bearer(trusted, { scope: "toth/mcp other/x" });

      yield* withAuthentication(trusted, (authentication) =>
        authentication.authenticate(requestWith(headers)),
      );
    }).pipe(Effect.provide(WebCrypto)),
  );

  it.live("should refuse an ID token", () =>
    Effect.gen(function* () {
      const trusted = yield* poolKeyPair;
      const headers = yield* bearer(trusted, { token_use: "id" });

      const refusal = yield* refusalOf(trusted, headers);

      expect(refusal).toBeInstanceOf(Unauthenticated);
    }).pipe(Effect.provide(WebCrypto)),
  );

  it.live("should refuse an access token without the toth/mcp scope", () =>
    Effect.gen(function* () {
      const trusted = yield* poolKeyPair;
      const headers = yield* bearer(trusted, { scope: "other/x" });

      const refusal = yield* refusalOf(trusted, headers);

      expect(refusal).toBeInstanceOf(Unauthenticated);
    }).pipe(Effect.provide(WebCrypto)),
  );

  it.live("should refuse a token from another user pool", () =>
    Effect.gen(function* () {
      const trusted = yield* poolKeyPair;
      const headers = yield* bearer(trusted, {
        iss: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_other",
      });

      const refusal = yield* refusalOf(trusted, headers);

      expect(refusal).toBeInstanceOf(Unauthenticated);
    }).pipe(Effect.provide(WebCrypto)),
  );

  it.live("should refuse an expired token", () =>
    Effect.gen(function* () {
      const trusted = yield* poolKeyPair;
      const anHourAgo = Math.floor(Date.now() / 1000) - 3600;
      const headers = yield* bearer(trusted, { iat: anHourAgo - 3600, exp: anHourAgo });

      const refusal = yield* refusalOf(trusted, headers);

      expect(refusal).toBeInstanceOf(Unauthenticated);
    }).pipe(Effect.provide(WebCrypto)),
  );

  it.live("should refuse a token from a client the stack does not list", () =>
    Effect.gen(function* () {
      const trusted = yield* poolKeyPair;
      const headers = yield* bearer(trusted, { client_id: "removed" });

      const refusal = yield* refusalOf(trusted, headers);

      expect(refusal).toBeInstanceOf(Unauthenticated);
    }).pipe(Effect.provide(WebCrypto)),
  );

  it.live("should refuse every token when the stack lists no client", () =>
    Effect.gen(function* () {
      const trusted = yield* poolKeyPair;
      const headers = yield* bearer(trusted);

      expect(yield* refusalOf(trusted, headers, "")).toBeInstanceOf(Unauthenticated);
      expect(yield* refusalOf(trusted, headers, " , ")).toBeInstanceOf(Unauthenticated);
    }).pipe(Effect.provide(WebCrypto)),
  );
});
