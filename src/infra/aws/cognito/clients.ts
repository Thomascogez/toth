import * as Cognito from "@alchemy.run/aws/Cognito";
import * as Namespace from "alchemy/Namespace";
import * as Output from "alchemy/Output";
import { Effect } from "effect";
import { Config, Schema } from "effect";

import { mcpScope, ResourceServer, UserPool, UserPoolRegion } from "./user-pool";

export const CognitoClients = Config.Array(Schema.String, "AWS_COGNITO_CLIENTS").pipe(
  Config.map((names) => names.map((entry) => entry.trim()).filter((entry) => entry !== "")),
  Config.withDefault([]),
);

/**
 * One app client per name in `AWS_COGNITO_CLIENTS`, for programs that use the
 * MCP endpoint: each signs in with its client id and secret, by the client
 * credentials grant, for the `toth/mcp` scope alone, and its access tokens
 * last 24 hours, the most Cognito allows. Removing a name deletes its client,
 * and the Lambda, which admits only the clients listed here, stops admitting
 * the tokens it had signed.
 * Each client's secret stays in the stack's state, under `ServiceClients/<name>`.
 *
 * The pool also gets a domain, whose `/oauth2/token` is where programs sign
 * in. Returns that endpoint and the clients' ids, in `AWS_COGNITO_CLIENTS` order.
 */
export const ServiceClients = Effect.gen(function* () {
  const users = yield* UserPool;
  const resourceServer = yield* ResourceServer;
  const domain = yield* Cognito.UserPoolDomain("UsersDomain", { userPoolId: users.userPoolId });

  const clients = yield* Effect.forEach(yield* CognitoClients, (clientName) =>
    Cognito.UserPoolClient(clientName, {
      userPoolId: users.userPoolId,
      clientName,
      generateSecret: true,
      allowedOAuthFlowsUserPoolClient: true,
      allowedOAuthFlows: ["client_credentials"],
      // Named through the resource server's output, so the scope exists before a client asks for it.
      allowedOAuthScopes: [resourceServer.identifier.pipe(Output.map(() => mcpScope))],
      supportedIdentityProviders: ["COGNITO"],
      accessTokenValidity: 24,
      tokenValidityUnits: { accessToken: "hours" },
    }).pipe(Namespace.push("ServiceClients")),
  );

  return {
    tokenEndpoint: Output.all(domain.domain, yield* UserPoolRegion).pipe(
      Output.map(
        ([prefix, region]) => `https://${prefix}.auth.${region}.amazoncognito.com/oauth2/token`,
      ),
    ),
    clientIds: clients.map((client) => client.clientId),
  };
});
