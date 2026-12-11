/**
 * Delivers a message to the Worker `vp run dev:cloudflare` serves, as Email
 * Routing would, through the local runtime's email route. The route answers
 * 200 once the Worker accepts the message, and 400 with its reason when the
 * Worker rejects it.
 *
 *     vp run mail:cloudflare agent@example.com
 *     vp run mail:cloudflare agent@example.com --subject Invoice --text "See below"
 *     vp run mail:cloudflare agent@example.com --eml message.eml --from alice@example.org
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { devEnvironment } from "../dev-environment";
import { mailInput, rawMessage, reportDelivery } from "../mail";
import { devWorkerUrl } from "./dev-worker";

/** What the local runtime puts before the reason the email handler gave. */
const rejectionPrefix = "Worker rejected email with the following reason: ";

const mail = Command.make(
  "mail:cloudflare",
  mailInput,
  Effect.fn(
    function* (input) {
      const url = yield* devWorkerUrl;
      const response = yield* (yield* HttpClient.HttpClient)
        .execute(
          HttpClientRequest.post(new URL("/cdn-cgi/local/email", url)).pipe(
            HttpClientRequest.setUrlParams({ from: input.from, to: input.to }),
            HttpClientRequest.bodyText(rawMessage(input), "message/rfc822"),
          ),
        )
        .pipe(
          Effect.catchTag("HttpClientError", (cause) =>
            Effect.die(
              new Error(
                `No Worker answers at ${url}: run vp run dev:cloudflare, or set CLOUDFLARE_DEV_URL to the URL it prints`,
                { cause },
              ),
            ),
          ),
        );
      const body = yield* response.text;
      if (response.status !== 200 && response.status !== 400) {
        return yield* Effect.die(
          new Error(`The local email route answered ${response.status}: ${body}`),
        );
      }
      yield* reportDelivery(
        input.to,
        response.status === 200 ? null : body.replace(rejectionPrefix, ""),
      );
    },
    Effect.provide(FetchHttpClient.layer),
    Effect.orDie,
  ),
).pipe(Command.withDescription("Deliver a message to the local Worker, as Email Routing would"));

NodeRuntime.runMain(
  mail.pipe(
    Command.run({ version: "0.0.0" }),
    Effect.provide(devEnvironment),
    Effect.provide(NodeServices.layer),
  ),
);
