<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo.svg" alt="The head of Thoth, the ibis-headed god, cut out of a dithered moon" width="256" height="256">
  </picture>
</p>

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/wordmark-dark.svg">
    <img src="assets/wordmark.svg" alt="toth" width="240" height="70">
  </picture>
</h1>

<p align="center">
  toth gives AI agents their own email inboxes. It is an MCP server: each inbox
  has an address on your domain, receives mail, sends and replies, and keeps
  every conversation in threads. The endpoint sits behind your platform's
  sign-in, so only the people and programs you allow can reach it.
</p>

<p align="center">
  It is named after Thoth, the Egyptian god of writing.
</p>

## Tools

| Tool                      | What it does                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `inbox_create`            | Create an inbox that receives mail at `username@` your domain.                     |
| `inbox_list`              | List every inbox.                                                                  |
| `thread_list`             | List an inbox's conversations, latest activity first, with their unread counts.    |
| `message_list`            | List an inbox's messages, received and sent, newest first, by thread or unread.    |
| `message_get`             | Read a message: its text and HTML bodies and its attachments' names and sizes.     |
| `message_set_read`        | Mark a message read or unread.                                                     |
| `message_send`            | Send a new message from an inbox, starting a thread.                               |
| `message_reply`           | Reply to a message in its thread: to its Reply-To, else its sender.                |
| `attachment_download_url` | Get a download link for an attachment, valid for 15 minutes unless you ask longer. |

## How it works

Both platforms run the same code for what agents see, and for what gets stored
and sent (`src/mcp`, `src/ingest`, `src/outbound`). Only the adapters to each
platform's services differ.

### On Cloudflare

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-cloudflare-dark.svg">
    <img src="assets/architecture-cloudflare.svg" alt="toth on Cloudflare. An AI agent calls the Worker through Access. Email Routing hands the Worker every message for the domain. The Worker stores inboxes in D1, messages in a Durable Object per inbox and attachments in R2, and sends through Email Sending. Agents download attachments from R2 with presigned links." width="800">
  </picture>
</p>

Access answers every request it does not admit, so only people who signed in
and programs with a service token reach the Worker. Email Routing hands the
Worker each message for the domain: the Worker looks the address up in D1,
rejects mail for an address with no inbox, and stores the message in that
inbox's Durable Object and its attachments in R2. Download links are presigned
R2 URLs.

### On AWS

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-aws-dark.svg">
    <img src="assets/architecture-aws.svg" alt="toth on AWS. An AI agent gets a token from Cognito and calls the Lambda. SES receives mail for the zone that Route 53 hosts: its receipt rule stores each message in S3 Inbound, then invokes the Lambda, which stores messages in Aurora DSQL and attachments in S3, keeps events that failed every retry in SQS, and sends through SES. Agents download attachments through CloudFront signed links." width="840">
  </picture>
</p>

A program gets a token from Cognito with its app client's id and secret, and
sends it with every request: the Lambda checks it against the user pool's keys.
SES stores each message it receives in S3, then invokes the Lambda with the
envelope recipients. The Lambda reads the raw message, stores it in Aurora DSQL
and its attachments in S3, and bounces mail for an address with no inbox. An
event that fails every retry waits in SQS for as long as its raw message is
kept, so it can be replayed. Download links are CloudFront signed URLs.

## Installation

Every deployment needs:

- A domain that receives no mail elsewhere: toth takes every address on it.
- A domain to send from. Prefer a subdomain such as `mail.example.com`, since
  setting up sending can add a strict DMARC record to it.
