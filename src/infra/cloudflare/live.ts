import { Layer } from "effect";

import { AuthenticationAccess } from "./access/authentication";
import { InboxStorageD1 } from "./d1/inbox-storage";
import { MailDomainEmailRouting } from "./email/mail-domain";
import { MessageStorageDo } from "./inbox-do/message-storage";
import { AttachmentStorageR2 } from "./r2/attachment-storage";

/**
 * Every service on Cloudflare: the mail domain Email Routing serves, inboxes in D1, messages and their attachments'
 * metadata in one Durable Object per inbox, attachment bytes in R2, callers
 * signed in by Access. Provide it on a Worker's effect: each layer binds the
 * resources it uses to that Worker.
 */
export const CloudflareLive = Layer.mergeAll(
  InboxStorageD1,
  MessageStorageDo,
  AttachmentStorageR2,
  AuthenticationAccess,
  MailDomainEmailRouting,
);
