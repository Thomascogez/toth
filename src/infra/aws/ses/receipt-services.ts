import { Context } from "effect";
import type { Effect } from "effect";

import type { RecipientRejected } from "#/ingest/ingest-mail";

export class RawMessages extends Context.Service<
  RawMessages,
  {
    read(sesMessageId: string): Effect.Effect<ArrayBuffer>;
  }
>()("toth/infra/aws/ses/RawMessages") {}

export class Bounces extends Context.Service<
  Bounces,
  {
    bounce(sesMessageId: string, rejected: ReadonlyArray<RecipientRejected>): Effect.Effect<void>;
  }
>()("toth/infra/aws/ses/Bounces") {}
