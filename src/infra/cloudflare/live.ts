import { Layer } from "effect";

import { AuthenticationAccess } from "./access/authentication";
import { InboxStorageD1 } from "./d1/inbox-storage";
import { MailDomainEmailRouting } from "./email/mail-domain";
import { MailSenderEmailSending } from "./email/mail-sender";
import { MessageStorageDo } from "./inbox-do/message-storage";
import { AttachmentStorageR2 } from "./r2/attachment-storage";

export const CloudflareLive = Layer.mergeAll(
  InboxStorageD1,
  MessageStorageDo,
  AttachmentStorageR2,
  AuthenticationAccess,
  MailDomainEmailRouting,
  MailSenderEmailSending,
);
