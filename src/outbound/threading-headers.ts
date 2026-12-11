import type { OutgoingMail } from "#/services/mail-sender";

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

/**
 * Whether `id` can go in a header as a Message-ID. Ids some mailers write
 * without brackets can be any word, which a mail service could refuse, and
 * SES refuses a header value that is not printable ASCII (RFC 6532 lets a
 * Message-ID be UTF-8).
 */
const isMessageId = (id: string) => /^[!-;=?A-~]+@[!-;=?A-~]+$/u.test(id);

/**
 * A long conversation keeps its first id, which names where it started, and
 * as many of the latest as fit, as RFC 5322 suggests.
 */
const referencesHeader = (references: ReadonlyArray<string>, limit: number) => {
  const [first, ...rest] = references.flatMap((id) => (isMessageId(id) ? [`<${id}>`] : []));
  if (first === undefined) {
    return;
  }
  const latest: Array<string> = [];
  let size = byteLength(first);
  for (const id of rest.toReversed()) {
    size += 1 + byteLength(id);
    if (size > limit) {
      break;
    }
    latest.unshift(id);
  }
  return [first, ...latest].join(" ");
};

/**
 * The headers that thread `mail` at its recipients, with `References` kept
 * within `limit` bytes, the mail service's limit on a header's value. Ids
 * that are not Message-IDs are left out. Every platform threads its mail the
 * same way.
 */
export const threadingHeaders = (
  mail: Pick<OutgoingMail, "inReplyTo" | "references">,
  limit: number,
) => {
  const headers: Array<{ readonly name: "In-Reply-To" | "References"; readonly value: string }> =
    [];
  if (mail.inReplyTo !== null && isMessageId(mail.inReplyTo)) {
    headers.push({ name: "In-Reply-To", value: `<${mail.inReplyTo}>` });
  }
  const references = referencesHeader(mail.references, limit);
  if (references !== undefined) {
    headers.push({ name: "References", value: references });
  }
  return headers;
};
