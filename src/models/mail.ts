import { Schema } from "effect";

import { AttachmentMeta } from "./attachment";

export class MailSummary extends Schema.Class<MailSummary>("MailSummary")({
  id: Schema.String,
  inboxId: Schema.String,
  /** Every message is in exactly one thread of its inbox. */
  threadId: Schema.String,
  from: Schema.String,
  to: Schema.String,
  subject: Schema.String,
  snippet: Schema.String,
  receivedAt: Schema.Date,
  read: Schema.Boolean,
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
