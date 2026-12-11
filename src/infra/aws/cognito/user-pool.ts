import * as Cognito from "@alchemy.run/aws/Cognito";
import * as Output from "alchemy/Output";
import { Effect } from "effect";

/** The resource server's identifier: the prefix of each scope it defines. */
const resourceServerIdentifier = "toth";

export const mcpScope = `${resourceServerIdentifier}/mcp`;

/** Who may use the MCP endpoint: programs sign in to it with an app client's id and secret. */
export const UserPool = Cognito.UserPool("Users", {});

/** The region `UserPool` is in, which its ARN names: `arn:aws:cognito-idp:<region>:…`. */
export const UserPoolRegion = Effect.map(UserPool, (users) =>
  users.userPoolArn.pipe(Output.map((arn) => arn.split(":")[3])),
);

/** The `iss` of every token `UserPool` signs, and where it publishes its keys, once it exists. */
export const UserPoolIssuer = Effect.gen(function* () {
  const users = yield* UserPool;
  return Output.all(yield* UserPoolRegion, users.userPoolId).pipe(
    Output.map(
      ([region, userPoolId]) => `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`,
    ),
  );
});

export const ResourceServer = Effect.flatMap(UserPool, (users) =>
  Cognito.ResourceServer("ResourceServer", {
    userPoolId: users.userPoolId,
    identifier: resourceServerIdentifier,
    name: "toth",
    scopes: [{ scopeName: "mcp", scopeDescription: "Use toth's MCP tools" }],
  }),
);
