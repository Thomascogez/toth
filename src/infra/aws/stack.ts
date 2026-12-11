import * as Output from "alchemy/Output";
import { Effect } from "effect";

import { mcpPath } from "#/mcp/server";
import { ServiceClients } from "./cognito/clients";
import ApiFunction from "./function";
import { StackRegion } from "./region";
import { HostedZone, MailZoneRecords } from "./route53/zone";
import { ReceiptRule } from "./ses/receipt-rule";

/** Everything the AWS version deploys, and what a deploy prints. */
export const TothAws = Effect.gen(function* () {
  yield* StackRegion;
  const api = yield* ApiFunction;
  const zone = yield* HostedZone;

  yield* MailZoneRecords(zone);
  yield* ReceiptRule(api);

  const clients = yield* ServiceClients;

  return {
    url: api.functionUrl.pipe(
      Output.map((base) => (base === undefined ? "" : new URL(mcpPath, base).href)),
    ),
    nameServers: zone.nameServers,
    tokenEndpoint: clients.tokenEndpoint,
    clientIds: clients.clientIds,
  };
});
