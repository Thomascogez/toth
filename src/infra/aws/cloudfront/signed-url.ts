import { Effect, Layer } from "effect";
import { Digest, KeyFormat, SecureRandom, Signature } from "effect/crypto";
import { Base64 } from "effect/encoding";

/** How CloudFront verifies a signed URL: RSASSA-PKCS1-v1_5 with SHA-1, under a 2048-bit key. */
const rsaSha1 = Signature.rsaPkcs1v15({ hash: Digest.sha1, modulusLength: 2048 });

const WebCrypto = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

/** Base64 as CloudFront writes it in URLs: `+`, `=` and `/` become `-`, `_` and `~`. */
const cloudFrontBase64 = (bytes: Uint8Array) =>
  Base64.encode(bytes).replaceAll("+", "-").replaceAll("=", "_").replaceAll("/", "~");

/**
 * A URL serving `key` from the CloudFront distribution at `domain` until
 * `expiresAt`, in seconds since the epoch. It is signed with a canned policy,
 * as CloudFront documents it: the policy names the URL and its expiry, and is
 * signed, byte for byte as written here, by the private key whose public half
 * the distribution trusts under `keyPairId`. The URL carries the expiry, the
 * signature and that id, not the policy, which CloudFront rebuilds from them.
 */
export const signedUrl = Effect.fn("signedUrl")(
  function* ({
    domain,
    key,
    keyPairId,
    privateKeyPem,
    expiresAt,
  }: {
    readonly domain: string;
    readonly key: string;
    readonly keyPairId: string;
    readonly privateKeyPem: string;
    readonly expiresAt: number;
  }) {
    const resource = `https://${domain}/${key}`;
    const policy = JSON.stringify({
      Statement: [
        { Resource: resource, Condition: { DateLessThan: { "AWS:EpochTime": expiresAt } } },
      ],
    });
    const privateKey = yield* KeyFormat.decodePrivate(
      KeyFormat.pem(KeyFormat.pkcs8),
      rsaSha1,
      privateKeyPem,
    );
    const signature = yield* Signature.Signature;
    const signed = yield* signature.sign(privateKey, new TextEncoder().encode(policy));
    // Written out rather than through URLSearchParams, which would escape the signature's `~`.
    return `${resource}?Expires=${expiresAt}&Signature=${cloudFrontBase64(signed)}&Key-Pair-Id=${keyPairId}`;
  },
  Effect.provide(WebCrypto),
  Effect.orDie,
);
