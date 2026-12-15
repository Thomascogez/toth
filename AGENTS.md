<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->

# Learning more about Effect

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.

# Project structure

Ports and adapters. `src/services/` declares each port as a `Context.Service`
with its tagged errors; `src/infra/<platform>/` implements them. MCP tools
(`src/mcp/`: what agents see in `tools.ts`, what runs in `handlers.ts`),
inbound mail handling (`src/ingest/`), sending (`src/outbound/`, the
`Outbox` service) and storing a message with its files (`src/mailbox/`) depend
on services only, so every platform shares them. They decide what gets stored and
sent (ids, received time, snippet, page size, storage keys, recipients and
reply headers) and adapters only store or send it, so platforms cannot
disagree on those rules. Name no field of a tool's failure `message`:
Effect's MCP server would send agents that text alone, without the failure's
tag and other fields. The MCP server (`src/mcp/server.ts`)
answers 401 to any request its platform's `Authentication` does not admit,
before any MCP handling, and logs the reason the adapter gave.

Agents attach files by uploading them first, to a URL `attachment_upload_url`
signs, under `uploadsPrefix` in the attachments bucket. `src/services/attachment-storage.ts`
lays out the bucket's keys, which only the core builds, and how long uploads
last, which each bucket's lifecycle rule applies. `src/services/mail-sender.ts` holds what every mail
service sends (`maxAttachments`, `maxAttachmentBytes`, `refusedExtension` and
the name and type lengths SES takes): the tools' parameters bound the count and
lengths, and the Outbox checks the rest on every platform before sending. Inbound mail and the
Outbox both store a message, with its files as attachments, through
`MailStore` (`src/mailbox/store-mail.ts`); the Outbox then deletes the uploads
it sent.

In `src/infra/cloudflare/`:

- One folder per Cloudflare product (`d1/`, `inbox-do/`, `r2/`, `email/`, `access/`),
  holding its Alchemy resource, its migrations and the Layers it backs.
- Each adapter is a `Layer.effect` that binds its own resource
  (`yield* Cloudflare.D1.QueryDatabase(Database)`). `live.ts` merges them and
  `worker.ts` builds that with `Layer.build`, in the scope Alchemy keeps open
  for the Worker instance. `Effect.provide` would close it once the Worker's
  effect returns, and with it anything an adapter holds for later requests.
- Name an adapter `<Service><Backend>` (`InboxStorageD1`), in a file named
  after its service.
- `email/domains.ts` reads each email setting once, for the Worker and the
  stack alike; `email/zone.ts` sets up the zone's email on deploy.
- A resource's logical id names its stored data: changing it deletes and
  recreates the resource. Rename only through Alchemy's `renamedFrom`.

In `src/infra/aws/`:

- One folder per AWS product (`dsql/`, `s3/`, `ses/`, `sqs/`, `cloudfront/`,
  `cognito/`, `route53/`), holding its Alchemy resource and the Layers it backs.
  `function.ts` is the Lambda: it serves the MCP server through its function URL
  and handles SES's receipt events. `live.ts` merges the adapters.
- Same naming as Cloudflare: `<Service><Backend>` (`InboxStorageDsql`).
- The version is experimental: only floci has run it. `docs/aws.md` lists what
  a first real deployment must check, and how to operate the stack. `stack.ts` is the stack's
  program: `alchemy-aws.run.ts` deploys it, and the test harness deploys it to
  floci. Its state holds secrets (the CloudFront signing key, Cognito client
  secrets).
- What the stack creates or decides reaches the Lambda in its environment
  (`CognitoEnv`, `DownloadLinksEnv`, `BouncesEnv`), each written beside the
  code that reads it with `readFromStack` (`stack-settings.ts`). Alchemy runs
  the Lambda's init while it plans a deploy, and binds any setting init reads
  from the deploying shell's environment.
- Inbound mail is two SES actions in order: `S3Action` stores the raw message,
  then `LambdaAction` (Event) invokes the Lambda with the receipt event, which
  carries the envelope recipients.
- The Lambda ingests each recipient of a receipt event on its own, as a delivery
  named by the SES message id and the recipient. Ingest derives the message's id
  from that name (`InboundMail.deliveryId`), and storage keeps a message whose id
  it holds already, so a retried event stores nothing twice.
