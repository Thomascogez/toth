import { Effect } from "effect";
import type { McpClient } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";

import { AttachmentUploadUrl, InboxCreate, MessageList } from "#/mcp/tools";
import type { Inbox } from "#/models/inbox";
import type { Deliver } from "./deployment";
import { call } from "./mcp";
import type { Message } from "./mime";

/** A username no earlier run used: local storage outlives a test run. */
export const freshUsername = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

export const addressOf = (inbox: Inbox) => `${inbox.username}@${inbox.domain}`;

export const createInbox = (client: McpClient.McpClient, prefix: string) =>
  call(client, InboxCreate, {
    username: freshUsername(prefix),
    name: prefix,
  });

export interface Mail extends Omit<Message, "from" | "to"> {
  readonly from?: string;
}

/** The newest 100 messages of `inbox`, a page's most: the one a delivery adds is among them. */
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
 * The subjects of `inbox`'s messages, at most 100, grouped by the thread they
 * are in now, each group and the groups sorted: what threading tests compare.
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

export interface File {
  readonly mimeType: string;
  readonly content: Uint8Array | string;
}

const bytesOf = (content: Uint8Array | string) =>
  typeof content === "string" ? new TextEncoder().encode(content) : content;

/**
 * Uploads `file` for `inbox` as an agent does, through a URL
 * attachment_upload_url signs, and returns its upload id. Dies unless the
 * storage behind the URL takes it.
 */
export const upload = Effect.fn("upload")(function* (
  client: McpClient.McpClient,
  inbox: Inbox,
  file: File,
) {
  const { uploadId, url } = yield* call(client, AttachmentUploadUrl, {
    inboxId: inbox.id,
    mimeType: file.mimeType,
  });
  const response = yield* HttpClient.execute(
    HttpClientRequest.put(url).pipe(
      HttpClientRequest.bodyUint8Array(bytesOf(file.content), file.mimeType),
    ),
  );
  if (response.status < 200 || response.status >= 300) {
    return yield* Effect.die(
      new Error(`The upload URL answered ${response.status}: ${yield* response.text}`),
    );
  }
  return uploadId;
});

export const downloaded = (url: string) =>
  HttpClient.get(url).pipe(
    Effect.flatMap((response) => response.arrayBuffer),
    Effect.map((buffer) => new Uint8Array(buffer)),
  );

/** How far a deployment's clock, such as a container's, may run from the tests', in seconds. */
export const clockLeeway = 5;

/**
 * The seconds the signed link `url` stays valid from `now`. R2 and S3 presign
 * with SigV4, whose `X-Amz-Expires` states that lifetime. CloudFront's signed
 * URLs carry the time they expire instead, `Expires`, in seconds since the
 * epoch: their lifetime is that time less `now` in whole seconds.
 */
export const lifetimeOf = (url: string, now: Date): number => {
  const params = new URL(url).searchParams;
  const amzExpires = params.get("X-Amz-Expires");
  return amzExpires === null
    ? Number(params.get("Expires") ?? Number.NaN) - Math.floor(now.getTime() / 1000)
    : Number(amzExpires);
};
