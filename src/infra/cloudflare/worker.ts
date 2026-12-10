import * as Cloudflare from "@alchemy.run/cloudflare";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";

import { TothMcpServer } from "#/mcp/server";
import { McpAccess } from "./access/application";
import { localAudience } from "./access/authentication";
import { handleInboundEmail } from "./email/inbound";
import { CloudflareLive } from "./live";

/**
 * The MCP endpoint (`fetch`) and the Email Routing handler (`email`).
 *
 * The services are built in the scope Alchemy keeps open for the Worker
 * instance, not through `Effect.provide`, whose scope closes once this
 * effect returns: what they hold must outlive it to serve requests.
 */
export default Cloudflare.Worker(
  "Api",
  { main: import.meta.url, access: McpAccess, dev: { access: { aud: localAudience } } },
  Effect.gen(function* () {
    const services = yield* Layer.build(CloudflareLive);

    yield* Cloudflare.email().subscribe(handleInboundEmail).pipe(Effect.provideContext(services));

    const handler = yield* HttpRouter.toHttpEffect(
      TothMcpServer.pipe(Layer.provide(HttpRouter.layer)),
    ).pipe(Effect.provideContext(services), Effect.orDie);

    return { fetch: handler };
  }).pipe(Effect.provide(Cloudflare.EmailEventSourceLive)),
);
