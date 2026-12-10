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
    expect(message).not.toHaveProperty("html");
    expect(message).not.toHaveProperty("cc");
    expect(message).not.toHaveProperty("bcc");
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

  // Some mailers write ids without brackets, which can name no Message-ID.
  it("should leave out ids that are not Message-IDs", () => {
    const message = cloudflareMessage(
      outgoing({ inReplyTo: "abc123", references: ["a@example.org", "abc123"] }),
    );

    expect(message.headers).toEqual({ References: "<a@example.org>" });
  });

  it("should leave out reply headers on a new message", () => {
    const message = cloudflareMessage(outgoing());

    expect(message).not.toHaveProperty(["headers", "In-Reply-To"]);
    expect(message).not.toHaveProperty(["headers", "References"]);
  });

  // The first id and ids 87 to 199 take 2,036 bytes; adding id 86 would take 2,053.
  it("should keep References within 2,048 bytes, keeping the first and latest ids", () => {
    const ids = Array.from({ length: 200 }, (_, index) => `${index}@example.org`);

    const { headers } = cloudflareMessage(
      outgoing({ inReplyTo: "199@example.org", references: ids }),
    );

    const kept = [0, ...Array.from({ length: 113 }, (_, index) => 87 + index)];
    expect(headers?.["References"]).toBe(kept.map((id) => `<${id}@example.org>`).join(" "));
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
