import type { Effect } from "effect";
import { Context, Schema } from "effect";
import type { HttpServerRequest } from "effect/http";

/** The request does not come from a caller this deployment admits; `message` says why. */
export class Unauthenticated extends Schema.TaggedError<Unauthenticated>()("Unauthenticated", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * Who may use the MCP endpoint. Every request passes it before any MCP
 * handling; each platform decides from what its own sign-in put on the request.
 */
export class Authentication extends Context.Service<
  Authentication,
  {
    authenticate(
      request: HttpServerRequest.HttpServerRequest,
    ): Effect.Effect<void, Unauthenticated>;
  }
>()("toth/services/Authentication") {}
