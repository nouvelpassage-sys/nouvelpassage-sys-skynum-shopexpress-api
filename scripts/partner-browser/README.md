# Partner browser preflight

The existing Railway Linux x86-64 publisher runs read-only checks from its current worker tick. There is no new network listener, timer, collector, paid API integration, menu import, save or export action. The root installation, build and start command stay unchanged.

In publish mode each configured channel checks access once per Railway deployment. The worker checks for new staged rows at most every five minutes. It starts the browser only for initial access checks or new work. A failed login or interrupted check pauses that channel for the deployment. Missing credentials skip that channel. No configured credentials means no background installation or login. The CLI and background check install the locked runtime on demand, separately from bot startup.

The private night-content/partner-preflight.json ledger records attempts before login and stores only read-only observations and handoff digests. An observed value never updates publication status. The original Cloudinary photo must match the studio SHA-256 before a product is checked. The browser never receives the image itself.

To inspect manually in the private Railway service console from /app, first make sure the automatic check has finished. Avoid retrying denied logins.

    node scripts/check-partner-publications.mjs --browser

Append one existing SKU to audit a past published story without replaying it. Without a SKU, only staged jobs enter the check. A fresh full SalesBox scan and the existing handoff checks run for nonempty batches. An empty queue still tests access. The browser receives only the title, SKU and final integer price per validated row. No photo or client information is needed for this check.

Use separate least-privilege partner accounts. Set credentials privately with sealed Railway service variables. Never put credentials in a terminal command, git, chat, screenshots or browser profiles.

| Form | Login | Password |
| --- | --- | --- |
| GetOrder | GETORDER_LOGIN | GETORDER_PASSWORD |
| LOKO (Silpo work account) | LOKO_LOGIN | LOKO_PASSWORD |
| GetOrder preview for Uklon | GETORDER_PREVIEW_LOGIN | GETORDER_PREVIEW_PASSWORD |

The preview has its own login surface. Configure only a verified login for that surface. No automatic reuse of credentials across origins. Without credentials, login-required confirms the form, not access to the shop. A challenge, wrong organization, changed UI or unverified result stops the relevant check. Stop after a rejected login and verify access before another attempt.

Each browser starts under an unprivileged uid with Landlock filesystem restrictions, private temporary files and no inherited service environment. The host does not support Chromium user namespaces. The filesystem restriction is not a full VM boundary. Do not use this worker for arbitrary websites. The CLI never prints raw browser errors or page contents. Exit 2 means review required. A title-price-match only compares displayed values. It does not confirm SKU, image, publication, full availability or delivery to a mobile app.

Keep the existing partner writer active until authenticated catalog inspection, one controlled new product with identity, price and photo readback, and Uklon menu diff and export verification are complete. Arrange a single writer cutover before enabling any server mutations.

Each access check also walks the visible GetOrder catalog pages, LOKO category pages or Uklon preview sections. The LOKO count covers category memberships, which may include a product more than once. The scan excludes archives. Inventory coverage requires agreement with the page counters. An incomplete scan does not establish that a product is missing. Matching uses normalized titles and visible SKU text. A photo path is only a reference and does not establish visual identity.

The first complete scan per channel supplies a private reference of row hashes. The reference survives redeployment. Future differences flag changes, including removals and edits. This reference records an observation only and must never authorize an export. Per-handoff observations survive subsequent batches. The CLI omits the hashes and exits with code 2 for missing coverage or ambiguous matches.

Reconciliation uses the same complete row set for counts and price checks. A partial scan yields unresolved results even if a search could return one row. The preview browser permits only the product image paths on its image CDN. Inventory pricing accepts a variant range only when both endpoints are equal. A matching single-price row is still required for the item check.

The first scan with every price and image path recognized supplies a separate comparison reference. Rows with unresolved pricing never establish or replace it. References are observations only. They do not prove a previous successful delivery.

On a LOKO pagination timeout the browser can reopen the same catalog once in the current verified session. It does not resubmit credentials. A different store, an authentication page or a second failure stops the scan.

Preview path format 2 ignores only a generated minute suffix on a WebP filename matching the product ID. Previous timestamped hashes are retained separately. This detects changes in the displayed listing and stable image reference, not replacement bytes at the same location.
