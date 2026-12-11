import { Schema } from "effect";
import { compile } from "html-to-text";

import { AttachmentMeta } from "./attachment";

export class MailAddress extends Schema.Class<MailAddress>("MailAddress")({
  address: Schema.String,
  /** Its display name; null when the header gives none. */
  name: Schema.NullOr(Schema.String),
}) {}

/** A mailbox; an empty display name is none. */
export const mailAddress = (address: string, displayName: string | null) =>
  new MailAddress({ address, name: displayName === "" ? null : displayName });

export class MailSummary extends Schema.Class<MailSummary>("MailSummary")({
  id: Schema.String,
  inboxId: Schema.String,
  /** Every message is in exactly one thread of its inbox. */
  threadId: Schema.String,
  direction: Schema.Literals(["received", "sent"]),
  /**
   * Received: the From header, else the envelope sender, whose address is
   * empty for a bounce. Sent: the inbox.
   */
  from: MailAddress,
  to: Schema.Array(MailAddress),
  cc: Schema.Array(MailAddress),
  /** Where answers go, when not to `from`. */
  replyTo: Schema.Array(MailAddress),
  subject: Schema.String,
  snippet: Schema.String,
  /** When it was received, or sent. */
  receivedAt: Schema.Date,
  read: Schema.Boolean,
  /** Its Message-ID header, without angle brackets; null when it has none. */
  internetMessageId: Schema.NullOr(Schema.String),
  /** By file name. */
  attachments: Schema.Array(AttachmentMeta),
}) {}

export class Mail extends MailSummary.extend<Mail>("Mail")({
  /** Received: the text body, else the text of the HTML body. */
  text: Schema.NullOr(Schema.String),
  html: Schema.NullOr(Schema.String),
}) {}

export class MailPage extends Schema.Class<MailPage>("MailPage")({
  messages: Schema.Array(MailSummary),
  nextCursor: Schema.NullOr(Schema.String),
}) {}

/**
 * The text a mail client shows for an HTML body: no markup, styles, scripts or
 * images, each link followed by its address unless its text is the address,
 * and lines left unwrapped. Every table is laid out in columns, and no cell
 * wraps: email layouts nest whole messages in tables.
 */
export const textOfHtml: (html: string) => string = compile({
  wordwrap: false,
  selectors: [
    ...["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({
      selector,
      options: { uppercase: false },
    })),
    { selector: "a", options: { hideLinkHrefIfSameAsText: true } },
    { selector: "img", format: "skip" },
    {
      selector: "table",
      format: "dataTable",
      options: { maxColumnWidth: 10_000, uppercaseHeaderCells: false },
    },
  ],
});

/** The start of a message's text, for listings: from its text body, else its HTML's text. */
export const snippetOf = (text: string | null, html: string | null): string =>
  (text ?? (html === null ? "" : textOfHtml(html))).replaceAll(/\s+/gu, " ").trim().slice(0, 200);
