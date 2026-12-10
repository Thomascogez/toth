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
(`src/mcp/`) and inbound mail handling (`src/ingest/`) depend on services only,
so every platform shares them. They decide what gets stored (ids, received
time, snippet, page size, attachment keys) and adapters only store it, so
platforms cannot disagree on those rules. The MCP server (`src/mcp/server.ts`)
answers 401 to any request its platform's `Authentication` does not admit,
before any MCP handling, and logs the reason the adapter gave.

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
- A resource's logical id names its stored data: changing it deletes and
  recreates the resource. Rename only through Alchemy's `renamedFrom`.

Import with `./` within a folder and below it, and with `#/…` (`src/`) or
`#test/…` (`test/`) everywhere else.

# Tests

Name every test case `should …`.

`test/suites/` holds one file per MCP tool, plus `inbound-mail.ts`, each a
`describe` named after what it covers and listed in `all.ts`. Suites only see
a `Target` (`test/support/deployment.ts`): a way to declare a case, and a
`Deployment` to connect to, which is an MCP client and a way to deliver mail.
Each provider has one test file that runs every suite against its harness.
Every tool's suite opens with `testRefusals` (`test/support/refusals.ts`): the
tool's call without a token, and with a token the stack never issued.

`test/cloudflare/harness.ts` deploys the Worker and everything it binds
locally in workerd through Alchemy's test harness, with `dev: true` and local
state, and delivers mail through the runtime's `/cdn-cgi/local/email` route.
Locally there is no Access application: `test/cloudflare/local-access.ts`
stands in for it with a fresh key pair, which the Worker trusts through
`CLOUDFLARE_ACCESS_LOCAL_KEYS` and which signs the tokens the tests' clients
send. Inboxes take their domain from `CLOUDFLARE_EMAIL_ZONE`, which the harness
sets to `example.com` whatever the developer's `.env` names. Local storage
outlives a run, so each test creates its own inbox under a fresh address.
