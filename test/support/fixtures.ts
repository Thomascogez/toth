import { Effect } from "effect";
import type { McpClient } from "effect/ai";

import { InboxCreate, MessageList } from "#/mcp/tools";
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

/** The newest 100 messages of `inbox`, a page's most: tests keep their inboxes smaller. */
const newestOf = (client: McpClient.McpClient, inbox: Inbox) =>
  call(client, MessageList, { inboxId: inbox.id, limit: 100 }).pipe(
    Effect.map((page) => page.messages),
  );

/**
 * Delivers `mail` to `inbox` and returns the summary of the one message it
 * added. Dies when the stack rejects the message or adds any other number.
 */
export const receive = Effect.fn("receive")(function* (
  client: McpClient.McpClient,
  deliver: Deliver,
  inbox: Inbox,
  mail: Mail,
) {
  const listed = new Set((yield* newestOf(client, inbox)).map((message) => message.id));
  const delivery = yield* deliver({
    from: "sender@example.org",
    ...mail,
    to: addressOf(inbox),
  });
  if (!delivery.accepted) {
    return yield* Effect.die(new Error(`The stack rejected the message: ${delivery.reason}`));
  }
  const added = (yield* newestOf(client, inbox)).filter((message) => !listed.has(message.id));
  const [message, ...others] = added;
  if (message === undefined || others.length > 0) {
    return yield* Effect.die(new Error(`The delivery added ${added.length} messages`));
  }
  return message;
});

/**
 * The subjects of `inbox`'s messages grouped by the thread they are in now,
 * each group and the groups sorted: what threading tests compare.
 */
export const threadsOf = Effect.fn("threadsOf")(function* (
  client: McpClient.McpClient,
  inbox: Inbox,
) {
  const subjects = new Map<string, Array<string>>();
  for (const message of yield* newestOf(client, inbox)) {
    const group = subjects.get(message.threadId) ?? [];
    group.push(message.subject);
    subjects.set(message.threadId, group);
  }
  return [...subjects.values()]
    .map((group) => group.toSorted())
    .toSorted((first, second) => first.join().localeCompare(second.join()));
});
