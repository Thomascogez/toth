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

## Connect an agent

Point any MCP client that supports remote servers with OAuth at your
deployment's `/mcp` endpoint. For example, Claude Code:

```sh
claude mcp add --transport http toth https://<your-deployment>/mcp
```

Its first call opens your platform's sign-in in the browser.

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
   server named toth, and tell me how to sign in.

Ask before changing anything else on my cloud account.
```
