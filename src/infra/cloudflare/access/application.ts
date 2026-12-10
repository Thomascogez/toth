import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Namespace from "alchemy/Namespace";
import { Config, Effect, Schema } from "effect";

/** A comma-separated config list, without blanks. */
const list = (key: string) =>
  Config.Array(Schema.String, key).pipe(
    Config.map((entries) => entries.map((entry) => entry.trim()).filter((entry) => entry !== "")),
  );

/**
 * Who may use the Worker, and how they prove it. People sign in through
 * Access's managed OAuth: MCP clients register themselves and send the user
 * through Access's login. Programs send an Access service token's
 * `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers instead. Access
 * answers every other request, so it never reaches the Worker.
 *
 * - `CLOUDFLARE_ACCESS_ALLOW` lists who may sign in: an email address admits
 *   that person, `@example.com` everyone with an address there.
 * - `CLOUDFLARE_ACCESS_SERVICE_TOKENS` names the service tokens this stack
 *   creates for programs, one per name: removing a name deletes its token.
 *   Each token's client ID and secret stay in the stack's state, under
 *   `ServiceTokens/<name>`.
 *
 * Both are read only on deploy: a Worker running locally skips its `access`
 * prop, so neither this application nor its tokens exist there.
 */
export const McpAccess = Cloudflare.Access.Application(
  "Access",
  Effect.gen(function* () {
    const allowed = yield* list("CLOUDFLARE_ACCESS_ALLOW");
    const serviceTokens = yield* Effect.forEach(
      yield* list("CLOUDFLARE_ACCESS_SERVICE_TOKENS").pipe(Config.withDefault([])),
      (tokenName) =>
        Cloudflare.Access.ServiceToken(tokenName, {}).pipe(Namespace.push("ServiceTokens")),
    );
    return {
      type: "self_hosted" as const,
      policies: [
        {
          decision: "allow" as const,
          include: allowed.map((entry) =>
            entry.startsWith("@") ? { emailDomain: entry.slice(1) } : { email: entry },
          ),
        },
        // Service tokens match only a "Service Auth" policy, never an "allow" one.
        ...(serviceTokens.length === 0
          ? []
          : [
              {
                decision: "non_identity" as const,
                include: serviceTokens.map((token) => ({
                  serviceToken: { tokenId: token.serviceTokenId },
                })),
              },
            ]),
      ],
      oauthConfiguration: {
        enabled: true,
        // MCP clients on the user's machine listen for the login on a local port.
        dynamicClientRegistration: {
          enabled: true,
          allowAnyOnLocalhost: true,
          allowAnyOnLoopback: true,
        },
      },
    };
  }).pipe(Effect.orDie),
);
