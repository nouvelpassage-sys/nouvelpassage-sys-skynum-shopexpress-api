# Partner browser preflight

This is an on-demand, read-only check for the existing Railway Linux x86-64 publisher. It has no network listener, timer, collector, API integration, menu import, save or export action. The root installation, build and start command stay unchanged.

Run in the private Railway service console, from /app. After a redeploy the application filesystem is fresh. Install the isolated dependencies again before the first check.

    bash scripts/partner-browser/install.sh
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
