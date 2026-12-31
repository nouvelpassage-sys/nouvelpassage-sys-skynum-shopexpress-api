# Partner catalog delivery

The existing publish-mode Railway worker takes one shared preflight lease every five minutes. It audits each configured store at deployment and on new handoffs. No extra scheduler, HTTP listener, POS import, or paid integration is used. An existing private partner-delivery.json on the worker volume is required for writes. No file means read only. The CLI check-partner-publications.mjs remains read only.

The active store credentials come from separate service variables. GetOrder uses GETORDER_LOGIN and GETORDER_PASSWORD, LOKO uses LOKO_LOGIN and LOKO_PASSWORD, and the Uklon preview uses GETORDER_PREVIEW_LOGIN and GETORDER_PREVIEW_PASSWORD. Each isolated browser receives only its own credentials over stdin. Keep all values out of git, commands, chat and logs. The pinned Linux browser is installed on demand. Landlock restricts files and a private unprivileged process runs Chromium. This is not a VM.

Use the private Railway console in /app after the deployment check finishes. Check the store, the last successful export and the complete menu against the last known published menu first. Run the probe with a verified historical SKU. The probe reads the latest receipt, checks image paths and opens the two creation forms without submitting a card, uploading files or sending a menu. Ensure the previous writer has stopped before enabling. Activation is exclusive and rejects a populated staged queue or a changed receipt. Never remove the ledger to recover an interrupted job.

    node scripts/partner-browser/control.mjs probe SKU
    node scripts/partner-browser/control.mjs enable SKU VERIFIED_PREVIEW_DIGEST 'DD.MM.YYYY hh:mm:ss'
    node scripts/partner-browser/control.mjs pause

Activation pins the service, project, environment and prior menu. It excludes historical published jobs. Only verified new Instagram handoffs in the existing queue are eligible. The server compares fresh SalesBox data, one calculated final price, original studio bytes, catalog titles, visible SKUs, image similarity and LOKO archive rows. Unsupported categories or uncertain matches require review. Original and processed photos also pass the SalesBox publication checks. Thumbnail similarity is a heuristic. A complete scan or a stable photo URL alone is insufficient to confirm publication.

On each eligible pass the server handles one story. It saves a durable writing intent before a remote action. GetOrder and LOKO are create-only. Only a single new matching preview item with the confirmed GetOrder number and all old row hashes unchanged permits one Uklon export. The receipt must change and confirm the location, product and seller counts and both response codes. The ledger advances its menu only after confirmation. Portal receipts do not confirm visibility inside customer apps.

Inspect night-content/partner-preflight.json for observations and night-content/partner-delivery.json for action outcomes. A writing intent after a restart, review, missing receipt or interrupted upload needs manual reconciliation of the merchant UI, not replay. A pending export blocks later GetOrder additions. LOKO is independent. Keep the previous writer disabled for all of these jobs. A pause takes the same lock and affects future actions. Changing or restoring delivery state requires reconciling actual partner records first.
