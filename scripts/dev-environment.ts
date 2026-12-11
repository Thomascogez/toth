import { ConfigProvider, Effect, FileSystem as Files, Layer } from "effect";

/**
 * The settings a dev stack was deployed with, as `alchemy dev` reads them:
 * the shell's environment, over `.env` when there is one.
 */
export const devEnvironment = Layer.unwrap(
  Effect.gen(function* () {
    const shell = ConfigProvider.fromEnv();
    if (!(yield* (yield* Files.FileSystem).exists(".env"))) {
      return ConfigProvider.layer(shell);
    }
    return ConfigProvider.layer(
      Effect.map(ConfigProvider.fromDotEnv({ path: ".env" }), (dotEnv) =>
        ConfigProvider.orElse(shell, dotEnv),
      ),
    );
  }),
);
