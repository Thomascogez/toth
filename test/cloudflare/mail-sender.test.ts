import * as Cloudflare from "@alchemy.run/cloudflare";
import { describe, expect, it } from "@effect/vitest";

import { cloudflareMessage, mailSendFailed } from "#/infra/cloudflare/email/mail-sender";
import { MailAddress } from "#/models/mail";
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

describe("Cloudflare Email Sending", () => {
  it("should send from and reply to the inbox by name", () => {
    const message = cloudflareMessage(
      outgoing({
        from: new MailAddress({ address: "support@mail.example.com", name: 'Ünïcode "quoted"' }),
        replyTo: new MailAddress({ address: "support@example.com", name: 'Ünïcode "quoted"' }),
      }),
    );

    expect(message).toMatchObject({
      from: { email: "support@mail.example.com", name: 'Ünïcode "quoted"' },
      replyTo: { email: "support@example.com", name: 'Ünïcode "quoted"' },
    });
  });

  it("should send an address alone when the inbox has no name", () => {
    const message = cloudflareMessage(
      outgoing({
        from: new MailAddress({ address: "support@mail.example.com", name: null }),
        replyTo: new MailAddress({ address: "support@example.com", name: null }),
      }),
    );

    expect(message).toMatchObject({
      from: "support@mail.example.com",
      replyTo: "support@example.com",
    });
  });

  it("should send to, cc and bcc, with the bodies it has", () => {
    const message = cloudflareMessage(
      outgoing({ cc: ["carol@example.org"], bcc: ["dave@example.org"], html: "<p>Hello.</p>" }),
    );

    expect(message).toMatchObject({
      to: ["alice@example.org"],
      cc: ["carol@example.org"],
      bcc: ["dave@example.org"],
      subject: "Plan",
      text: "Hello.",
      html: "<p>Hello.</p>",
    });
  });

  it("should leave out the html and copies a message lacks", () => {
    const message = cloudflareMessage(outgoing());

    expect(message).toMatchObject({ text: "Hello." });
    expect(message.html).toBeUndefined();
    expect(message.cc).toBeUndefined();
    expect(message.bcc).toBeUndefined();
  });

  it("should name the message it answers in In-Reply-To and References", () => {
    const message = cloudflareMessage(
      outgoing({ inReplyTo: "b@example.org", references: ["a@example.org", "b@example.org"] }),
    );

    expect(message.headers).toEqual({
      "In-Reply-To": "<b@example.org>",
      References: "<a@example.org> <b@example.org>",
    });
  });

  it("should send no headers on a new message", () => {
    expect(cloudflareMessage(outgoing()).headers).toBeUndefined();
  });

  it("should keep References within Cloudflare's 2,048 bytes, keeping the first and latest ids", () => {
    const ids = Array.from({ length: 200 }, (_, index) => `${index}@example.org`);

    const { headers } = cloudflareMessage(
      outgoing({ inReplyTo: "199@example.org", references: ids }),
    );

    const value = String(headers?.["References"]);
    expect(new TextEncoder().encode(value).byteLength).toBeLessThanOrEqual(2048);
    expect(value).toMatch(/^<0@example\.org> .*<199@example\.org>$/u);
  });

  it("should attach each file as a download, with its name, type and bytes", () => {
    const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
    const message = cloudflareMessage(
      outgoing({
        attachments: [
          { filename: "report.pdf", mimeType: "application/pdf", content: pdf },
          { filename: "notes.txt", mimeType: "text/plain", content: Uint8Array.from([0x68]) },
        ],
      }),
    );

    expect(message.attachments).toEqual([
      { disposition: "attachment", filename: "report.pdf", type: "application/pdf", content: pdf },
      {
        disposition: "attachment",
        filename: "notes.txt",
        type: "text/plain",
        content: Uint8Array.from([0x68]),
      },
    ]);
  });

  it("should attach nothing to a message without files", () => {
    expect(cloudflareMessage(outgoing()).attachments).toBeUndefined();
  });

  it("should report Cloudflare's error code", () => {
    const failure = mailSendFailed(
      new Cloudflare.Email.SendEmailError({
        message: "recipient is suppressed",
        cause: Object.assign(new Error("recipient is suppressed"), {
          code: "E_RECIPIENT_SUPPRESSED",
        }),
      }),
    );

    expect(failure).toMatchObject({
      code: "E_RECIPIENT_SUPPRESSED",
      reason: "recipient is suppressed",
    });
  });

  it("should report an error without a code as UNKNOWN", () => {
    const failure = mailSendFailed(
      new Cloudflare.Email.SendEmailError({
        message: "network down",
        cause: new Error("network down"),
      }),
    );

    expect(failure).toMatchObject({ code: "UNKNOWN", reason: "network down" });
  });
});
