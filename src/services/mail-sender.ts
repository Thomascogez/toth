import type { Effect } from "effect";
import { Context, Schema } from "effect";

import type { Domain } from "#/models/inbox";
import type { MailAddress } from "#/models/mail";

/** A message for the mail service to send, every header decided. */
export interface OutgoingMail {
  readonly from: MailAddress;
  readonly replyTo: MailAddress;
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
  readonly bcc: ReadonlyArray<string>;
  readonly subject: string;
  readonly text: string | null;
  readonly html: string | null;
  /** The Message-ID it answers, without angle brackets. */
  readonly inReplyTo: string | null;
  /** The Message-IDs of its conversation, oldest first, without angle brackets. */
  readonly references: ReadonlyArray<string>;
}

/** The mail service refused the message, or could not be reached. */
export class MailSendFailed extends Schema.TaggedError<MailSendFailed>()("MailSendFailed", {
  /** The service's code for the reason, such as `E_RECIPIENT_SUPPRESSED`; `UNKNOWN` without one. */
  code: Schema.String,
  /**
   * The service's words. Not named `message`: the MCP server would send agents
   * an error's message alone, without its tag and code.
   */
  reason: Schema.String,
}) {}

/** Sends mail from the inboxes' sending domain. */
export class MailSender extends Context.Service<
  MailSender,
  {
    /** The domain inboxes send from: `username@domain`. */
    readonly domain: Domain;
    /** Succeeds with the message's Message-ID, without angle brackets, once the service accepted it. */
    send(mail: OutgoingMail): Effect.Effect<{ readonly messageId: string }, MailSendFailed>;
  }
>()("toth/services/MailSender") {}
