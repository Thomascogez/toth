import * as SES from "@alchemy.run/aws/SES";
import type { SendEmailRequest } from "@distilled.cloud/aws/sesv2";
import { MessageRejected } from "@distilled.cloud/aws/sesv2";
import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";

import { makeMailSenderSes, sendEmailRequest } from "#/infra/aws/ses/mail-sender";
import { MailAddress } from "#/models/mail";
import { MailSendFailed } from "#/services/mail-sender";
import type { OutgoingMail } from "#/services/mail-sender";

const outgoing = (mail: Partial<OutgoingMail> = {}): OutgoingMail => ({
  from: new MailAddress({ address: "support@mail.example.com", name: "Support" }),
  replyTo: new MailAddress({ address: "support@example.com", name: "Support" }),
  to: ["alice@example.org"],
  cc: [],
  bcc: [],
  subject: "Plan",
  text: "Hello.",
  html: null,
  inReplyTo: null,
  references: [],
  attachments: [],
  ...mail,
});

// oxlint-disable-next-line no-unsafe-type-assertion -- the stand-in for SendEmail ignores its identity
const identity = {} as SES.EmailIdentity;

// oxlint-disable-next-line unicorn/text-encoding-identifier-case -- SES's spelling
const charset = "UTF-8";

const senderWith = (
  options: { readonly refuse?: boolean | "nameless"; readonly region?: string } = {},
) => {
  const sent: Array<SendEmailRequest> = [];
  const sendEmail = Layer.succeed(SES.SendEmail, () =>
    Effect.succeed((request: SendEmailRequest) =>
      options.refuse === "nameless"
        ? // oxlint-disable-next-line no-unsafe-type-assertion -- an error of no kind SES's client names
          Effect.fail({} as MessageRejected)
        : options.refuse === true
          ? Effect.fail(new MessageRejected({ message: "Email address is not verified." }))
          : Effect.sync(() => {
              sent.push(request);
              return { MessageId: "0100abc" };
            }),
    ),
  );
  const settings = ConfigProvider.layer(
    ConfigProvider.fromUnknown({
      AWS_EMAIL_SENDING_DOMAIN: "mail.example.com",
      AWS_REGION: options.region ?? "us-east-1",
    }),
  );
  const sender = makeMailSenderSes(identity).pipe(
    Effect.provide(sendEmail),
    Effect.provide(settings),
  );
  return { sender, sent, settings };
};

