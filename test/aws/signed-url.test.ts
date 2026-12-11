import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Result } from "effect";
import { Digest, KeyFormat, SecureRandom, Signature } from "effect/crypto";
import { Base64 } from "effect/encoding";

import { signedUrl } from "#/infra/aws/cloudfront/signed-url";

const WebCrypto = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

/** The keys CloudFront verifies signed URLs with: RSA, 2048 bits, signing with SHA-1. */
const rsaSha1 = Signature.rsaPkcs1v15({ hash: Digest.sha1, modulusLength: 2048 });

const now = 1_765_324_800;

const keyPairId = "K2JCJMDEHXQW5F";

/** A fresh key pair, its private key in PEM PKCS#8, as Alchemy's `KeyPair` holds it. */
const keyPair = Effect.gen(function* () {
  const signature = yield* Signature.Signature;
  const { privateKey, publicKey } = yield* signature.generateKeyPair(rsaSha1);
  const privateKeyPem = yield* KeyFormat.encode(KeyFormat.pem(KeyFormat.pkcs8), privateKey);
  return { publicKey, privateKeyPem };
});

/** The `Signature` parameter of `url` as it was written, before any percent-decoding. */
const rawSignature = (url: string) => /[?&]Signature=(?<value>[^&]*)/u.exec(url)?.groups?.["value"];

const signatureBytes = (text: string) =>
  Result.getOrThrow(
    Base64.decode(text.replaceAll("-", "+").replaceAll("_", "=").replaceAll("~", "/")),
  );

describe("signedUrl", () => {
  it.effect("should sign a link that CloudFront's canned policy accepts", () =>
    Effect.gen(function* () {
      const { publicKey, privateKeyPem } = yield* keyPair;
      const expiresAt = now + 900;

      const url = yield* signedUrl({
        domain: "d.example",
        key: "k",
        keyPairId,
        privateKeyPem,
        expiresAt,
      });

      const policy = `{"Statement":[{"Resource":"https://d.example/k","Condition":{"DateLessThan":{"AWS:EpochTime":${expiresAt}}}}]}`;
      const parsed = new URL(url);
      expect(`${parsed.origin}${parsed.pathname}`).toBe("https://d.example/k");
      expect(parsed.searchParams.get("Expires")).toBe(String(expiresAt));
      expect(parsed.searchParams.get("Key-Pair-Id")).toBe(keyPairId);
      const signature = yield* Signature.Signature;
      const verified = yield* signature.verify(
        publicKey,
        signatureBytes(rawSignature(url) ?? ""),
        new TextEncoder().encode(policy),
      );
      expect(verified).toBe(true);
    }).pipe(Effect.provide(WebCrypto)),
  );

  it.effect("should keep no character CloudFront's URL-safe base64 forbids", () =>
    Effect.gen(function* () {
      const { privateKeyPem } = yield* keyPair;

      const url = yield* signedUrl({
        domain: "d.example",
        key: "k",
        keyPairId,
        privateKeyPem,
        expiresAt: now + 900,
      });

      // A 2048-bit signature takes 344 base64 characters, ending in "==".
      const signature = rawSignature(url);
      expect(signature).toHaveLength(344);
      expect(signature).not.toMatch(/[+=/]/u);
      expect(signature).toMatch(/^[\w~-]+$/u);
    }).pipe(Effect.provide(WebCrypto)),
  );
});
