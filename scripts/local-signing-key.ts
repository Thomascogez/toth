import { Console, Effect, FileSystem as Files, Redacted, Schema } from "effect";
import { Jwk } from "effect/jose";

const keyFile = ".alchemy/local-signing-key.json";

const KeyPairFile = Schema.fromJsonString(
  Schema.Struct({ publicKey: Jwk.PublicJwk, privateKey: Jwk.PrivateJwk }),
);

export class LocalKeysUnset extends Schema.TaggedError<LocalKeysUnset>()("LocalKeysUnset", {
  keyFile: Schema.String,
}) {}

/**
 * The key pair dev stacks trust in place of Cognito's or Access's keys, so
 * that whoever holds it signs the tokens they admit: the one in
 * `.alchemy/local-signing-key.json`. The first call makes it, prints the
 * settings that name its public half, and fails, since no stack trusts it yet.
 */
export const localSigningKey = Effect.gen(function* () {
  const files = yield* Files.FileSystem;
  if (yield* files.exists(keyFile)) {
    const { publicKey, privateKey } = yield* Schema.decodeEffect(KeyPairFile)(
      yield* files.readFileString(keyFile),
    );
    return { publicKey, privateKey: Redacted.make(privateKey) };
  }
  const { publicKey, privateKey } = yield* Jwk.generateKeyPair({
    algorithm: "RS256",
    kid: "local",
  });
  yield* files.makeDirectory(".alchemy", { recursive: true });
  yield* files.writeFileString(
    keyFile,
    yield* Schema.encodeEffect(KeyPairFile)({ publicKey, privateKey: Redacted.value(privateKey) }),
    { mode: 0o600 },
  );
  const keySet = JSON.stringify({ keys: [publicKey] });
  yield* Console.log(
    [
      `Made a signing key in ${keyFile}. Add these lines to .env, restart the dev stack, and run this again:`,
      "",
      `AWS_COGNITO_LOCAL_KEYS=${keySet}`,
      `CLOUDFLARE_ACCESS_LOCAL_KEYS=${keySet}`,
      "",
    ].join("\n"),
  );
  return yield* new LocalKeysUnset({ keyFile });
});
