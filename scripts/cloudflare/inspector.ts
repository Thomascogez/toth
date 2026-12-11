/**
 * Opens the MCP Inspector on the Worker `vp run dev:cloudflare` serves. No
 * Access application stands in front of a local Worker, so this signs the
 * token Access would send, for the next hour, with the local signing key the
 * Worker trusts through `CLOUDFLARE_ACCESS_LOCAL_KEYS`.
 *
 *     vp run inspector:cloudflare
 *     vp run inspector:cloudflare --cli --method tools/list
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Config, Effect } from "effect";
import { SecureRandom, Signature } from "effect/crypto";

import { mcpPath } from "#/mcp/server";
import { accessHeaders } from "#test/cloudflare/local-access";
import { devEnvironment } from "../dev-environment";
import { openInspector } from "../inspector";
import { localSigningKey } from "../local-signing-key";
import { devWorkerUrl } from "./dev-worker";

const program = Effect.gen(function* () {
  const headers = yield* accessHeaders(
    yield* localSigningKey,
    yield* Config.String("CLOUDFLARE_ACCESS_TEAM_DOMAIN"),
  );
  yield* openInspector(new URL(mcpPath, yield* devWorkerUrl).href, headers);
});

NodeRuntime.runMain(
  program.pipe(
    Effect.provide(Signature.layerWebCrypto),
    Effect.provide(SecureRandom.layerWebCrypto),
    Effect.provide(devEnvironment),
    Effect.provide(NodeServices.layer),
  ),
);
