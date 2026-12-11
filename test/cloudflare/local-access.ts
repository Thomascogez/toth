import { ConfigProvider, Effect, Layer, Redacted } from "effect";
import { SecureRandom, Signature } from "effect/crypto";
import { Jwk, Jwt } from "effect/jose";

import { accessTokenHeader, localAudience } from "#/infra/cloudflare/access/authentication";

const teamDomain = "toth.test";

const WebCrypto = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

/**
 * Headers carrying a token like the one the Access team at `teamDomain` signs
 * for a request it lets through to a local Worker, valid for an hour.
 */
export const accessHeaders = (keyPair: Jwk.KeyPair, team: string) =>
  Effect.gen(function* () {
    const key = yield* Jwk.importPrivate(keyPair.privateKey, "RS256");
    const now = Math.floor(Date.now() / 1000);
    const token = yield* Jwt.sign(
      Jwt.RegisteredClaims,
      {
        iss: `https://${team}`,
        aud: localAudience,
        sub: "toth-test",
        iat: now,
        exp: now + 3600,
      },
      key,
    );
    return { [accessTokenHeader]: Redacted.value(token) };
  });

/**
 * Stands in for Access in front of a local Worker, from a fresh key pair.
 * Deploying with `config` makes the Worker trust its public key as the
 * team's; `signedIn` carries a token it signed, as Access would send.
 * `wrongToken` carries one signed the same way by a key of the same id the
 * Worker does not trust.
 */
export const makeLocalAccess = Effect.gen(function* () {
  const trusted = yield* Jwk.generateKeyPair({ algorithm: "RS256", kid: "local" });
  const untrusted = yield* Jwk.generateKeyPair({ algorithm: "RS256", kid: "local" });
  return {
    config: ConfigProvider.layerAdd(
      ConfigProvider.fromUnknown({
        CLOUDFLARE_ACCESS_TEAM_DOMAIN: teamDomain,
        CLOUDFLARE_ACCESS_LOCAL_KEYS: JSON.stringify({ keys: [trusted.publicKey] }),
      }),
      { asPrimary: true },
    ),
    signedIn: yield* accessHeaders(trusted, teamDomain),
    wrongToken: yield* accessHeaders(untrusted, teamDomain),
  };
}).pipe(Effect.provide(WebCrypto));
