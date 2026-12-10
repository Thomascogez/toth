import { Base64 } from "effect/encoding";

export interface Attachment {
  /** Omitted: the part names no file. */
  readonly filename?: string;
  readonly mimeType: string;
  readonly content: string | Uint8Array;
}

export interface Message {
  /**
   * Header From, and the envelope sender unless `envelope` names another.
   * Null: the message has no From header.
   */
  readonly from: string | null;
  /** Header To, and the envelope recipient unless `envelope` names another. */
  readonly to: string;
  readonly cc?: string;
  readonly replyTo?: string;
  /** The SMTP envelope, where it differs from the headers, as for Bcc. */
  readonly envelope?: { readonly from?: string; readonly to?: string };
  /** Omitted: the message has no Subject header. */
  readonly subject?: string;
  /** The Message-ID header, as written: a fresh one when omitted. */
  readonly messageId?: string;
  readonly inReplyTo?: string;
  /** The References header, as written: fold a long one with CRLF and a space. */
  readonly references?: string;
  readonly text?: string;
  readonly html?: string;
  readonly attachments?: ReadonlyArray<Attachment>;
}

/** Who `message` travels from and to: what mail services route by. */
export const envelopeOf = (message: Message) => ({
  from: message.envelope?.from ?? message.from ?? "",
  to: message.envelope?.to ?? message.to,
});

/** One MIME part: its header lines, a blank line, then its body lines. */
type Part = ReadonlyArray<string>;

const multipart = (subtype: "alternative" | "mixed", parts: ReadonlyArray<Part>): Part => {
  const boundary = `part-${crypto.randomUUID()}`;
  return [
    `Content-Type: multipart/${subtype}; boundary="${boundary}"`,
    "",
    ...parts.flatMap((part) => [`--${boundary}`, ...part]),
    `--${boundary}--`,
  ];
};

const textPart = (mimeType: string, content: string): Part => [
  `Content-Type: ${mimeType}; charset=utf-8`,
  "",
  content,
];

const attachmentPart = (attachment: Attachment): Part => [
  `Content-Type: ${attachment.mimeType}`,
  attachment.filename === undefined
    ? "Content-Disposition: attachment"
    : `Content-Disposition: attachment; filename="${attachment.filename.replaceAll(/["\\]/gu, String.raw`\$&`)}"`,
  "Content-Transfer-Encoding: base64",
  "",
  Base64.encode(attachment.content),
];

const bodyOf = (message: Message): Part => {
  const alternatives = [
    ...(message.text === undefined ? [] : [textPart("text/plain", message.text)]),
    ...(message.html === undefined ? [] : [textPart("text/html", message.html)]),
  ];
  const [only] = alternatives;
  const body =
    alternatives.length > 1
      ? multipart("alternative", alternatives)
      : (only ?? textPart("text/plain", ""));
  const attachments = message.attachments ?? [];
  return attachments.length === 0
    ? body
    : multipart("mixed", [body, ...attachments.map((attachment) => attachmentPart(attachment))]);
};

/**
 * The RFC 5322 source of `message`. It carries a Message-ID because mail
 * services refuse mail without one.
 */
export const rfc822 = (message: Message): string =>
  [
    ...(message.from === null ? [] : [`From: ${message.from}`]),
    `To: ${message.to}`,
    ...(message.cc === undefined ? [] : [`Cc: ${message.cc}`]),
    ...(message.replyTo === undefined ? [] : [`Reply-To: ${message.replyTo}`]),
    ...(message.subject === undefined ? [] : [`Subject: ${message.subject}`]),
    `Message-ID: ${message.messageId ?? `<${crypto.randomUUID()}@test.invalid>`}`,
    ...(message.inReplyTo === undefined ? [] : [`In-Reply-To: ${message.inReplyTo}`]),
    ...(message.references === undefined ? [] : [`References: ${message.references}`]),
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    ...bodyOf(message),
    "",
  ].join("\r\n");
