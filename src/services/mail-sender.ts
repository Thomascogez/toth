import type { Effect } from "effect";
import { Context, Schema } from "effect";

import type { Domain } from "#/models/inbox";
import type { MailAddress } from "#/models/mail";

/** The most files one message carries: Cloudflare sends no message with more than 32. */
export const maxAttachments = 32;

/**
 * The most bytes a message's files hold together. Cloudflare sends a message
 * of at most 25 MiB, and SES one of at most 40 MB, files counted
 * base64-encoded, a third larger than they are. 18 MiB of files, the most
 * Cloudflare's own example attaches, leaves under half a MiB of Cloudflare's
 * limit for the bodies and headers.
 */
export const maxAttachmentBytes = 18 * 1024 * 1024;

/** The longest file name SES sends a file under. */
export const maxFilenameLength = 255;

/** The longest Content-Type SES sends a file with. */
export const maxMediaTypeLength = 78;

/**
 * The extensions SES refuses to send a file under, all 90 of them
 * (https://docs.aws.amazon.com/ses/latest/dg/attachments.html). Every
 * platform refuses them, so a message sends with the same files everywhere.
 */
const refusedExtensions = new Set(
  `ade adp app asp bas bat cer chm cmd com cpl crt csh der exe fxp gadget hlp hta inf ins isp
   its js jse ksh lib lnk mad maf mag mam maq mar mas mat mau mav maw mda mdb mde mdt mdw mdz
   msc msh msh1 msh2 mshxml msh1xml msh2xml msi msp mst ops pcd pif plg prf prg reg scf scr sct
   shb shs sys ps1 ps1xml ps2 ps2xml psc1 psc2 tmp url vb vbe vbs vps vsmacros vss vst vsw vxd
   ws wsc wsf wsh xnk`.split(/\s+/u),
);

/**
 * The extension of `filename` that mail services refuse to send, lowercased;
 * null when they send it. Trailing dots and spaces do not hide one: Windows
 * drops them from a file's name.
 */
export const refusedExtension = (filename: string): string | null => {
  const trimmed = filename.replace(/[. ]+$/u, "");
  const dot = trimmed.lastIndexOf(".");
  const extension = dot === -1 ? null : trimmed.slice(dot + 1).toLowerCase();
  return extension !== null && refusedExtensions.has(extension) ? extension : null;
};

/** A file a message carries, as a download rather than inline. */
export interface OutgoingAttachment {
  readonly filename: string;
  readonly mimeType: string;
  readonly content: Uint8Array;
}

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
  /** At most `maxAttachments`, of `maxAttachmentBytes` together, none with a `refusedExtension`. */
  readonly attachments: ReadonlyArray<OutgoingAttachment>;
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

export class MailSender extends Context.Service<
  MailSender,
  {
    /** The domain inboxes send from: `username@domain`. */
    readonly domain: Domain;
    /** Succeeds with the message's Message-ID, without angle brackets, once the service accepted it. */
    send(mail: OutgoingMail): Effect.Effect<{ readonly messageId: string }, MailSendFailed>;
  }
>()("toth/services/MailSender") {}
