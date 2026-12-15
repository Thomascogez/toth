import * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer } from "effect";

import type { MailAddress } from "#/models/mail";
import { threadingHeaders } from "#/outbound/threading-headers";
import { MailSender, MailSendFailed } from "#/services/mail-sender";
import type { OutgoingMail } from "#/services/mail-sender";
import { SendingDomain } from "./domains";

/** The most bytes Cloudflare takes in one header's value. */
const HEADER_LIMIT = 2048;

/** A mailbox as Cloudflare takes it, which encodes the name itself. */
const mailbox = (address: MailAddress) =>
  address.name === null ? address.address : { name: address.name, email: address.address };

export const cloudflareMessage = (mail: OutgoingMail): Cloudflare.Email.SendEmailMessage => {
  const message: Cloudflare.Email.SendEmailMessage = {
    from: mailbox(mail.from),
    replyTo: mailbox(mail.replyTo),
    to: [...mail.to],
    subject: mail.subject,
  };
  if (mail.cc.length > 0) {
    message.cc = [...mail.cc];
  }
  if (mail.bcc.length > 0) {
    message.bcc = [...mail.bcc];
  }
  if (mail.text !== null) {
    message.text = mail.text;
  }
  if (mail.html !== null) {
    message.html = mail.html;
  }
  if (mail.attachments.length > 0) {
    message.attachments = mail.attachments.map((attachment) => ({
      disposition: "attachment",
      filename: attachment.filename,
      type: attachment.mimeType,
      content: attachment.content,
    }));
  }
  const headers = threadingHeaders(mail, HEADER_LIMIT);
  if (headers.length > 0) {
    message.headers = Object.fromEntries(headers.map((header) => [header.name, header.value]));
  }
  return message;
};

export const mailSendFailed = (error: Cloudflare.Email.SendEmailError): MailSendFailed => {
  const cause: unknown = error.cause;
  const code =
    typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
      ? cause.code
      : "UNKNOWN";
  return new MailSendFailed({ code, reason: error.message });
};

/** Under `alchemy dev` and in tests, the local runtime keeps what is sent: nothing leaves the machine. */
export const MailSenderEmailSending = Layer.effect(
  MailSender,
  Effect.gen(function* () {
    const domain = yield* SendingDomain;
    const outbox = yield* Cloudflare.Email.Send(yield* Cloudflare.Email.SendEmail("Outbox"));

    return MailSender.of({
      domain,
      send: (mail) =>
        outbox.send(cloudflareMessage(mail)).pipe(
          Effect.map(({ messageId }) => ({ messageId: messageId.replaceAll(/^<|>$/gu, "") })),
          Effect.mapError(mailSendFailed),
          Effect.provide(RuntimeContext.phantom),
        ),
    });
  }),
).pipe(Layer.provide(Cloudflare.Email.SendBinding));
