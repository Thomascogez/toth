# Running toth on AWS

> [!WARNING]
> The AWS version is experimental: it is built and tested only against floci,
> Alchemy's local AWS emulator, and has never been deployed to a real AWS
> account.

## Mail the stack cannot deliver

Cloudflare refuses mail for an unknown address during SMTP. On AWS, SES has
accepted the mail before toth sees it, so toth sends a bounce afterwards, and
only when the sender is worth bouncing to: its SPF check passes, SES does not
flag the message as spam or a virus, and the envelope sender is not empty.
Anything else is dropped without a bounce, since a bounce to a forged sender
is backscatter that can get the account's SES sending paused. Bounces come from
`mailer-daemon@` the sending domain, with `bounce.` under it as the MAIL FROM
domain.

## Replaying a failed receipt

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

## The hosted zone

Destroying a stage keeps its Route 53 hosted zone, so the delegation at the
parent domain never breaks, and a stage deployed for the same domain takes the
zone over. `vp run deploy:aws` with nothing changed prints the stack's values
again and changes nothing.

## State and secrets

Alchemy keeps the stack's state, which holds each Cognito client's secret and
the private key that signs attachment download links, in a DynamoDB table named
`alchemy-state` in your account and region (`AWS.state()` in
`alchemy-aws.run.ts`). Treat that table, and the KMS key Alchemy encrypts it
with, as secrets: allow only the people who deploy to read them.

## What a first real deployment must check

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
- An upload link works for its whole lifetime, up to an hour: it is signed with
  the Lambda's temporary credentials, which may expire before it does.
- A message with an uploaded file arrives with the file intact, and S3's
  lifecycle rule deletes an upload no message sent at least a day later.
- SES refuses the extensions toth refuses, and no others: toth's list is the
  one SES documents. Try one of each.
