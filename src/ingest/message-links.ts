import type { MessageLinks } from "#/services/message-storage";

/**
 * The ids a Message-ID, In-Reply-To or References header names, without
 * angle brackets, in order, once each. Each id is the inside of a `<…>`
 * token, wherever folding or comments put it, and an empty `<>` names none.
 * Only a header without any bracket, as some mailers send, gives its
 * whitespace-separated words.
 */
export const messageIdsIn = (header: string | undefined): Array<string> => {
  if (header === undefined) {
    return [];
  }
  const ids = header.includes("<")
    ? [...header.matchAll(/<([^<>]*)>/gu)].map(([, id]) => id?.trim() ?? "")
    : header.split(/\s+/u);
  return [...new Set(ids.filter((id) => id !== ""))];
};

/** What a message's headers say about the messages it belongs with. */
export const messageLinks = (headers: {
  readonly messageId?: string | undefined;
  readonly inReplyTo?: string | undefined;
  readonly references?: string | undefined;
}): MessageLinks => {
  const [messageId = null] = messageIdsIn(headers.messageId);
  const references = new Set([
    ...messageIdsIn(headers.inReplyTo),
    ...messageIdsIn(headers.references),
  ]);
  if (messageId !== null) {
    references.delete(messageId);
  }
  return { messageId, references: [...references] };
};
