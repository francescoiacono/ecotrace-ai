# Architecture

## Extension shell

Chromium injects `entrypoints/chatgpt.content/index.tsx` into the top-level ChatGPT page through a static HTTPS match. The content script creates one Shadow DOM host, React root and bundled Panda stylesheet. The ChatGPT integration in `src/platforms/chatgpt/widget.ts` places the host immediately after a unique recognized composer form when its parent layout can accept another row. Otherwise the indicator floats at the bottom-left. Mutation, resize and scroll events coalesce into animation frames to reconcile placement, theme and panel bounds. The panel uses the browser top layer to avoid clipping and leaves the composer accessible. It opens above the form when space allows. Host theme markers and color scheme take precedence over the system preference. Navigation resets the disclosure and response bindings. Records, unmatched counts, pause state and the response-label preference persist in extension storage (see Phase 5). WXT invalidation disconnects observers, the storage port and the UI.

`src/ui/Widget.tsx` renders metrics, coverage, methodology, controls and a slot for development diagnostics independently of host selectors. The collapsed overview shows only estimation coverage as "N of M requests" with a bar. Activating that row (a button with `aria-expanded`) reveals a compact breakdown in two parts. Observation lists requests tracked in this tab and, when nonzero, recognized request actions that never matched a new request. Estimation lists the estimated count and each exclusion group with a nonzero count. The optional response label starts disabled. On eligible completion the observer supplies the correlated assistant element alongside its metadata. The integration keeps a weak reference and checks its identity, conversation and response action before attaching a label. Clearing records removes their labels. DOM replacement never binds an old estimate to a live answer that replaced it. After a reload, a saved estimate is labelled only under the rules in Phase 5. DOM references do not enter exports.

## Phase 2 observation

`src/platforms/chatgpt/observe.ts` listens for trusted composer actions and scoped edit/regenerate controls. On an action it snapshots existing message IDs, then watches DOM changes while the attempt is pending. A send or edit must match the submitted visible text. A regeneration must identify the user turn that precedes the activated control (or, for a menu rendered in a portal, the control that opened it). The late-2026 layout puts a prompt and its reply in one `data-turn-key` container, so the comparison uses the control rather than the turn. Comparing against the turn matched the previous prompt and left retries waiting until they expired. An inline edit box is a labelled ProseMirror textbox in a form inside `main`, so it matches the composer selector. Input inside a transcript turn is therefore never read as a composer send. Only a click on its Send or Save control starts an edit. Enter in that box inserted a line break when inspected on 2026-12-08. The adapter looks for generation UI and the adjacent assistant message with a fresh ID. Historical hydration or navigating to a different branch cannot start an attempt by itself.

Each published attempt has one local ID throughout pending, streaming and terminal updates. A stop control or a streaming marker establishes generation. Completion requires a correlated response with visible output, the generation marker gone, and a response-level copy action. A generic Copy control in the late-2026 layout additionally requires a correlated terminal turn state. Code and message-body controls do not establish completion. An observed stop yields `stopped`. Lost correlation, navigation away, pause, or two minutes without recognized progress leaves a published attempt `unknown`. On layouts without message IDs, a trusted send can instead produce a `submitted` record. This requires the editor to clear and the first new visible outer text block in the same main region to exactly match the draft, with earlier blocks still in place. Nested formatting spans count once. The adapter reports `visible-text-growth` only after the same following block grows across samples. Static text alone supplies no output estimate. DOM replacement, uncertain boundaries, timeout or navigation leave published observations incomplete. Silence cannot establish completion. Uncorrelated intents expire untracked. The adapter reports each one by conversation, as a count with no content, unless pause, disposal or page close ended it. A recognized retry control whose prompt cannot be identified on a supported route counts the same way, once per click. It never starts or replaces an attempt, so it creates no record. A retry rejected because a reply is already generating is not counted. The widget shows these as unmatched request actions. They have no record and are not estimated. The count covers only send, edit and retry actions the adapter recognized. Interactions it never recognized are absent, not zero. The first send from `/` can follow its matching user turn onto a conversation route. Reload ends the page session; saved records remain.

`src/domain/contracts.ts` describes the emitted metadata. Input counts cover the newly submitted prompt (the original visible user turn for a regeneration). Output counts cover the rendered answer. A response model slug takes precedence over a recognizable visible model-picker label. The source is recorded and either field can be unavailable. Duration covers the observed action through termination, including interruption detection time. A model label cannot identify backend routing. DOM markers, English action labels, and stable IDs limit coverage.

