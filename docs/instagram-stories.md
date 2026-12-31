# Instagram Stories intake

Scope: own `nouvel.amour.kyiv` account 17841459096366205 only. Reads active image Stories using Meta Graph API v27.0. The endpoint with id, media_type, media_url, permalink and timestamp was verified in Graph API Explorer on 2026-12-11 (six images, one video). No Instagram publishing, messaging or deletion requests are made.

## Activation

Disabled by default. Configure `INSTAGRAM_STORIES_ACCESS_TOKEN` in the existing Railway service's protected variables only after owner approval, then set `INSTAGRAM_STORIES_ENABLED=true`. Never put a credential in Git, reports or logs. Validate token lifetime and account scope before enabling; Graph Explorer user tokens are not automatically permanent. Existing Telegram polling remains the only Telegram consumer.

The runner collects before the existing publication worker. Seven-hour collection claims are durable; restart does not trigger extra collection. Due publication batches can consume completed immutable Instagram imports immediately, while Telegram album settlement remains unchanged. Their independent persisted schedules can defer a newly imported item until the next publication batch.

## Guards

- Only image Stories published within the past 24 hours; video and missing original URLs recorded as unsupported.
- Download only HTTPS Meta CDN images, without authorization headers or redirects, capped at 12 MiB and decoded before any paid request.
- Store original bytes and SHA256. Existing story IDs (including the manually published trial) and exact source duplicates are skipped.
- One claimed price review per new original. Requires one visible flower product offered for sale and one readable UAH price. Missing, conflicting, reserved/sold or uncertain offers remain internal drafts, with no fallback price.
- Original and processed-photo duplicate checks and complete SalesBox readback remain in the existing worker. Approved legacy exclusions remain unchanged.
- Only the digitally overlaid price and separate photographic stand may be removed from Stories. Flowers, containers, wrapper and ribbons must be preserved. All other photo review checks remain mandatory.
- Interrupted/failed paid reviews require operator review and are never automatically repeated. Queue `instagram.items` retains source metadata and status. These are internal review records, not SalesBox draft cards.

## Operations

Inspect durable `night-content/queue.json` → `instagram`: `nextAt`, `status`, `lastSuccessAt`, `lastCount`, `items`. `read-failed` is not an empty feed: investigate authorization/expiry/network without rerunning paid jobs. Disabling the feature stops collection but does not delete or unpublish existing queued/published work.

Trial story 18138088858759316 is already published as SalesBox offer f7fccfec-9758-46ae-b44d-0d0b1d7d47b2. Never re-import it under another identity.

Deployment remains pending credential approval and lifetime validation. Local automated tests use mocked providers; they are not proof of unattended production operation.

## Partner publication staging

In publish mode the same transaction that confirms a new Instagram SalesBox offer stores a private
`job.partnerPublication` record on the existing volume. Both normal and recovered writes use this path.
There is no backfill. Review records have no routable payload. Staged records retain the verified
source, SalesBox identity, copy, exact studio image and UAH amounts in kopecks. Uklon depends on
GetOrder and shares the same once-marked-up price. No new public route or partner credentials.

From the running container, `node scripts/check-partner-publications.mjs` compares staged records with
the live SalesBox catalog. A single SKU argument performs a read-only historical audit and creates
no jobs. An empty result means no new records have been staged. A check failure is not an empty result.

Staging is not delivery. Partner writes still belong to the existing operator until integration access
and per-store readback are verified. Do not replay staged records as new writes. Reconcile each channel
with its live catalog and the publication journal, preserving manual prices and external IDs. A missing
offer in a LOKO replacement snapshot can disable that offer. Never submit one new item as a full menu.
