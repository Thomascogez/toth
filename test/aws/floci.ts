import * as tls from "node:tls";

import * as Credentials from "@distilled.cloud/aws/Credentials";
import * as Endpoint from "@distilled.cloud/aws/Endpoint";
import * as Ses from "@distilled.cloud/aws/ses";
import { Effect, Layer, Predicate } from "effect";
import type { McpClient, McpSchema } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";

import { InboxCreate } from "#/mcp/tools";

/** Floci's gateway, which serves every AWS API it emulates. */
const flociEndpoint = "http://localhost:4566";

const flociCa = `${flociEndpoint}/_floci/tls/ca`;

/**
 * Floci serves a DSQL cluster over TLS with a certificate from its own CA,
 * and a CloudFront distribution too, at `<id>.cloudfront.localhost.floci.io`,
 * which resolves to this machine. Alchemy's migrations, and the suites'
 * downloads through signed links, verify that certificate from this process,
 * which Node started without the CA (`alchemy dev` would set
 * `NODE_EXTRA_CA_CERTS`), so this adds it to the CAs the connections opened
 * after it trust. Run it once floci is up: Alchemy starts it before it runs a
 * stack's program.
 */
export const trustFloci = HttpClient.HttpClient.pipe(
  Effect.flatMap((http) => http.execute(HttpClientRequest.get(flociCa))),
  Effect.flatMap((response) => response.text),
  Effect.flatMap((ca) =>
    Effect.sync(() => {
      tls.setDefaultCACertificates([...new Set([...tls.getCACertificates("default"), ca])]);
    }),
  ),
  Effect.orDie,
);

/**
 * Waits for the Lambda at `url` to answer once. Floci starts a Lambda's first
 * container on its first request, after pulling the runtime's image on a
 * machine's first run, which takes longer than a test may.
 */
export const warmUp = (url: URL) =>
  HttpClient.HttpClient.pipe(
    Effect.flatMap((http) => http.execute(HttpClientRequest.post(url))),
    Effect.asVoid,
  );

/**
 * What AWS clients in this process need to call floci, as the harness calls
 * it for what SES would do: its gateway, and the dummy credentials it takes.
 */
export const flociClients = Layer.mergeAll(Endpoint.of(flociEndpoint), Credentials.mock);

const createdUsername = (message: McpSchema.JsonRpcRequest) => {
  const { params } = message;
  const args = params?.["arguments"];
  return message.method === "tools/call" &&
    params?.["name"] === InboxCreate.name &&
    Predicate.isObject(args) &&
    "username" in args &&
    Predicate.isString(args.username)
    ? args.username
    : undefined;
};

/**
 * Floci sends only from an address it has verified, whatever domain identity
 * covers it: it never verifies one, which SES does by DNS. This verifies each
 * inbox's address at `sendingDomain` once `inbox_create` has answered, so the
 * sends from it succeed as they would under a verified domain.
 */
export const verifyInboxAddresses =
  (sendingDomain: string, http: HttpClient.HttpClient) =>
  (transport: McpClient.Transport): McpClient.Transport => ({
    ...transport,
    request: (message, tool) =>
      transport.request(message, tool).pipe(
        Effect.tap(() => {
          const username = createdUsername(message);
          return username === undefined
            ? Effect.void
            : Ses.verifyEmailIdentity({ EmailAddress: `${username}@${sendingDomain}` }).pipe(
                Effect.provide(flociClients),
                Effect.provideService(HttpClient.HttpClient, http),
                Effect.orDie,
              );
        }),
      ),
  });