The content script sends each attempt revision to the background store. It releases the temporary draft after correlation or cancellation and reads rendered reply text only to derive metadata. Pause, clear and JSON export act on the whole extension store. Development builds expose a local selector snapshot and the decision path before a record is published. Composer lookup uses visible matches within the event's form when present. The signed-out landing page inspected on 2026-12-07 exposed `textarea#mobile-composer-prompt[name="prompt"]` and a submit button labelled “Send message”. The adapter accepts that button only in a supported composer form. A reported conversation layout uses a labelled, editable ProseMirror textbox inside both a form and the main landmark. Enter on that editor can start an intent without a recognized send button. The signed-in conversation layout inspected on 2026-12-07 has no author-role or message-ID attributes: prompts carry `data-accepted-prompt-id`, responses carry `data-chatgpt-assistant-response` with their ID in `data-chatgpt-search-message-ids`, and the controls are labelled “Stop” and “Copy”. A hidden duplicate composer can hold its own Stop button, so only a visible one counts. Sending from a new chat replaces `/` with a placeholder `/c/local-chatgpt%3A<id>` route and then the server-assigned `/c/<id>`; the adapter follows both steps and records only the final ID. The evidence field distinguishes submission, observed text growth and generation controls. Debugging instrumentation accepts enumerated outcomes and counts and is separate from exported observations. A published record also carries the response's host ID when one was observed (`responseId`). A placeholder ID beginning with `fallback`, seen on 2026-12-08 before the real ID, is not kept.

## Phase 3 estimation

`src/estimation/estimate.ts` takes observation metadata and an explicit versioned profile. The content script estimates each update for immediate display. The background store estimates it again with its own profile when saving, and that saved estimate is authoritative. Composition-time attachment and active-tool signals, media in the prompt or reply, and media or tool sidecars belonging to the current prompt/answer or its transcript interval make an attempt unsupported. The adapter snapshots existing markers at send time and uses turn ownership and transcript boundaries to exclude historical sidecars. It checks removal mutations so a tool card or tool attribute can qualify even if it disappears before the next animation frame. Unsupported classification stays with the attempt through completion. Hidden tools remain unobservable.

The widget aggregates compatible estimates for the identified conversation across every saved attempt in it, plus any of this page's attempts not yet saved. It reports estimated and unestimated counts and rounds quantities only for display. Each estimate carries an `exclusion` code: the first eligibility check the attempt failed, or null when estimated. Totals group unestimated attempts by that code. An attempt with a different profile, version or metric scope counts as `incompatible-method`. A lifecycle upsert moves an attempt between groups rather than counting it twice. Unmatched request actions are stored apart from observations and are cleared with them. Counts are kept per conversation. Actions from a page without a conversation ID, such as `/` before the first prompt is accepted, are kept in one separate count. That count appears in every conversation's breakdown and never merges into a conversation's own count. Clear is available whenever saved records or unmatched counts exist. Export appears only when records exist. A provisional or missing conversation ID cannot pool unrelated observations. Clearing records also clears totals in every open tab. The metadata export retains its array structure and adds an `impact` object to each record.

## Phase 5 persistence

### Ownership and modules

The background service worker owns one IndexedDB database, `ecotrace`, in the extension's origin. Content scripts never open it. `entrypoints/background.ts` only accepts ports from this extension's own content script on `https://chatgpt.com/` and passes them to `src/background/service.ts`. No permission was added: runtime ports and extension-origin IndexedDB need none.

| Module | Owns |
| --- | --- |
| `src/storage/database.ts` | Promise wrappers, versioned open, transactions |
| `src/storage/schema.ts` | Database name and the ordered migration list |
| `src/storage/repository.ts` | Upsert, unmatched, snapshot, export, clear, preference and interrupted-attempt rules |
| `src/messaging/protocol.ts` | Message types and strict validators |
| `src/messaging/client.ts` | The content side of the port: reconnection, resend and retry |
| `src/background/service.ts` | Sessions, the request queue, broadcasts, sweeping |
| `src/content/session.ts` | One page's view: local attempts merged with the saved snapshot |

### Schema (version 1)