describe("sendEmailRequest", () => {
  it("should send from the inbox's address with its name, and reply to the inbox", () => {
    const request = sendEmailRequest(outgoing());

    expect(request.FromEmailAddress).toBe("Support <support@mail.example.com>");
    expect(request.ReplyToAddresses).toEqual(["Support <support@example.com>"]);
  });

  it("should send an address alone when the inbox has no name, and encode a name of more than plain words", () => {
    expect(
      sendEmailRequest(
        outgoing({ from: new MailAddress({ address: "support@mail.example.com", name: null }) }),
      ).FromEmailAddress,
    ).toBe("support@mail.example.com");
    expect(
      sendEmailRequest(
        outgoing({
          from: new MailAddress({ address: "support@mail.example.com", name: 'Say "hi"' }),
        }),
      ).FromEmailAddress,
    ).toBe("=?UTF-8?B?U2F5ICJoaSI=?= <support@mail.example.com>");
    expect(
      sendEmailRequest(
        outgoing({ from: new MailAddress({ address: "support@mail.example.com", name: "Ünï" }) }),
      ).FromEmailAddress,
    ).toBe("=?UTF-8?B?w5xuw68=?= <support@mail.example.com>");
  });

  it("should put To, Cc and Bcc in the destination", () => {
    const request = sendEmailRequest(
      outgoing({ cc: ["carol@example.org"], bcc: ["dave@example.org"] }),
    );

    expect(request.Destination).toEqual({
      ToAddresses: ["alice@example.org"],
      CcAddresses: ["carol@example.org"],
      BccAddresses: ["dave@example.org"],
    });
  });

  it("should carry In-Reply-To and References as headers, with angle brackets", () => {
    const request = sendEmailRequest(outgoing({ inReplyTo: "a@x", references: ["a@x", "b@x"] }));

    expect(request.Content?.Simple?.Headers).toEqual([
      { Name: "In-Reply-To", Value: "<a@x>" },
      { Name: "References", Value: "<a@x> <b@x>" },
    ]);
  });

  it("should send no threading headers for a new conversation", () => {
    const request = sendEmailRequest(outgoing());

    expect(request.Content?.Simple?.Headers).toBeUndefined();
  });

  it("should keep a long conversation's References within SES's limit, first and latest ids kept", () => {
    const ids = Array.from({ length: 100 }, (_, index) => `${index}@example.org`);

    const request = sendEmailRequest(outgoing({ inReplyTo: "99@example.org", references: ids }));

    const value = request.Content?.Simple?.Headers?.find(
      ({ Name }) => Name === "References",
    )?.Value;
    expect(value?.length).toBeLessThanOrEqual(986);
    expect(value?.startsWith("<0@example.org> ")).toBe(true);
    expect(value?.endsWith("<99@example.org>")).toBe(true);
  });

  // SES encodes a file as 7-bit text unless told otherwise, which binary bytes are not.
  it("should attach each file as a base64-encoded download, with its name and type", () => {
    const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
    const request = sendEmailRequest(
      outgoing({
        attachments: [{ filename: "report.pdf", mimeType: "application/pdf", content: pdf }],
      }),
    );

    expect(request.Content.Simple?.Attachments).toEqual([
      {
        FileName: "report.pdf",
        ContentType: "application/pdf",
        ContentDisposition: "ATTACHMENT",
        ContentTransferEncoding: "BASE64",
        RawContent: pdf,
      },
    ]);
  });

  it("should attach nothing to a message without files", () => {
    expect(sendEmailRequest(outgoing()).Content.Simple?.Attachments).toBeUndefined();
  });

  it("should send text, HTML or both as the message has them", () => {
    expect(sendEmailRequest(outgoing()).Content?.Simple?.Body).toEqual({
      Text: { Data: "Hello.", Charset: charset },
    });
    expect(
      sendEmailRequest(outgoing({ text: null, html: "<p>Hi</p>" })).Content?.Simple?.Body,
    ).toEqual({ Html: { Data: "<p>Hi</p>", Charset: charset } });
    expect(sendEmailRequest(outgoing({ html: "<p>Hi</p>" })).Content?.Simple?.Body).toEqual({
      Text: { Data: "Hello.", Charset: charset },
      Html: { Data: "<p>Hi</p>", Charset: charset },
    });
    expect(sendEmailRequest(outgoing()).Content?.Simple?.Subject).toEqual({
      Data: "Plan",
      Charset: charset,
    });
  });
});

describe("MailSenderSes", () => {
  it.effect("should send the mail once and answer with the Message-ID its region gives it", () =>
    Effect.gen(function* () {
      const { sender, sent, settings } = senderWith({ region: "eu-west-1" });

      const result = yield* (yield* sender).send(outgoing()).pipe(Effect.provide(settings));

      expect(sent).toMatchObject([{ Destination: { ToAddresses: ["alice@example.org"] } }]);
      expect(result).toEqual({ messageId: "0100abc@eu-west-1.amazonses.com" });
    }),
  );

  it.effect("should answer with a Message-ID naming no region in us-east-1", () =>
    Effect.gen(function* () {
      const { sender, settings } = senderWith({ region: "us-east-1" });

      const result = yield* (yield* sender).send(outgoing()).pipe(Effect.provide(settings));

      expect(result).toEqual({ messageId: "0100abc@email.amazonses.com" });
    }),
  );

  it.effect("should report SES's refusal with its code and reason", () =>
    Effect.gen(function* () {
      const { sender, settings } = senderWith({ refuse: true });

      const failure = yield* Effect.flip(
        (yield* sender).send(outgoing()).pipe(Effect.provide(settings)),
      );

      expect(failure).toEqual(
        new MailSendFailed({ code: "MessageRejected", reason: "Email address is not verified." }),
      );
    }),
  );

  it.effect("should report an SES failure without a code as UNKNOWN", () =>
    Effect.gen(function* () {
      const { sender, settings } = senderWith({ refuse: "nameless" });

      const failure = yield* Effect.flip(
        (yield* sender).send(outgoing()).pipe(Effect.provide(settings)),
      );

      expect(failure).toMatchObject({ _tag: "MailSendFailed", code: "UNKNOWN" });
      expect(failure.reason).not.toBe("");
    }),
  );
});
