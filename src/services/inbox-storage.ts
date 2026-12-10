import type { Effect } from "effect";
import { Context, Schema } from "effect";

import type { Address, Inbox } from "#/models/inbox";

export class InboxAlreadyExists extends Schema.TaggedError<InboxAlreadyExists>()(
  "InboxAlreadyExists",
  {
    domain: Schema.String,
    username: Schema.String,
  },
) {}

export class InboxNotFound extends Schema.TaggedError<InboxNotFound>()("InboxNotFound", {
  inboxId: Schema.String,
}) {}

export class InboxStorage extends Context.Service<
  InboxStorage,
  {
    list(): Effect.Effect<Array<Inbox>>;
    get(inboxId: string): Effect.Effect<Inbox, InboxNotFound>;
    findByAddress(address: Address): Effect.Effect<Inbox | null>;
    /** Stores `inbox`, unless another inbox already has its address. */
    create(inbox: Inbox): Effect.Effect<void, InboxAlreadyExists>;
  }
>()("toth/services/InboxStorage") {}
