import { Cause, Effect, Layer } from "effect";
import { McpProtocol, McpServer } from "effect/ai";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { Outbox } from "#/outbound/outbox";
import { Authentication } from "#/services/authentication";
import { TothHandlers } from "./handlers";
import { TothToolkit } from "./tools";

const RequireAuthentication = HttpRouter.middleware(
  Effect.gen(function* () {
    const authentication = yield* Authentication;
    return (httpEffect) =>
      HttpServerRequest.HttpServerRequest.pipe(
        Effect.flatMap((request) => authentication.authenticate(request)),
        Effect.matchEffect({
          onFailure: (error) =>
            Effect.logWarning("Refused a request", Cause.fail(error)).pipe(
              Effect.as(HttpServerResponse.empty({ status: 401 })),
            ),
          onSuccess: () => httpEffect,
        }),
      );
  }),
  { global: true },
);

export const mcpPath = "/mcp";

export const TothMcpServer = Layer.mergeAll(
  McpServer.layerHttpRequestScoped({
    name: "toth",
    version: "0.1.0",
    instructions: "Toth, an email inbox for agents: each inbox receives mail at its own address.",
    path: mcpPath,
    protocols: [McpProtocol.v2026_07_28],
    registrations: McpServer.toolkit(TothToolkit).pipe(
      Layer.provide(TothToolkit.toLayer(TothHandlers).pipe(Layer.provide(Outbox.layer))),
    ),
  }),
  RequireAuthentication,
);
