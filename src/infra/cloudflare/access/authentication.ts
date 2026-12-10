import * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Config, Effect, Layer, Schema } from "effect";
import { SecureRandom, Signature } from "effect/crypto";
import { FetchHttpClient } from "effect/http";
import { Jwks, Jwt } from "effect/jose";

import { Authentication, Unauthenticated } from "#/services/authentication";

/** The header Access puts its signed token in, on every request it lets through. */
export const accessTokenHeader = "cf-access-jwt-assertion";

/** The audience a local Worker's requests arrive with, where there is no Access application to name one. */
export const localAudience = "toth-local";

/**
 * `Authentication` behind Cloudflare Access: a request is admitted when it
 * carries an unexpired token the team signed for the Access application that
 * let it through. Only Cloudflare's edge says which application that was
 * (`ctx.access`), so a request that reached the Worker some other way has none.
 *
 * The team is `CLOUDFLARE_ACCESS_TEAM_DOMAIN` (e.g. `acme.cloudflareaccess.com`),
 * which publishes the keys it signs with. `CLOUDFLARE_ACCESS_LOCAL_KEYS`
 * replaces them with a key set of its own, for a local Worker with no Access
 * in front of it: whoever holds its private keys signs the tokens.
 */
export const AuthenticationAccess = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const issuer = `https://${yield* Config.String("CLOUDFLARE_ACCESS_TEAM_DOMAIN")}`;
    const localKeys = yield* Config.schema(
      Schema.fromJsonString(Jwks.KeySet),
      "CLOUDFLARE_ACCESS_LOCAL_KEYS",
    ).pipe(Config.withDefault(null));
    const jwks =
      localKeys === null
        ? yield* Jwks.makeRemote({ url: `${issuer}/cdn-cgi/access/certs` }).pipe(Effect.orDie)
        : yield* Jwks.makeLocal(localKeys);
    const signature = yield* Signature.Signature;

    return Authentication.of({
      authenticate: Effect.fnUntraced(function* (request) {
        const access = yield* Cloudflare.Access.Context.pipe(
          Effect.provide(RuntimeContext.phantom),
        );
        if (access === undefined) {
          return yield* new Unauthenticated({
            message: "The request has no Access context (ctx.access)",
          });
        }
        const token = request.headers[accessTokenHeader];
        if (token === undefined) {
          return yield* new Unauthenticated({ message: `The request has no ${accessTokenHeader}` });
        }
        yield* Jwt.verifyWithKeySet(Jwt.RegisteredClaims, token, {
          issuer,
          audience: access.aud,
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
    // Access's keys come from the team's own URL: a redirect elsewhere is refused unfollowed.
    FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
    ),
  ]),
);
