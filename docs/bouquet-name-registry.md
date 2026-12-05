# Bouquet names

Telegram, the dashboard, and scheduled group preparation reserve bouquet and flower-box names through the same generator and `DraftStore`. AI candidates are checked against the catalog, every saved draft, retired names, and previous reservations. If needed, the generator selects a different title from varied French scene and dialogue collections. The selected title stays consistent in both languages, descriptions, and SEO.

Reservations live in `PRODUCT_ASSISTANT_DATA_DIR/name-registry`. Keep that directory on the persistent data volume and use the **same data directory** for processes that share unpublished drafts. Exclusive file creation prevents two processes on that volume from reserving the same normalized title. Separate hosts or volumes only learn about each other's published products from SalesBox; they do not share unpublished reservations.

Existing drafts seed the registry automatically; historical fingerprints also block old titles. Reservations survive draft deletion and renaming. Owner-only markers from the earlier implementation remain compatible. Existing cards can still be saved without changing their names, and branded non-floral goods keep their official names.

When SalesBox credentials are configured, a verified full catalog scan is required for new reservations and manual name changes. If the scan fails, creation waits for recovery instead of assuming the name is available. No existing products are renamed or republished by this migration.

Scheduled preparation assigns the permanent `night-…` draft ID before reserving its title. Replacing a rejected name clears only the name review issue; photo, description, and completeness failures still hold the card for review.

Validation: `npm test`. The GitHub Actions workflow runs the complete suite on Linux, where the existing directory-fsync durability checks are supported.
