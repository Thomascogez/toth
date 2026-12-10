/** What a message's mail headers say about the messages it belongs with. */
interface MessageLinks {
  /** Its Message-ID header, without angle brackets; null when it has none. */
  readonly messageId: string | null;
  /** The ids it names in References then In-Reply-To, once each, never `messageId`. */
  readonly references: ReadonlyArray<string>;
}

/**
 * The ids a Message-ID, In-Reply-To or References header names, without
 * angle brackets, in order, once each. Each id is the inside of a `<…>`
 * token, wherever folding or comments put it, and an empty `<>` names none.
 * Only a header without any bracket, as some mailers send, gives its
 * whitespace-separated words.
 */
const messageIdsIn = (header: string | undefined): Array<string> => {
  if (header === undefined) {
    return [];
  }
  const ids = header.includes("<")
    ? [...header.matchAll(/<([^<>]*)>/gu)].map(([, id]) => id?.trim() ?? "")
    : header.split(/\s+/u);
  return [...new Set(ids.filter((id) => id !== ""))];
};

export const messageLinks = (headers: {
  readonly messageId?: string | undefined;
  readonly inReplyTo?: string | undefined;
  readonly references?: string | undefined;
}): MessageLinks => {
  const [messageId = null] = messageIdsIn(headers.messageId);
  const references = new Set([
    ...messageIdsIn(headers.references),
    ...messageIdsIn(headers.inReplyTo),
  ]);
  if (messageId !== null) {
    references.delete(messageId);
  }
  return { messageId, references: [...references] };
};
