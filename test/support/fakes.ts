import type { Context } from "effect";
import { Effect, Layer, Schema } from "effect";

import { Domain, Inbox } from "#/models/inbox";
import { AttachmentStorage } from "#/services/attachment-storage";
import { Authentication } from "#/services/authentication";
import { InboxNotFound, InboxStorage } from "#/services/inbox-storage";
import { MailDomain } from "#/services/mail-domain";
import { MailSender } from "#/services/mail-sender";
import { MessageStorage } from "#/services/message-storage";

export const inbox = new Inbox({
  id: "inbox",
  domain: "example.com",
  username: "support",
  name: "Support",
  createdAt: new Date(0),
});

const unused = () => Effect.die(new Error("The test did not expect this call"));

/** What a test's fakes do beyond the defaults: every call it leaves out dies. */
export interface FakeWorld {
  readonly inbox?: Inbox;
  readonly sender?: Partial<Context.Service.Shape<typeof MailSender>>;
  readonly messages?: Partial<Context.Service.Shape<typeof MessageStorage>>;
  readonly inboxes?: Partial<Context.Service.Shape<typeof InboxStorage>>;
  readonly attachments?: Partial<Context.Service.Shape<typeof AttachmentStorage>>;
}

/**
 * Every service, in memory: callers are admitted, `inbox` is the only inbox,
 * and mail goes from `mail.example.com`.
 */
export const fakeServices = (world: FakeWorld = {}) => {
  const stored = world.inbox ?? inbox;
  return Layer.mergeAll(
    Layer.succeed(Authentication, Authentication.of({ authenticate: () => Effect.void })),
    Layer.succeed(MailDomain, MailDomain.of({ domain: Schema.decodeSync(Domain)(stored.domain) })),
    Layer.succeed(
      InboxStorage,
      InboxStorage.of({
        get: (inboxId) =>
          inboxId === stored.id
            ? Effect.succeed(stored)
            : Effect.fail(new InboxNotFound({ inboxId })),
        list: unused,
        findByAddress: unused,
        create: unused,
        ...world.inboxes,
      }),
    ),
    Layer.succeed(
      AttachmentStorage,
      AttachmentStorage.of({
        put: unused,
        downloadUrl: unused,
        uploadUrl: unused,
        stat: unused,
        read: unused,
        remove: unused,
        ...world.attachments,
      }),
    ),
    Layer.succeed(
      MessageStorage,
      MessageStorage.of({
        append: unused,
        get: unused,
        references: unused,
        list: unused,
        listThreads: unused,
        setRead: unused,
        getAttachment: unused,
        ...world.messages,
      }),
    ),
    Layer.succeed(
      MailSender,
      MailSender.of({
        domain: Schema.decodeSync(Domain)("mail.example.com"),
        send: unused,
        ...world.sender,
      }),
    ),
  );
};
