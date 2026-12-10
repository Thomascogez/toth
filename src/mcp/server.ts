import { Cause, Effect, Layer } from "effect";
import { McpProtocol, McpServer } from "effect/ai";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { Authentication } from "#/services/authentication";
import { TothHandlers, TothToolkit } from "./tools";

/** Answers 401, before any MCP handling, to a request the platform does not admit, and logs why. */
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

export const TothMcpServer = Layer.mergeAll(
  McpServer.layerHttpRequestScoped({
    name: "toth",
    version: "0.1.0",
    instructions: "Toth, an email inbox for agents: each inbox receives mail at its own address.",
    path: "/mcp",
    protocols: [McpProtocol.v2026_07_28],
    registrations: McpServer.toolkit(TothToolkit).pipe(
      Layer.provide(TothToolkit.toLayer(TothHandlers)),
    ),
  }),
  RequireAuthentication,
);
