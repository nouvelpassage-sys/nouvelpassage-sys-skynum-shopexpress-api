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
