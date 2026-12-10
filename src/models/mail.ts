import { Schema } from "effect";

import { AttachmentMeta } from "./attachment";

/** A mailbox as a mail header names it. */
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
  text: Schema.NullOr(Schema.String),
  html: Schema.NullOr(Schema.String),
}) {}

export class MailPage extends Schema.Class<MailPage>("MailPage")({
  messages: Schema.Array(MailSummary),
  nextCursor: Schema.NullOr(Schema.String),
}) {}

/** The start of a message's text, for listings: from its text body, else its HTML. */
export const snippetOf = (text: string | null, html: string | null): string =>
  (text ?? html?.replaceAll(/<[^>]*>/gu, " ") ?? "").replaceAll(/\s+/gu, " ").trim().slice(0, 200);
