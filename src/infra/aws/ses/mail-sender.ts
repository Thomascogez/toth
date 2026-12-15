import * as SES from "@alchemy.run/aws/SES";
import type {
  Body,
  Destination,
  Message,
  SendEmailError,
  SendEmailRequest,
} from "@distilled.cloud/aws/sesv2";
import { Config, Effect, Layer } from "effect";

import type { MailAddress } from "#/models/mail";
import { threadingHeaders } from "#/outbound/threading-headers";
import { MailSender, MailSendFailed } from "#/services/mail-sender";
import type { OutgoingMail } from "#/services/mail-sender";
import { SendingDomain } from "./domains";
import { SendingIdentity } from "./identity";

/**
 * The most characters SESv2 takes in a threading header's value. Its
 * `MessageHeader` reference (https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_MessageHeader.html)
 * allows a value of no more than 995 printable ASCII characters, and a name
 * and value together of no more than 996: 996 less "References" (10) is 986.
 */
const HEADER_LIMIT = 986;

/**
 * A mailbox as SES takes it. A name of plain words goes as it is, and any
 * other as an encoded word (RFC 2047), never a quoted string: floci reads the
 * identity a send is authorized against up to the first quote of the From
 * address, and denies a send from a quoted name.
 */
const mailbox = ({ address, name: displayName }: MailAddress) => {
  if (displayName === null) {
    return address;
  }
  const display = /^[\w !#$%&'*+/=?^`{|}~-]+$/u.test(displayName)
    ? displayName
    : `=?UTF-8?B?${btoa(String.fromCodePoint(...new TextEncoder().encode(displayName)))}?=`;
  return `${display} <${address}>`;
};

/** The charset's name as SES documents it: it takes `UTF-8`, not `utf8`. */
// oxlint-disable-next-line unicorn/text-encoding-identifier-case -- SES's spelling
const CHARSET = "UTF-8";

const text = (data: string) => ({ Data: data, Charset: CHARSET });

/**
 * The request that sends `mail`: a simple message, which SES builds the MIME
 * of, files included.
 */
export const sendEmailRequest = (mail: OutgoingMail): SendEmailRequest => {
  const destination: Destination = { ToAddresses: [...mail.to] };
  if (mail.cc.length > 0) {
    destination.CcAddresses = [...mail.cc];
  }
  if (mail.bcc.length > 0) {
    destination.BccAddresses = [...mail.bcc];
  }
  const body: Body = {};
  if (mail.text !== null) {
    body.Text = text(mail.text);
  }
  if (mail.html !== null) {
    body.Html = text(mail.html);
  }
  const message: Message = { Subject: text(mail.subject), Body: body };
  const headers = threadingHeaders(mail, HEADER_LIMIT);
  if (headers.length > 0) {
    message.Headers = headers.map((header) => ({ Name: header.name, Value: header.value }));
  }
  if (mail.attachments.length > 0) {
    // SES would encode a file as 7-bit text unless told otherwise.
    message.Attachments = mail.attachments.map((attachment) => ({
      FileName: attachment.filename,
      ContentType: attachment.mimeType,
      ContentDisposition: "ATTACHMENT",
      ContentTransferEncoding: "BASE64",
      RawContent: attachment.content,
    }));
  }
  return {
    FromEmailAddress: mailbox(mail.from),
    ReplyToAddresses: [mailbox(mail.replyTo)],
    Destination: destination,
    Content: { Simple: message },
  };
};

/**
 * The Message-ID SES gives a message it sent, as recipients see it, without
 * angle brackets: SES's message id, at its region's domain.
 */
const messageIdHeader = (sesMessageId: string, region: string) =>
  region === "us-east-1"
    ? `${sesMessageId}@email.amazonses.com`
    : `${sesMessageId}@${region}.amazonses.com`;

const nonEmpty = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : undefined;

const mailSendFailed = (error: SendEmailError): MailSendFailed =>
  new MailSendFailed({
    // oxlint-disable-next-line no-underscore-dangle -- Effect's tag of an error
    code: nonEmpty(error._tag) ?? nonEmpty(error.name) ?? "UNKNOWN",
    reason: nonEmpty(error.message) ?? "SES refused the message without a reason",
  });

/**
 * The Lambda's region is read when it sends, not when it starts: Lambda sets
 * `AWS_REGION` itself, so Alchemy must not bind it into the function.
 */
export const makeMailSenderSes = (identity: SES.EmailIdentity) =>
  Effect.gen(function* () {
    const domain = yield* SendingDomain;
    const sendEmail = yield* SES.SendEmail(identity);

    return MailSender.of({
      domain,
      send: (mail) =>
        Effect.gen(function* () {
          const region = yield* Config.String("AWS_REGION").pipe(Effect.orDie);
          const { MessageId } = yield* sendEmail(sendEmailRequest(mail)).pipe(
            Effect.mapError(mailSendFailed),
          );
          if (MessageId === undefined) {
            return yield* Effect.die(new Error("SES sent the message without naming it"));
          }
          return { messageId: messageIdHeader(MessageId, region) };
        }),
    });
  });

export const MailSenderSes = Layer.effect(
  MailSender,
  Effect.flatMap(SendingIdentity, makeMailSenderSes),
).pipe(Layer.provide(SES.SendEmailHttp));
