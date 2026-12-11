import { AWSEnvironment } from "@alchemy.run/aws";
import type { Config } from "effect";
import { ConfigProvider, Effect } from "effect";
import { isSome } from "effect/Option";

/**
 * Reads `config`, which the stack passes the Lambda in its environment, the
 * first time the returned effect runs. What it names is created in the same
 * deploy as the Lambda, and Alchemy runs the Lambda's init while it plans
 * that deploy, before it exists; a setting read during init would also be
 * bound from the deploying shell's environment instead.
 */
export const readFromStack = <A>(config: Config.Config<A>) =>
  Effect.gen(function* () {
    const settings = yield* ConfigProvider.ConfigProvider;
    return yield* Effect.cached(config.parse(settings).pipe(Effect.orDie));
  });

/**
 * Whether the stack is deploying to floci, for the environment it passes the
 * Lambda. Alchemy also evaluates a function's props inside the deployed
 * Lambda, where no AWS environment is provided and the environment they
 * name is never applied: there it is `false`.
 */
export const deployingToFloci = Effect.flatMap(
  Effect.serviceOption(AWSEnvironment),
  (environment) =>
    isSome(environment)
      ? Effect.provideService(AWSEnvironment.isLocalEmulator, AWSEnvironment, environment.value)
      : Effect.succeed(false),
);
