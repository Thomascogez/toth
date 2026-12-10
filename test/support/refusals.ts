import { expect } from "@effect/vitest";
import type { Schema } from "effect";
import { Effect } from "effect";

import type { Target } from "./deployment";
import type { Arguments } from "./mcp";
import { toolCallStatus } from "./mcp";

/**
 * Declares the two cases every tool's suite opens with: a call to `tool`
 * without a token, and one with a token the stack never issued, both refused
 * with a 401. Each goes straight to the tool's `tools/call`, so it is that
 * call the stack refuses, with arguments it would otherwise run.
 */
export const testRefusals = <Parameters extends Schema.Top>(
  { test, connect }: Target,
  tool: { readonly name: string; readonly parametersSchema: Parameters },
  args: Parameters["Encoded"] & Arguments,
) => {
  test(
    "should refuse a call without a token",
    Effect.gen(function* () {
      const { endpoint } = yield* connect;

      const statusCode = yield* toolCallStatus(endpoint, {}, tool.name, args);

      expect(statusCode).toBe(401);
    }),
  );

  test(
    "should refuse a call with a wrong token",
    Effect.gen(function* () {
      const { endpoint, wrongToken } = yield* connect;

      const statusCode = yield* toolCallStatus(endpoint, wrongToken, tool.name, args);

      expect(statusCode).toBe(401);
    }),
  );
};
