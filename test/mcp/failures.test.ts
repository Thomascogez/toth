import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";

import { TothMcpServer } from "#/mcp/server";
import { MessageSend } from "#/mcp/tools";
import { MailSendFailed } from "#/services/mail-sender";
import { fakeServices, inbox } from "#test/support/fakes";
import type { FakeWorld } from "#test/support/fakes";
import { callFailure, endpointAt, mcpClient } from "#test/support/mcp";

/**
 * Runs `use` with an MCP client of the server on `world`'s fakes, in this
 * process: for what no deployment can make happen, such as a refused send.
 */
const withServer = <A, E>(
  world: FakeWorld,
  use: (client: Effect.Success<ReturnType<typeof mcpClient>>) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const { handler, dispose } = HttpRouter.toWebHandler(
      TothMcpServer.pipe(Layer.provide(HttpRouter.layer), Layer.provide(fakeServices(world))),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    return yield* mcpClient(endpointAt("http://toth.test"), {}).pipe(
      Effect.flatMap(use),
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, (input, init) =>
        handler(new Request(input, init)),
      ),
    );
  });

describe("tool failures", () => {
  it.effect("should show agents the mail service's code when it refuses a message", () =>
    Effect.gen(function* () {
      const refusal = new MailSendFailed({
        code: "E_RECIPIENT_SUPPRESSED",
        reason: "recipient is suppressed",
      });

      const failure = yield* withServer(
        { sender: { send: () => Effect.fail(refusal) } },
        (client) =>
          callFailure(client, MessageSend, {
            inboxId: inbox.id,
            to: ["alice@example.org"],
            subject: "Plan",
            text: "Hello.",
          }),
      );

      expect(failure).toMatchObject({ _tag: "MailSendFailed", code: "E_RECIPIENT_SUPPRESSED" });
    }),
  );
});
