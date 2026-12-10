import { Context } from "effect";

import type { Domain } from "#/models/inbox";

/** The one mail domain a deployment receives mail for: every inbox's domain. */
export class MailDomain extends Context.Service<MailDomain, { readonly domain: Domain }>()(
  "toth/services/MailDomain",
) {}
