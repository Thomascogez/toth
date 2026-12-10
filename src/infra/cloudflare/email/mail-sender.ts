import * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer } from "effect";

import type { MailAddress } from "#/models/mail";
import { MailSender, MailSendFailed } from "#/services/mail-sender";
import type { OutgoingMail } from "#/services/mail-sender";
import { SendingDomain } from "./domains";

/** The most bytes Cloudflare takes in one header's value. */
const HEADER_LIMIT = 2048;

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

/**
 * Whether `id` can go in a header as a Message-ID. Ids some mailers write
 * without brackets can be any word, which Cloudflare could refuse.
 */
const isMessageId = (id: string) => /^[^\s<>@]+@[^\s<>@]+$/u.test(id);

/** A mailbox as Cloudflare takes it, which encodes the name itself. */
const mailbox = (address: MailAddress) =>
  address.name === null ? address.address : { name: address.name, email: address.address };

/**
 * A References header within Cloudflare's limit. A long conversation keeps
 * its first id, which names where it started, and as many of the latest as
 * fit, as RFC 5322 suggests.
 */
const referencesHeader = (references: ReadonlyArray<string>): string | undefined => {
  const [first, ...rest] = references.flatMap((id) => (isMessageId(id) ? [`<${id}>`] : []));
  if (first === undefined) {
    return undefined;
  }
  const latest: Array<string> = [];
  let size = byteLength(first);
  for (const id of rest.toReversed()) {
    size += 1 + byteLength(id);
    if (size > HEADER_LIMIT) {
      break;
    }
    latest.unshift(id);
  }
  return [first, ...latest].join(" ");
};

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
  const headers: Record<string, string> = {};
  if (mail.inReplyTo !== null && isMessageId(mail.inReplyTo)) {
    headers["In-Reply-To"] = `<${mail.inReplyTo}>`;
  }
  const references = referencesHeader(mail.references);
  if (references !== undefined) {
    headers["References"] = references;
  }
  if (Object.keys(headers).length > 0) {
    message.headers = headers;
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
