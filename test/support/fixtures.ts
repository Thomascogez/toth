import { Effect } from "effect";
import type { McpClient } from "effect/ai";

import { InboxCreate, MessageList } from "#/mcp/tools";
import type { AttachmentMeta } from "#/models/attachment";
import type { Inbox } from "#/models/inbox";
import type { Deliver } from "./deployment";
import { call } from "./mcp";
import type { Message } from "./mime";

/** A username no earlier run used: local storage outlives a test run. */
export const freshUsername = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

export const addressOf = (inbox: Inbox) => `${inbox.username}@${inbox.domain}`;

/** Creates an inbox under a fresh username, on the deployment's domain. */
export const createInbox = (client: McpClient.McpClient, prefix: string) =>
  call(client, InboxCreate, {
    username: freshUsername(prefix),
    name: prefix,
  });

/** A message for `receive`: addressed to the inbox, from a default sender. */
export interface Mail extends Omit<Message, "from" | "to"> {
  readonly from?: string;
}

/**
 * Delivers `mail` to `inbox` and returns its summary, which is the inbox's
 * newest message. Dies when the stack rejects the message.
 */
export const receive = Effect.fn("receive")(function* (
  client: McpClient.McpClient,
  deliver: Deliver,
  inbox: Inbox,
  mail: Mail,
) {
  const delivery = yield* deliver({
    from: "sender@example.org",
    ...mail,
    to: addressOf(inbox),
  });
  if (!delivery.accepted) {
    return yield* Effect.die(new Error(`The stack rejected the message: ${delivery.reason}`));
  }
  const page = yield* call(client, MessageList, { inboxId: inbox.id, limit: 1 });
  const [newest] = page.messages;
  if (newest === undefined) {
    return yield* Effect.die(new Error("The delivered message is not listed"));
  }
  return newest;
});

/**
 * The subjects of `inbox`'s messages grouped by the thread they are in now,
 * each group and the groups sorted: what threading tests compare.
 */
export const threadsOf = Effect.fn("threadsOf")(function* (
  client: McpClient.McpClient,
  inbox: Inbox,
) {
  const page = yield* call(client, MessageList, { inboxId: inbox.id, limit: 100 });
  const subjects = new Map<string, Array<string>>();
  for (const message of page.messages) {
    const group = subjects.get(message.threadId) ?? [];
    group.push(message.subject);
    subjects.set(message.threadId, group);
  }
  return [...subjects.values()]
    .map((group) => group.toSorted())
    .toSorted((first, second) => first.join().localeCompare(second.join()));
});

/** The one attachment of `message`. Dies unless it has exactly one. */
export const onlyAttachment = Effect.fn("onlyAttachment")(function* (message: {
  readonly attachments: ReadonlyArray<AttachmentMeta>;
}) {
  const [only, ...others] = message.attachments;
  if (only === undefined || others.length > 0) {
    return yield* Effect.die(
      new Error(`Expected one attachment, found ${message.attachments.length}`),
    );
  }
  return only;
});
