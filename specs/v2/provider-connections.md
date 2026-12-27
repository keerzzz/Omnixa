# Provider Connections

## Selecting a connection

A custom API needs an address and a key. The provider name, ID and connection label can be generated. When an address and protocol match a saved provider, the user can add another API key to that provider or create a separate provider. Each key has its own connection and can have a different model list and different overrides for the same model. The custom form has no account sign-up or login step. Presets retain their own authentication flows.

The new provider form opens empty. A user can restore an interrupted draft or discard it. A successful save clears that draft, including when the client confirms a lost response by reading back the matching submission. Adding a key to an existing provider starts with that provider’s shared settings.

Changing the shared endpoint, protocol, tenant or model list destination clears an unsaved key and requires confirmation before fetching, testing or saving. Joining a matching provider applies the same rule if its destination differs. Model IDs and manually entered properties survive a protocol switch. Previously checked candidates can only be selected again if the new list contains them. Keeping a redacted tenant header unchanged preserves it. A changed key or model invalidates earlier test results, including pending responses.

A provider owns the shared endpoint and protocol. A connection identifies a stored credential or an environment source for that provider. The active account supplies the default for unbound work. Adding an inactive credential preserves an environment default or an empty selection. Older records with a missing active flag retain the most recent eligible legacy selection.

A Session can select a different connection for each provider. The Session or draft owns this binding. Changing the global default leaves existing bindings intact. An unavailable explicit connection requires repair or a new choice. Session settings show the chosen account, and history uses the alias observed by the actual request. Renaming or removing an account preserves those past observations.

The composer consumes one effective catalog per provider. Its rows, favorites, recent models, hidden items and search keys retain their model identity. A connection switch changes the effective models and capabilities without creating duplicate model rows. See [Session admission and delivery](./session.md#model-selection-and-delivery) for the send boundary.

## Catalog and save ownership

[Core](../../packages/core/src/config/provider-view.ts) folds authored layers and applies the selected connection. A missing membership override inherits the platform catalog. Explicit membership can be empty. Shared restrictions continue to apply. Discovering a candidate makes it available for review. Adding and saving the member makes it part of the authored catalog. Reading the catalog neither performs discovery nor activates an account.

Adding selected candidates collapses the list and keeps the current inventory available for inspection. The form counts distinct nonempty model IDs separately from the properties edited on each card. A user can add a blank card explicitly and complete it before saving. Input types, output types, limits, tool support and effort levels are editable on the card. Connectivity feedback belongs to the model that was tested.

A draft may already contain an inline image when the selected connection loses image support. The composer keeps the draft and asks for another model or removal of the image. For a direct built-in selection, Core checks the prepared image against that connection before admission. An incompatible image cannot be sent through another connection. Existing messages retain their original attachments.

The client scopes its reads by Location, provider and connection. Invalidation must supersede in-flight reads for the affected scope. Catalog reads and the model picker do not change settings. Policy can still deny a configured provider under the [provider policy](./provider-policy.md).

[Definition saves](../../packages/core/src/provider/definition.ts) target an authored document revision. Shared edits affect the platform. A connection patch targets one account. Core owns adoption progress and the reserved credential identity. A pending local save blocks that source while a pending shared change affects all dependent sources. Retrying the same submission resumes or reads its result. A later conflicting revision requires review. Preset Key setup uses the Integration operation's own submission receipt.

Capabilities imported from discovery require evidence tying the observation to the effective source. Reusing a label or a reserved ID does not establish credential continuity. If the credential cannot be verified after an interruption, retain manual choices and ask the user to discover again or enter the properties. Keep secret values out of request history, client recovery drafts and public receipts.

## Revisions and replay

The selection revision protects the user's observed Session choice. The source revision covers the execution configuration, account instance and credential identity. The document digest protects edits to the authored file. Labels and prices alone do not identify a new execution source.

An effort level identifies a user choice. Each adapter translates the effective settings into its own wire fields. Automatic selection and an explicit disabled level are distinct. An invalid explicit choice requires a replacement or a deliberate return to automatic selection. A stale preference can be ignored.

Replay uses the choices actually adopted by output-producing attempts. It retains readable text across changes of account, deployment or mapping. Only compatible spans with sufficient provenance can supply effort updates or opaque continuation state. A historical switch request alone cannot establish the effort used to produce a response.