- [Vite+](https://viteplus.dev) (`curl -fsSL https://vite.plus | bash`), which
  brings Node and pnpm.

Get the code and its dependencies, then follow your platform's section:

```sh
git clone https://github.com/Thomascogez/toth.git && cd toth
vp install
cp .env.example .env
```

### Cloudflare

You also need:

- A Cloudflare account, with your domain on it. Deploying turns on Email
  Routing for the domain, which changes its MX records.
- A Cloudflare Zero Trust team (the free plan is enough): Cloudflare Access
  signs people in.
- The Workers Paid plan, to send mail to any address.

Fill in `.env`:

| Setting                            | What to put there                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_EMAIL_ZONE`            | Your domain, such as `example.com`. Inboxes receive mail at `username@` it.                       |
| `CLOUDFLARE_EMAIL_SENDING_DOMAIN`  | The domain inboxes send from, such as `mail.example.com`. Deploying onboards it to Email Sending. |
| `CLOUDFLARE_ACCESS_ALLOW`          | Who may sign in, comma-separated: an email address, or `@example.com` for everyone there.         |
| `CLOUDFLARE_ACCESS_TEAM_DOMAIN`    | Your Zero Trust team domain, `<team>.cloudflareaccess.com`.                                       |
| `CLOUDFLARE_ACCESS_SERVICE_TOKENS` | Optional: names of service tokens to create, for programs that cannot sign in.                    |

Then deploy:

```sh
vp run deploy:cloudflare
```

On the first deploy, Alchemy asks you to connect your Cloudflare account (in
CI, set `CLOUDFLARE_API_TOKEN` instead). The deploy prints the Worker's URL:
the MCP endpoint is that URL followed by `/mcp`.

A program that cannot sign in uses a service token: add a name for it to
`CLOUDFLARE_ACCESS_SERVICE_TOKENS`, deploy, print the token with
`vp exec alchemy state read --config alchemy-cloudflare.run.ts --reveal Toth/<stage>/ServiceTokens/<name>`,
and send its `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers with
every request.

### AWS

> [!WARNING]
> The AWS version is experimental. It is built and tested only against
> floci, Alchemy's local AWS emulator, and
> has never been deployed to a real AWS account. Expect to find problems on a
> first real deployment, and read the checklist below before you rely on it.

You also need:

- An AWS account and credentials the deploy can use (Alchemy reads them as the
  AWS CLI does, such as `AWS_PROFILE`).
- A region where Amazon SES receives mail and Aurora DSQL runs: see their
  endpoints for [SES](https://docs.aws.amazon.com/general/latest/gr/ses.html)
  (Email Receiving) and [DSQL](https://docs.aws.amazon.com/general/latest/gr/dsql.html).
- Access to the DNS of your domain's parent, to delegate the domain once.
  Deploying creates a Route 53 hosted zone for the domain, so use a subdomain
  such as `agents.example.com` that receives no mail elsewhere. When the zone
  has no DMARC record, the deploy writes one that only monitors (`p=none`) at
  `_dmarc.<zone>`; receivers apply it to the sending domain's mail only when the
  zone is the sending domain or its organizational domain, and otherwise the
  organizational domain's policy, if it publishes one.
- Docker, only to run the tests or `vp run dev:aws`.

Deploying activates the stack's SES receipt rule set. An account and region have
one active set, so it switches off any other SES receiving there, and two toth
stages in one account and region would take each other's mail: give each
receiving stage its own account or region.

Fill in `.env`:

| Setting                    | What to put there                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AWS_REGION`               | The region to deploy to: one where Amazon SES receives mail and Aurora DSQL runs.                                                                                               |
| `AWS_EMAIL_ZONE`           | Your domain, such as `agents.example.com`, by name and not by hosted zone id. Inboxes receive mail at `username@` it.                                                           |
| `AWS_EMAIL_SENDING_DOMAIN` | The domain inboxes send from, within that zone, such as `mail.agents.example.com`. The deploy verifies it with SES by DKIM and sets `bounce.` under it as the MAIL FROM domain. |
| `AWS_COGNITO_CLIENTS`      | Optional: names of Cognito app clients to create, for programs that use the MCP endpoint. Removing a name deletes its client, and the next deploy stops its tokens working.     |

Then deploy:

```sh
vp run deploy:aws
```

The deploy prints four values:

- `nameServers`: the hosted zone's name servers. Add them as NS records for
  `AWS_EMAIL_ZONE` at the parent domain's DNS, wherever that lives (Cloudflare
  included). Until you do, SES cannot verify the sending domain, so sending
  fails, and mail does not arrive. Destroying a stage keeps the zone, so the
  delegation never breaks.
- `url`: the MCP endpoint, the Lambda's function URL followed by `/mcp`. To see
  it again later, run `vp run deploy:aws` again: with nothing changed, it prints the
  values and changes nothing.
- `tokenEndpoint`: `https://<prefix>.auth.<region>.amazoncognito.com/oauth2/token`,
  where the user pool's domain prefix is generated.
- `clientIds`: the id of each Cognito client, in the order of `AWS_COGNITO_CLIENTS`.

A new AWS account is in the SES sandbox: it sends only to verified addresses
until you ask AWS for production access, in the SES console. Receiving is not
affected.

There is no fixed monthly cost beyond the Route 53 hosted zone, about $0.50 a
month. Aurora DSQL, Lambda, S3, CloudFront and SES bill by use, and Cognito
bills about $0.00225 for each token it issues.

#### Signing in

MCP clients cannot sign in with a browser on AWS yet. A program gets a token
from Cognito with a client's id and secret. Name a client in
`AWS_COGNITO_CLIENTS`, deploy, and print its id and secret with:

```sh
vp exec alchemy state read --config alchemy-aws.run.ts --reveal Toth/<stage>/ServiceClients/<name>
```

Then ask the token endpoint for a token, and give it to your MCP client:

```sh
curl -s <tokenEndpoint> \
  -u "<client id>:<client secret>" \
  -d "grant_type=client_credentials&scope=toth/mcp"

claude mcp add --transport http toth <url> --header "Authorization: Bearer <token>"
```

A token lasts 24 hours, the most Cognito allows, so repeat both steps daily
until browser sign-in comes. Keep a token until it expires rather than asking
for a new one on each call.

Removing a name from `AWS_COGNITO_CLIENTS` deletes its client, and the next
deploy stops the Lambda from accepting the tokens that client already holds,
which would otherwise stay valid until they expire. The Lambda admits only
tokens of the clients the stack lists, and none when it lists none.

#### Mail the stack cannot deliver

Cloudflare refuses mail for an unknown address during SMTP. On AWS, SES has
accepted the mail before toth sees it, so toth sends a bounce afterwards, and
only when the sender is worth bouncing to: its SPF check passes, SES does not
flag the message as spam or a virus, and the envelope sender is not empty.
Anything else is dropped without a bounce, since a bounce to a forged sender
is backscatter that can get the account's SES sending paused.

If the Lambda fails on a receipt event, Lambda retries it twice. An event that
fails every attempt goes to the `FailedReceipts` SQS queue, where it stays 7
days, as long as the raw message it names stays in the inbound bucket: replay
within that. To replay it, find the queue, read a message, and invoke the Lambda
with the original SES event, which is the record's `requestPayload`:

```sh
QUEUE_URL=$(aws sqs get-queue-url --queue-name <FailedReceipts queue name> --query QueueUrl --output text)
aws sqs receive-message --queue-url "$QUEUE_URL" --max-number-of-messages 1 \
  --query 'Messages[0]' --output json > failed.json &&
  jq -e '.Body | fromjson | .requestPayload' failed.json > event.json &&
  aws lambda invoke --function-name <Api function name> --invocation-type Event \
    --cli-binary-format raw-in-base64-out --payload file://event.json /dev/null &&
  aws sqs delete-message --queue-url "$QUEUE_URL" \
    --receipt-handle "$(jq -r .ReceiptHandle failed.json)"
```

The queue's name begins with `Toth-FailedReceipts-<stage>-`, the function's
with `Toth-Api-<stage>-`; `aws sqs list-queues` and
`aws lambda list-functions` show them. The commands delete the message only
once Lambda has accepted the replay; if any step fails, the message stays in
the queue. Accepting is all an `Event` invocation reports, but a replay that
fails again goes back to `FailedReceipts` under the same retries, so nothing
is lost. A replayed event skips the recipients it already delivered to.

#### State and secrets

Alchemy keeps the stack's state, which holds each Cognito client's secret and
the private key that signs attachment download links, in a DynamoDB table named
`alchemy-state` in your account and region (`AWS.state()` in
`alchemy-aws.run.ts`). Treat that table, and the KMS key Alchemy encrypts it
with, as secrets: allow only the people who deploy to read them.

<details>
<summary>What a first real deployment must check</summary>

Nothing below has run outside the emulator. Work through it on a test
subdomain, and take the experimental mark off once it passes:

- Deploy the stack, delegate the zone, and see the SES identity verify.
- A first deploy into an empty account creates the receipt rule after the Lambda
  permission and the inbound bucket policy, without retries.
- Mail to an inbox arrives with the right envelope recipient, Bcc included, and
  mail to an unknown address, from a sender that passes SPF, bounces with
  ingest's reason, and mail from a sender that fails SPF, spam, and mail with a
  null sender get no bounce.
- A 20–30 MB message with attachments, sent to two inboxes, is stored in both.
- A receipt event that fails every attempt lands in the failed-receipts queue,
  and replaying it stores the message.
- A client with a Cognito token lists, reads, sends and replies, and a reply
  threads at the recipient through `In-Reply-To`.
- The Cognito domain's generated prefix is accepted, and its token endpoint
  issues the `toth/mcp` scope.
- Concurrent appends to one inbox that link the same threads merge correctly,
  retrying on DSQL's concurrency conflicts.
- A thread merge near DSQL's per-transaction row limit: record what happens.
- A message whose Message-ID, or a referenced id, exceeds DSQL's key size limit:
  record the limit and what happens.
- DSQL limits: 1 MiB per non-indexed column, 2 MiB per row, 10 MiB written per
  transaction. A message whose text or HTML body exceeds them, and a thread
  merge that rewrites many rows: record what happens.
- Bounces arrive from `mailer-daemon@` the sending domain.
- DSQL accepts the storage queries as written: array parameters, `unnest ... WITH
  ORDINALITY`, and correlated scalar subqueries in a select list.
- DSQL orders text as floci's PostgreSQL does (C collation), which message and
  thread ordering rely on.
- The migrations, `CREATE INDEX ASYNC` included, apply on real DSQL.
- A download link still works after the Lambda's credentials have rotated, up to
  the 7-day maximum.
- An unsigned, expired or tampered download link, and a direct S3 request for
  an attachment, are refused.
- Sending from an inbox with a long non-ASCII name: the From header is
  accepted and displays correctly.

</details>

## Connect an agent

Point any MCP client that supports remote servers with OAuth at your
deployment's `/mcp` endpoint. For example, Claude Code:

```sh
claude mcp add --transport http toth https://<your-deployment>/mcp
```

Its first call opens your platform's sign-in in the browser. On AWS there is no
browser sign-in yet: see [Signing in](#signing-in) under AWS.

## Develop locally

`vp run dev:cloudflare` serves the Worker locally in workerd, and
`vp run dev:aws` deploys the AWS stack to floci (Docker). Two scripts per stack
reach what they run:

| Script                             | What it does                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ |
| `vp run inspector:cloudflare`      | Opens the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) on the local Worker |
| `vp run inspector:aws`             | Opens the MCP Inspector on the stack in floci                                                    |
| `vp run mail:cloudflare <address>` | Delivers a message to the local Worker, as Email Routing would                                   |
| `vp run mail:aws <address>`        | Delivers a message to the stack in floci, as SES would                                           |

Neither local stack has a sign-in, so the inspector scripts sign a token for
the next hour with `.alchemy/local-signing-key.json`, which the local stacks
trust through `CLOUDFLARE_ACCESS_LOCAL_KEYS` and `AWS_COGNITO_LOCAL_KEYS`. The
first run makes the key and prints both lines for `.env`; restart the dev stack
after adding them. Arguments go on to the Inspector:
`vp run inspector:aws --cli --method tools/list` lists the tools in the
terminal.

The mail scripts write a short message, or deliver a file as it is:
`--from`, `--subject` and `--text` set the written one, and `--eml message.eml`
delivers a saved email. The address is the envelope recipient, and the script
prints whether the stack accepted it. `--help` lists the flags.

## Tech stack

| Project                                                           | What toth uses it for                                                                                                    |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [Effect](https://effect.website)                                  | Everything the server runs: services and layers for the ports and adapters, Schema for every model, the MCP server, JWTs |
| [Alchemy](https://alchemy.run)                                    | Infrastructure as Effect code: it deploys both stacks, runs them locally with `alchemy dev`, and deploys them for tests  |
| [Vite+](https://viteplus.dev)                                     | The toolchain: Node and pnpm, `vp check` (Oxlint, Oxfmt, TypeScript), `vp test` (Vitest) and `vp run`                    |
| [floci](https://floci.io)                                         | The local AWS emulator Alchemy runs in Docker, for `vp run dev:aws` and the AWS tests                                    |
| [distilled](https://github.com/alchemy-run/distilled)             | AWS API clients for Effect                                                                                               |
| [postal-mime](https://postal-mime.postalsys.com)                  | Parsing received mail                                                                                                    |
| [html-to-text](https://github.com/html-to-text/node-html-to-text) | The text body of mail received with only an HTML body                                                                    |
| [Model Context Protocol](https://modelcontextprotocol.io)         | How agents call toth: its stateless revision, 2026-07-28                                                                 |

## Install with an agent

Paste this into Claude Code, Cursor or another coding agent:

```text
Install toth, an MCP server that gives AI agents email inboxes, and connect
this agent to it.

1. Clone https://github.com/Thomascogez/toth, then read its README.md and .env.example.
2. Ask me which platform to deploy to, among those the README's Installation
   section has a section for.
3. Check that I have what the README lists for every deployment and for that
   platform. Tell me what is missing, and stop if anything is.
4. Ask me for each setting that platform's section lists, suggesting
   mail.<my domain> as the domain to send from. Write .env from .env.example
   with them, leaving out settings only local development uses.
5. Before deploying, tell me what the deploy changes on my domain and my
   account, as the README describes, and wait for my go-ahead.
6. Install and deploy as the README says. If the deploy asks me to sign in to
   my cloud account, let me do it.
7. Add the deployment's /mcp endpoint to this agent as a remote HTTP MCP
   server named toth, and tell me how to sign in. On AWS, that means getting a
   token as the README says and passing it in an Authorization header.

Ask before changing anything else on my cloud account.
```
