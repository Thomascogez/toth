import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import * as Alchemy from "alchemy";
import { ConfigProvider, Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import ApiWorker from "#/infra/cloudflare/worker";
import type { Deliver, Deployment, Target } from "#test/support/deployment";
import { endpointAt, mcpClient } from "#test/support/mcp";
import { envelopeOf, rfc822 } from "#test/support/mime";
import { makeLocalAccess } from "./local-access";

/**
 * The Worker and everything it binds, as `alchemy-cloudflare.run.ts` deploys
 * them, in local state. The zone's email is left out, so a test run never
 * touches a real zone.
 */
const Stack = Alchemy.Stack(
  "Toth",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  ApiWorker.pipe(Effect.map((worker) => ({ url: worker.url }))),
);

const mailDomain = "example.com";
const sendingDomain = "mail.example.com";

/** The local Worker's mail and sending domains, whatever the developer's `.env` names. */
const domains = ConfigProvider.layerAdd(
  ConfigProvider.fromUnknown({
    CLOUDFLARE_EMAIL_ZONE: mailDomain,
    CLOUDFLARE_EMAIL_SENDING_DOMAIN: sendingDomain,
  }),
  { asPrimary: true },
);

/** What the local runtime puts before the reason the email handler gave. */
const rejectionPrefix = "Worker rejected email with the following reason: ";

/**
 * Hands messages to the Worker at `url` through the local runtime's email
 * route, as Email Routing would. The route answers 200 once the handler
 * accepts a message, and 400 with the reason when the handler rejects it.
 */
const localDelivery = (http: HttpClient.HttpClient, url: string): Deliver =>
  Effect.fn("deliver")(function* (message) {
    const response = yield* http.execute(
      HttpClientRequest.post(new URL("/cdn-cgi/local/email", url)).pipe(
        HttpClientRequest.setUrlParams(envelopeOf(message)),
        HttpClientRequest.bodyText(rfc822(message), "message/rfc822"),
      ),
    );
    const body = yield* response.text;
    if (response.status === 200) {
      return { accepted: true } as const;
    }
    if (response.status === 400) {
      return { accepted: false, reason: body.replace(rejectionPrefix, "") } as const;
    }
    return yield* Effect.die(
      new Error(`The local email route answered ${response.status}: ${body}`),
    );
  }, Effect.orDie);

/**
 * Runs the stack locally in workerd for the calling test file, with a stand-in
 * for Access (`./local-access`) signing its clients' tokens. Call it once, at
 * the top of the file: it registers the deploy as the file's `beforeAll`.
 */
export const setupLocalWorker = (): Target => {
  const { test, beforeAll, deploy } = Test.make({ providers: Cloudflare.providers(), dev: true });
  const stack = beforeAll(
    Effect.gen(function* () {
      const access = yield* makeLocalAccess;
      const { url } = yield* deploy(Stack).pipe(
        Effect.provide(access.config),
        Effect.provide(domains),
      );
      return { url, access };
    }),
  );

  const connect = Effect.gen(function* () {
    const { url, access } = yield* stack;
    if (url === undefined) {
      return yield* Effect.die(new Error("The Worker has no URL"));
    }
    const http = yield* HttpClient.HttpClient;
    const endpoint = endpointAt(url);
    const deployment: Deployment = {
      client: yield* mcpClient(endpoint, access.signedIn),
      endpoint,
      wrongToken: access.wrongToken,
      deliver: localDelivery(http, url),
      mailDomain,
      sendingDomain,
    };
    return deployment;
  });

  return { test, connect };
};
