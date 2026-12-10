import { expect } from "@effect/vitest";
import type { Schema } from "effect";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import type { Target } from "./deployment";
import type { Arguments } from "./mcp";
import { clientInfo, protocol } from "./mcp";

/**
 * Sends one `tools/call` for `toolName` to the endpoint at `url` as a single
 * HTTP request, without an MCP client's opening discovery, and answers the
 * response status.
 */
const toolCallStatus = (
  url: URL,
  headers: Readonly<Record<string, string>>,
  toolName: string,
  args: Arguments,
) =>
  HttpClient.HttpClient.pipe(
    Effect.flatMap((http) =>
      http.execute(
        HttpClientRequest.post(url).pipe(
          HttpClientRequest.setHeaders({
            ...headers,
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": protocol.protocolVersion,
            "mcp-method": "tools/call",
            "mcp-name": toolName,
          }),
          HttpClientRequest.bodyJsonUnsafe({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: toolName,
              arguments: args,
              _meta: {
                "io.modelcontextprotocol/protocolVersion": protocol.protocolVersion,
                "io.modelcontextprotocol/clientInfo": clientInfo,
                "io.modelcontextprotocol/clientCapabilities": {},
              },
            },
          }),
        ),
      ),
    ),
    Effect.map((response) => response.status),
  );

/**
 * Declares the two cases every tool's suite opens with: a call to `tool`
 * without a token, and one with a token the stack never issued, both refused
 * with a 401. Each sends the tool's `tools/call` alone, without an MCP
 * client's opening discovery.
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
