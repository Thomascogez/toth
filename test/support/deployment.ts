import type { Effect, Scope } from "effect";
import type { McpClient } from "effect/ai";
import type { HttpClient } from "effect/http";

import type { Message } from "./mime";

/** What became of a message handed to the stack. */
export type Delivery =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly reason: string };

/** Hands `message` to the stack's inbound mail handler, as the provider's mail service would. */
export type Deliver = (message: Message) => Effect.Effect<Delivery>;

/**
 * A running stack, reached the way clients reach it: MCP for the tools, and
 * inbound mail. Each provider's harness builds one; the shared helpers work
 * from it alone.
 */
export interface Deployment {
  /** An MCP client signed in to `endpoint`. */
  readonly client: McpClient.McpClient;
  /** The MCP endpoint, for requests sent without `client`. */
  readonly endpoint: URL;
  /** Headers carrying a token the stack never issued, sent the way its clients send theirs. */
  readonly wrongToken: Readonly<Record<string, string>>;
  readonly deliver: Deliver;
  /** The domain inboxes receive mail at. */
  readonly mailDomain: string;
  /** The domain inboxes send from. */
  readonly sendingDomain: string;
}

/**
 * What a provider gives the shared suites (`test/suites/`): a way to declare a
 * test case, and the deployment each case connects to.
 */
export interface Target {
  readonly test: (
    name: string,
    effect: Effect.Effect<void, unknown, HttpClient.HttpClient | Scope.Scope>,
  ) => void;
  readonly connect: Effect.Effect<Deployment, unknown, HttpClient.HttpClient | Scope.Scope>;
}
