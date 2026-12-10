import { Effect, Predicate, Schema } from "effect";
import { McpClient, McpProtocol } from "effect/ai";
import type { McpSchema } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";

const protocol = McpProtocol.v2026_07_28;
const clientInfo = { name: "toth-test", version: "0.0.0" };

/** An MCP client for the endpoint at `url`, sending `headers` with every request, as an agent would. */
export const mcpClient = (url: URL, headers: Readonly<Record<string, string>>) =>
  McpClient.make(clientInfo).pipe(
    Effect.provideServiceEffect(McpClient.Transport, McpClient.http({ url, protocol, headers })),
  );

/** Tool arguments as the MCP schema types them. */
export type Arguments = NonNullable<(typeof McpSchema.CallTool.payloadSchema.Type)["arguments"]>;

/**
 * Sends one `tools/call` for `toolName` to the endpoint at `url` as a single
 * HTTP request, without an MCP client's opening discovery, and answers the
 * response status.
 */
export const toolCallStatus = (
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

/** The parts of a `Tool` a test needs to call it and read its result. */
interface ToolSpec<Parameters extends Schema.Top, Success extends Schema.Top> {
  readonly name: string;
  readonly parametersSchema: Parameters;
  readonly successSchema: Success;
}

interface FallibleToolSpec<
  Parameters extends Schema.Top,
  Success extends Schema.Top,
  Failure extends Schema.Top,
> extends ToolSpec<Parameters, Success> {
  readonly failureSchema: Failure;
}

const descriptorOf = (client: McpClient.McpClient, toolName: string) =>
  client.listTools().pipe(
    Effect.flatMap((tools) => {
      const descriptor = tools.find((candidate) => candidate.name === toolName);
      return descriptor === undefined
        ? Effect.die(new Error(`The server has no tool named ${toolName}`))
        : Effect.succeed(descriptor);
    }),
  );

/**
 * Calls the server's tool named like `tool` and decodes its result with that
 * tool's success schema, from the JSON the server encoded it to.
 */
export const call = <Parameters extends Schema.Top, Success extends Schema.Top>(
  client: McpClient.McpClient,
  tool: ToolSpec<Parameters, Success>,
  args: Parameters["Encoded"] & Arguments,
) =>
  descriptorOf(client, tool.name).pipe(
    Effect.flatMap((descriptor) =>
      client.callTool({
        tool: descriptor,
        schema: Schema.toCodecJson(tool.successSchema),
        arguments: args,
      }),
    ),
  );

/**
 * Calls a tool that should report one of its declared failures, and decodes
 * that failure. Dies when the call succeeds or fails any other way.
 */
export const callFailure = <
  Parameters extends Schema.Top,
  Success extends Schema.Top,
  Failure extends Schema.Top,
>(
  client: McpClient.McpClient,
  tool: FallibleToolSpec<Parameters, Success, Failure>,
  args: Parameters["Encoded"] & Arguments,
) =>
  call(client, tool, args).pipe(
    Effect.matchEffect({
      onSuccess: () => Effect.die(new Error(`Expected ${tool.name} to fail, but it succeeded`)),
      onFailure: (error) => {
        if (!Predicate.isTagged(error.reason, "ToolError")) {
          return Effect.die(error);
        }
        const text = error.reason.result.content.find((block) => block.type === "text");
        return Schema.decodeUnknownEffect(
          Schema.fromJsonString(Schema.toCodecJson(tool.failureSchema)),
        )(text?.text).pipe(Effect.orDie);
      },
    }),
  );

/**
 * Calls the tool named `toolName` and returns its result as the server sent
 * it, for checking the JSON agents receive.
 */
export const callRaw = (client: McpClient.McpClient, toolName: string, args: Arguments) =>
  descriptorOf(client, toolName).pipe(
    Effect.flatMap((descriptor) => client.callTool({ tool: descriptor, arguments: args })),
  );

/**
 * Calls the tool named `toolName` with arguments its schema should refuse.
 * The server reports that as a failed tool result an agent can read and act
 * on; this returns the result's text. Dies when the call succeeds.
 */
export const callInvalid = (client: McpClient.McpClient, toolName: string, args: Arguments) =>
  callRaw(client, toolName, args).pipe(
    Effect.flatMap((result) => {
      const text = result.content.find((block) => block.type === "text");
      return result.isError === true && text !== undefined
        ? Effect.succeed(text.text)
        : Effect.die(new Error(`Expected ${toolName} to refuse its arguments`));
    }),
  );