- Every write transaction on an inbox first bumps that inbox's `version`, so
  writes to one inbox serialise. On DSQL the loser retries on SQLSTATE `40001`.
- Both senders build `In-Reply-To` and `References` with `threadingHeaders`
  (`src/outbound/threading-headers.ts`), each within its own header limit.

`scripts/` holds what a developer runs against a dev stack, through the
`inspector:*` and `mail:*` scripts in `package.json`: they reuse `test/`'s
token signers and delivery helpers, and run nothing in CI. `scripts/diagrams.ts`
draws the README's architecture diagrams into `assets/` (`vp run diagrams`):
change it, not the SVGs, when the infrastructure changes.

Import with `./` within a folder and below it, and with `#/…` (`src/`) or
`#test/…` (`test/`) everywhere else.

# Tests

Name every test case `should …`.

`test/suites/` holds one file per MCP tool, plus `inbound-mail.ts`, each a
`describe` named after what it covers and listed in `all.ts`. Suites only see
a `Target` (`test/support/deployment.ts`): a way to declare a case, and a
`Deployment` to connect to, which is an MCP client, a way to deliver mail and
the domains it receives at and sends from. Each provider has one test file
that runs every suite against its harness. Rules no tool shows, such as the
headers a reply carries, have unit tests next to the folder they test
(`test/ingest/`, `test/outbound/`, `test/mailbox/`, `test/models/`,
`test/services/`, `test/cloudflare/`, `test/aws/`). What no deployment can
make happen, such as the mail service refusing a message, is tested against
the MCP server in process (`test/mcp/`), on the in-memory services of
`test/support/fakes.ts`, which the outbox's tests use too.
Every tool's suite opens with `testRefusals` (`test/support/refusals.ts`): the
tool's call without a token, and with a token the stack never issued.

`test/cloudflare/harness.ts` deploys the Worker and everything it binds
locally in workerd through Alchemy's test harness, with `dev: true` and local
state, and delivers mail through the runtime's `/cdn-cgi/local/email` route.
Locally there is no Access application: `test/cloudflare/local-access.ts`
stands in for it with a fresh key pair, which the Worker trusts through
`CLOUDFLARE_ACCESS_LOCAL_KEYS` and which signs the tokens the tests' clients
send. Inboxes take their domain from `CLOUDFLARE_EMAIL_ZONE` and send from
`CLOUDFLARE_EMAIL_SENDING_DOMAIN`, which the harness sets to `example.com` and
`mail.example.com` whatever the developer's `.env` names. Mail the Worker sends
never leaves the machine: the local runtime keeps it, without its headers, so
how messages map onto Cloudflare's send call is unit-tested
(`test/cloudflare/mail-sender.test.ts`). Local storage outlives a run, so each
test creates its own inbox under a fresh address.

`test/aws/harness.ts` deploys the Lambda and what it binds to floci, Alchemy's
local AWS emulator, through Alchemy's test harness with `dev: true` and local
state (stack `TothAws`, in `test/aws/stack.ts`). Docker is required: a machine's
first run pulls floci's images, so its deploy has a 5 minute timeout. Inbox
domains are `example.com` and `mail.example.com` whatever the developer's `.env`
names.

- `deliver` (`test/aws/delivery.ts`) does what SES's two actions do: an S3 put in
  the inbound bucket under a fresh message id, then a synchronous invoke of the
  Lambda with a receipt event. The Lambda's answer says which recipients it
  accepted or rejected.
- Floci has no Cognito whose tokens a Lambda can check. A deploy to floci passes
  the Lambda `AWS_COGNITO_LOCAL_KEYS` instead, and a deploy to a real account
  never does: the Lambda trusts that public key set, and
  `test/aws/local-cognito.ts` signs the tokens the tests' clients send.
- A deploy to floci makes the Lambda log the bounces it would send: floci's SES
  bounces no message it did not receive itself.
- Floci never verifies a domain identity, and sends only from verified
  addresses. After each `inbox_create`, the harness verifies that inbox's address
  at the sending domain (`verifyInboxAddresses` in `test/aws/floci.ts`).
- Mail the Lambda sends goes to floci, so how messages map onto SES's
  `SendEmail` is unit-tested (`test/aws/mail-sender.test.ts`).
