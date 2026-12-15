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

## Contents

- [Tools](#tools)
- [How it works](#how-it-works)
- [Installation](#installation)
- [Connect an agent](#connect-an-agent)
- [Develop locally](#develop-locally)
- [Tech stack](#tech-stack)
- [Install with an agent](#install-with-an-agent)
- [License](#license)

## Tools

| Tool                      | What it does                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `inbox_create`            | Create an inbox that receives mail at `username@` your domain.                     |
| `inbox_list`              | List every inbox.                                                                  |
| `thread_list`             | List an inbox's conversations, latest activity first, with their unread counts.    |
| `message_list`            | List an inbox's messages, received and sent, newest first, by thread or unread.    |
| `message_get`             | Read a message: its text and HTML bodies and its attachments' names and sizes.     |
| `message_set_read`        | Mark a message read or unread.                                                     |
| `message_send`            | Send a new message from an inbox, starting a thread, with any files you uploaded.  |
| `message_reply`           | Reply to a message in its thread, to its Reply-To or else its sender.              |
| `attachment_download_url` | Get a download link for an attachment, valid for 15 minutes unless you ask longer. |
| `attachment_upload_url`   | Get a link to upload a file to attach to a message you send or reply.              |

To attach a file, an agent gets a link from `attachment_upload_url`, uploads
the file to it with a `PUT`, then names the upload in `message_send` or
`message_reply`. A message carries at most 32 files, 18 MiB together, and none
whose extension SES refuses (such as `.exe`, `.js` or `.bat`), on either
platform. Sending deletes the upload, and an upload no message sends is kept
at least a day, then deleted.

## How it works

Both platforms run the same code for what agents see, and for what gets stored
and sent (`src/mcp`, `src/ingest`, `src/outbound`). Only the adapters to each
platform's services differ.

### On Cloudflare

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-cloudflare-dark.svg">
    <img src="assets/architecture-cloudflare.svg" alt="toth on Cloudflare. An AI agent calls the Worker through Access. Email Routing hands the Worker every message for the domain. The Worker stores inboxes in D1, messages in a Durable Object per inbox and attachments in R2, and sends through Email Sending. Agents upload files to send and download attachments with presigned R2 links." width="800">
  </picture>
</p>

Access answers every request it does not admit, so only people who signed in
and programs with a service token reach the Worker. Email Routing hands the
Worker each message for the domain: the Worker looks the address up in D1,
rejects mail for an address with no inbox, and stores the message in that
inbox's Durable Object and its attachments in R2. Upload and download links are
presigned R2 URLs.

### On AWS

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-aws-dark.svg">
    <img src="assets/architecture-aws.svg" alt="toth on AWS. An AI agent gets a token from Cognito and calls the Lambda. SES receives mail for the zone that Route 53 hosts: its receipt rule stores each message in S3 Inbound, then invokes the Lambda, which stores messages in Aurora DSQL and attachments in S3, keeps events that failed every retry in SQS, and sends through SES. Agents upload files to send to S3 with presigned links, and download attachments through CloudFront signed links." width="840">
  </picture>
</p>

A program gets a token from Cognito with its app client's id and secret, and
sends it with every request: the Lambda checks it against the user pool's keys.
SES stores each message it receives in S3, then invokes the Lambda with the
envelope recipients. The Lambda reads the raw message, stores it in Aurora DSQL
and its attachments in S3, and bounces mail for an address with no inbox. An
event that fails every retry waits in SQS for as long as its raw message is
kept, so it can be replayed. Download links are CloudFront signed URLs, and
upload links presigned S3 URLs.

## Installation

You need:

- A domain that receives no mail elsewhere: toth takes every address on it.
- A domain to send from, preferably a subdomain such as `mail.example.com`.
- [Vite+](https://viteplus.dev) (`curl -fsSL https://vite.plus | bash`), which
  brings Node and pnpm.

```sh
git clone https://github.com/Thomascogez/toth.git && cd toth
vp install
cp .env.example .env
```

Then open your platform below, fill in `.env` and deploy.

<details>
<summary><b>Cloudflare</b></summary>

You also need a Cloudflare account with your domain on it, a Zero Trust team
(the free plan is enough), and the Workers Paid plan to send to any address.

| Setting                            | What to put there                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------- |
| `CLOUDFLARE_EMAIL_ZONE`            | Your domain, such as `example.com`. Inboxes receive mail at `username@` it.               |
| `CLOUDFLARE_EMAIL_SENDING_DOMAIN`  | The domain inboxes send from, such as `mail.example.com`.                                 |
| `CLOUDFLARE_ACCESS_ALLOW`          | Who may sign in, comma-separated: an email address, or `@example.com` for everyone there. |
| `CLOUDFLARE_ACCESS_TEAM_DOMAIN`    | Your Zero Trust team domain, `<team>.cloudflareaccess.com`.                               |
| `CLOUDFLARE_ACCESS_SERVICE_TOKENS` | Optional: names of service tokens to create, for programs that cannot sign in.            |

```sh
vp run deploy:cloudflare
```

The first deploy asks you to connect your Cloudflare account (in CI, set
`CLOUDFLARE_API_TOKEN`). Deploying turns on Email Routing for the domain, which
changes its MX records, and onboards the sending domain to Email Sending, which
can add a strict DMARC record to it.

</details>

> [!WARNING]
> The AWS version is experimental: it is built and tested only against floci,
> Alchemy's local AWS emulator, and has never been deployed to a real AWS
> account.

<details>
<summary><b>AWS</b></summary>

You also need AWS credentials the deploy can use, read as the AWS CLI reads
them (such as `AWS_PROFILE`), and access to your domain's parent DNS, to
delegate the domain once.

| Setting                    | What to put there                                                                                                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AWS_REGION`               | A region where SES receives mail and Aurora DSQL runs: see the [SES](https://docs.aws.amazon.com/general/latest/gr/ses.html) and [DSQL](https://docs.aws.amazon.com/general/latest/gr/dsql.html) endpoints. |
| `AWS_EMAIL_ZONE`           | Your domain, by name, such as `agents.example.com`. Inboxes receive mail at `username@` it.                                                                                                                 |
| `AWS_EMAIL_SENDING_DOMAIN` | The domain inboxes send from, within that zone, such as `mail.agents.example.com`.                                                                                                                          |
| `AWS_COGNITO_CLIENTS`      | Optional: names of Cognito app clients to create, for programs that use the MCP endpoint.                                                                                                                   |

```sh
vp run deploy:aws
```

Deploying:

- creates a Route 53 hosted zone for the domain, with the sending domain's DKIM
  and MAIL FROM records, and a monitoring-only DMARC record (`p=none`) when the
  zone has none;
- activates the stack's SES receipt rule set, which switches off any other SES
  receiving in that account and region, another toth stage's included;
- prints `nameServers`: add them as NS records for the domain at its parent.
  Until then, nothing sends and no mail arrives.

A new AWS account sends only to verified addresses until you ask for SES
production access. Beyond the hosted zone, about $0.50 a month, everything
bills by use; SES also charges $0.12 per GB of attachments sent. [docs/aws.md](docs/aws.md) covers bounces, replaying failed
receipts and the stack's secrets.

</details>

## Connect an agent

**On Cloudflare**, the MCP endpoint is the Worker URL the deploy prints,
followed by `/mcp`. Add it to any MCP client that supports remote servers with
OAuth, such as Claude Code:

```sh
claude mcp add --transport http toth https://<worker url>/mcp
```

Its first call opens Access's sign-in in the browser. A program that cannot
sign in uses a service token: name it in `CLOUDFLARE_ACCESS_SERVICE_TOKENS`,
deploy, print it with the command below, and send its `CF-Access-Client-Id` and
`CF-Access-Client-Secret` headers with every request.

```sh
vp exec alchemy state read --config alchemy-cloudflare.run.ts --reveal Toth/<stage>/ServiceTokens/<name>
```

**On AWS**, there is no browser sign-in yet: programs use a Cognito client's
token. Name a client in `AWS_COGNITO_CLIENTS` and deploy, which prints the MCP
endpoint as `url` and the `tokenEndpoint`. Then print the client's id and
secret, get a token, and give it to your MCP client:

```sh
vp exec alchemy state read --config alchemy-aws.run.ts --reveal Toth/<stage>/ServiceClients/<name>
curl -s <tokenEndpoint> -u "<client id>:<client secret>" -d "grant_type=client_credentials&scope=toth/mcp"
claude mcp add --transport http toth <url> --header "Authorization: Bearer <token>"
```

A token lasts 24 hours, and Cognito bills each one it issues: keep it until it
expires. Removing a client's name and deploying stops its tokens working.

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

## License

toth is licensed under the [Apache License 2.0](LICENSE).
