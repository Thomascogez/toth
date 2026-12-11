import type { ForwardableEmailMessage } from "@alchemy.run/cloudflare";
import { Effect } from "effect";

import { ingestMail } from "#/ingest/ingest-mail";

// workers-types and the DOM lib describe the same ReadableStream with
// different generics; the runtime object is identical.
const readBody = (message: ForwardableEmailMessage): Effect.Effect<ArrayBuffer> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions
  Effect.promise(() => new Response(message.body as unknown as BodyInit).arrayBuffer());

/**
 * Any failure other than an unknown recipient escapes, which Alchemy reports
 * to Cloudflare as a temporary SMTP failure.
 */
export const handleInboundEmail = (message: ForwardableEmailMessage) =>
  ingestMail({
    // Email Routing tells no retry apart: a sending server retries in a session of its own.
    deliveryId: crypto.randomUUID(),
    from: message.from,
    to: message.to,
    raw: readBody(message),
  }).pipe(
    Effect.catchTag("RecipientRejected", (rejected) =>
      // Alchemy's `message.setReject` drops what the platform call returns.
      // Under `alchemy dev` that is the promise of an RPC call, typed `void`,
      // and the runtime answers the delivery before the rejection lands unless
      // it is awaited. The rule's autofix would drop the promise again.
      // oxlint-disable-next-line typescript/no-confusing-void-expression
      Effect.promise(() => Promise.resolve(message.raw.setReject(rejected.reason))),
    ),
    Effect.asVoid,
  );