| Store | Key | Indexes | Row |
| --- | --- | --- | --- |
| `observations` | `attemptId` | `conversation` (`conversationKey`), `open` | The exported record (observation metadata and its `impact`) plus `conversationKey` (conversation ID, or `""` when none), `open` (1 until an end time), `session`, `revision`, `epoch`, `closedBy` (`observer`, `store` or null) and `savedAtMs` |
| `unmatched` | `eventId` | `conversation` | One row per recognized unmatched action: `conversationKey`, `epoch`, `savedAtMs` |
| `settings` | `key` (`"settings"`) | none | `epoch`, `clearedAtMs` (when the latest clear was requested), `paused`, `responseIndicators`, `changedAtMs` (when each preference was last chosen). Missing fields read as their defaults, so the row needs no migration |

`migrations[n]` upgrades version n to n + 1 inside the single upgrade transaction, so a failed step rolls the whole upgrade back. Released steps never change. A stored version newer than the build fails with `VersionError` and leaves the data untouched. The connection closes on `versionchange` so a newer build can upgrade. Rows hold no prompt, reply, title, URL, image or DOM content. Export removes the bookkeeping fields.

### Messaging

Each content-script instance opens a runtime port named with a random session UUID for that page load. Requests are `{id, type, ...}`. Replies are `{id, ok: true, result}` or `{id, ok: false, error}`, with error `invalid` or `storage-unavailable`.

| Type | Payload | Result |
| --- | --- | --- |
| `snapshot` | `conversationId` | Settings, the conversation's saved records, unmatched counts (`conversation`, `unidentified`, `any`) and whether any record exists |
| `upsert` | `revision`, `epoch`, `observation` | `saved`, `duplicate`, `stale` or `rejected` |
| `unmatched` | `eventId`, `epoch`, `conversationId` | `saved`, `duplicate` or `stale` |
| `preference` | `name` (`paused` or `responseIndicators`), `value`, `atMs` (when the user chose it) | Stored settings. The choice applies only if it is newer than the stored one |
| `clear` | `epoch` the page last saw, or null if it never reached the store, and `requestedAtMs` | Settings with the new epoch, or the current settings if that epoch has already passed (or, for null, if a clear requested later already ran) |
| `export` | none | All public records, oldest first |

After any saved change the worker sends `{type: "changed", settings}` to every port, including the writer's. Each tab applies the settings and requests a new snapshot. The worker rebuilds every observation from whitelisted fields. Conversation and response IDs must match `[\w-]{1,128}`, model labels `[\w.\- ]{1,64}`, and attempt and event IDs must be UUIDs. Counts and times must be finite and non-negative, and enums must be known values. Any other field or value is rejected, not stored.

### Lifecycle and deduplication

- Requests from all tabs run one at a time in arrival order, so a page's read after its write always sees it.
- Each upsert runs in one read-write transaction over `observations` and `settings`. An upsert from an older epoch returns `stale`. An attempt is owned by the session that first saved it; another session gets `rejected`. A revision not above the stored one, or any update to an attempt the observer already closed, is a `duplicate`. Repeated observer events, resends after reconnect and duplicate deliveries are therefore harmless.
- A conversation ID is set once. A record saved on `/` without one gains it when the attempt is promoted, and later route changes never move it.
- Clear runs in one transaction: it deletes all observations and unmatched rows and increments the epoch. Every tab then cancels its active attempt, drops local entries from the old epoch, removes labels and ignores late events for those attempts. The store rejects anything still in flight with the old epoch, so cleared records cannot return. A clear names the epoch it saw, so a clear resent after a lost reply, or a second tab clearing at the same moment, deletes nothing saved after the first clear.
- A page that has not yet reached the store holds its observations with an unknown epoch. When it learns the settings, anything it observed before `clearedAtMs` is dropped as part of that clear. Later observations join the current epoch and are saved. The same applies to observations made while this page's own clear is pending.
- When a port disconnects, the worker waits a grace period (5 s), then closes any open attempt whose session is not connected and whose last save is older than the grace period. It is closed as `unknown`, ending at its last save, and re-estimated as `unconfirmed-completion` (`closedBy: "store"`). If the page was only cut off and reconnects, its next revision supersedes the closure. The sweep also runs after the worker starts, once a grace period has passed, for pages that went away while it was stopped.
- A stopped service worker drops every port. The content client reconnects with the same session ID and resends unanswered requests in their original order. The worker reopens the database lazily and retries opening after a failure. Broadcasts sent while disconnected are lost, so every reconnection requests a fresh snapshot, settings included, even when nothing was pending.

### Failure and preferences

A content script observes nothing until the saved pause state arrives. If the store does not answer within 5 s, or a snapshot fails, it fails closed: observation stays paused and the status reads "Paused · saved settings unavailable", because the user may have paused tracking. Resuming is then an explicit choice for that page, saved once storage responds. While storage is unavailable the page keeps attempts in memory. The status counts them ("N not saved · storage unavailable"), and the coverage breakdown lists "Not yet saved, this page only". The page asks for a snapshot again every 5 s. When one succeeds, it saves what it observed meanwhile, subject to the epoch rule above. A failed write is retried every 2 s until it is saved.

Preference choices are ordered by when the user made them. A page applies its choice at once and keeps it until the store confirms it or reports a newer choice from another tab. The store ignores a choice older than the stored one, so a delayed retry never undoes a newer choice in any tab.

A clear drops this page's unsaved data at once but reports "Clearing saved data", or "Clear pending · storage unavailable", until the store confirms the deletion. Until then saved records remain and are still shown. If the extension can no longer be reached, the clear reports "Clear failed · saved data remains". A failed interrupted-attempt sweep is retried with the same checks. A restored response label is rechecked on every sync and is hidden while its ID matches more than one response. When the store cannot answer, export falls back to this page's records and names the file `ecotrace-unsaved-page-observations.json`. Pause and the label preference are global and apply to every open ChatGPT tab.

### Restored labels

After a reload, a saved estimate can label a response only when all of these hold. The record is complete and estimated, and belongs to the current conversation. Its `responseId` matches exactly one rendered assistant element. That element passes the same completion-control check as a live label. A missing, repeated or placeholder ID leaves the response unlabelled; the conversation totals still include it.

## Structure

```
entrypoints/
  background.ts         # thin: port checks, starts the store
  chatgpt.content/      # thin: wires adapter, session, store client and widget
src/
  background/           # store service: sessions, queue, broadcast, sweep
  content/              # per-page session state
  messaging/            # protocol, validation, port client
  platforms/chatgpt/    # selectors, lifecycle, observation adapter, DOM integration
  domain/               # observation and estimate contracts
  estimation/           # pure functions and versioned source profiles
  storage/              # IndexedDB schema, migrations, repository
  ui/                   # accessible widget components
tests/                  # synthetic fixtures, unit and Chromium tests
docs/
```

The broader module restructuring is Phase 6.

## Data flow
Visible new request/response -> platform adapter -> transient token estimation -> metadata-only observation -> runtime port -> background validation -> pure estimator -> IndexedDB -> change broadcast -> per-tab snapshot -> widget. The page shows its own attempts immediately; the store is the source of truth for everything else. Use an isolated Shadow DOM root for injected UI. No request payloads leave the extension.

## Observation lifecycle
Observe a new user action and correlated assistant response; maintain pending/streaming/complete/stopped/unknown states. Historical DOM hydration must not be counted. Handle SPA navigation and observer teardown. Regenerated responses are distinct inference attempts if observed; edits may branch. Group by conversation ID when available; use locally generated IDs only when stable correlation is possible. No retroactive claims for activity before installation or while paused. Unsupported modalities should have an explicit status, not zero impact.

## Record design
Store local attempt ID, conversation identifier (minimal/opaque where practical), provider, observed model label or unknown, start/end timestamps, modality, status, optional visible input/output token estimates and estimator version. Store each metric as an estimate or unavailable with reason, units and scope. No message text, credentials, URLs with sensitive query parameters, or raw DOM. Capture counts before discarding text. Keep incomplete records distinguishable from completed supported records.

Use one extension-owned IndexedDB database (not the host site's origin); background writes must survive service-worker restart and be idempotent. Use transactional upserts and explicit schema migrations. Aggregates derive from records; track coverage separately. Do not merge estimates with incompatible scopes without a visible warning.

## UI
Compact composer-adjacent indicator (or nonintrusive alternative if host changes); expand to electricity (Wh), water (mL) and carbon (g CO2e, if available), with method and coverage. Use Estimated labels and a details view. Support keyboard interaction, reduced motion, contrast, dark/light and mobile-size layouts. No fake live numbers outside explicitly marked development fixtures.

## Acceptance criteria for foundation
- WXT extension installs locally in Chromium; ChatGPT-only host permission.
- React/Panda widget shell mounts once and safely unmounts on navigation.
- Empty state is truthful; no fabricated or historical estimates.
- Typed contracts for observations and estimates; synthetic unit tests.
- Documented development, test and build commands; CI runs them.
- No outbound user-data requests or persistent message text.
