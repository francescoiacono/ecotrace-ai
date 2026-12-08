# Architecture

## Extension shell

Chromium injects `entrypoints/chatgpt.content/index.tsx` into the top-level ChatGPT page through a static HTTPS match. The content script creates one Shadow DOM host, React root and bundled Panda stylesheet. The ChatGPT integration in `src/platforms/chatgpt/widget.ts` places the host immediately after a unique recognized composer form when its parent layout can accept another row. Otherwise the indicator floats at the bottom-left. Mutation, resize and scroll events coalesce into animation frames to reconcile placement, theme and panel bounds. The panel uses the browser top layer to avoid clipping and leaves the composer accessible. It opens above the form when space allows. Host theme markers and color scheme take precedence over the system preference. Navigation resets the disclosure and response bindings, while records, pause state and the response-label preference live in tab memory. WXT invalidation disconnects observers and removes the UI.

`src/ui/Widget.tsx` renders metrics, coverage, methodology, controls and a slot for development diagnostics independently of host selectors. The collapsed overview shows only estimation coverage as "N of M requests" with a bar. Activating that row (a button with `aria-expanded`) reveals a compact breakdown in two parts. Observation lists requests tracked in this tab and, when nonzero, recognized request actions that never matched a new request. Estimation lists the estimated count and each exclusion group with a nonzero count. The optional response label starts disabled. On eligible completion the observer supplies the correlated assistant element alongside its metadata. The integration keeps a weak reference and checks its identity, conversation and response action before attaching a label. Clearing or evicting records removes their labels. DOM replacement never binds an old estimate to a newly hydrated answer. DOM references do not enter exports.

## Phase 2 observation

`src/platforms/chatgpt/observe.ts` listens for trusted composer actions and scoped edit/regenerate controls. On an action it snapshots existing message IDs, then watches DOM changes while the attempt is pending. A send or edit must match the submitted visible text. A regeneration must identify the user turn that precedes the activated control (or, for a menu rendered in a portal, the control that opened it). The late-2026 layout puts a prompt and its reply in one `data-turn-key` container, so the comparison uses the control rather than the turn. Comparing against the turn matched the previous prompt and left retries waiting until they expired. An inline edit box is a labelled ProseMirror textbox in a form inside `main`, so it matches the composer selector. Input inside a transcript turn is therefore never read as a composer send. Only a click on its Send or Save control starts an edit. Enter in that box inserted a line break when inspected on 2026-12-08. The adapter looks for generation UI and the adjacent assistant message with a fresh ID. Historical hydration or navigating to a different branch cannot start an attempt by itself.

Each published attempt has one local ID throughout pending, streaming and terminal updates. A stop control or a streaming marker establishes generation. Completion requires a correlated response with visible output, the generation marker gone, and a response-level copy action. A generic Copy control in the late-2026 layout additionally requires a correlated terminal turn state. Code and message-body controls do not establish completion. An observed stop yields `stopped`. Lost correlation, navigation away, pause, or two minutes without recognized progress leaves a published attempt `unknown`. On layouts without message IDs, a trusted send can instead produce a `submitted` record. This requires the editor to clear and the first new visible outer text block in the same main region to exactly match the draft, with earlier blocks still in place. Nested formatting spans count once. The adapter reports `visible-text-growth` only after the same following block grows across samples. Static text alone supplies no output estimate. DOM replacement, uncertain boundaries, timeout or navigation leave published observations incomplete. Silence cannot establish completion. Uncorrelated intents expire untracked. The adapter reports each one by conversation, as a count with no content, unless pause, disposal or page close ended it. A recognized retry control whose prompt cannot be identified on a supported route counts the same way, once per click. It never starts or replaces an attempt, so it creates no record. A retry rejected because a reply is already generating is not counted. The widget shows these as unmatched request actions. They have no record and are not estimated. The count covers only send, edit and retry actions the adapter recognized. Interactions it never recognized are absent, not zero. The first send from `/` can follow its matching user turn onto a conversation route. Reload discards the tab session.

`src/domain/contracts.ts` describes the emitted metadata. Input counts cover the newly submitted prompt (the original visible user turn for a regeneration). Output counts cover the rendered answer. A response model slug takes precedence over a recognizable visible model-picker label. The source is recorded and either field can be unavailable. Duration covers the observed action through termination, including interruption detection time. A model label cannot identify backend routing. DOM markers, English action labels, and stable IDs limit coverage.

The content script upserts the latest 20 attempts by ID in tab memory. It releases the temporary draft after correlation or cancellation and reads rendered reply text only to derive metadata. Pause, clear and JSON export act on the current tab. Development builds expose a local selector snapshot and the decision path before a record is published. Composer lookup uses visible matches within the event's form when present. The signed-out landing page inspected on 2026-12-07 exposed `textarea#mobile-composer-prompt[name="prompt"]` and a submit button labelled “Send message”. The adapter accepts that button only in a supported composer form. A reported conversation layout uses a labelled, editable ProseMirror textbox inside both a form and the main landmark. Enter on that editor can start an intent without a recognized send button. The signed-in conversation layout inspected on 2026-12-07 has no author-role or message-ID attributes: prompts carry `data-accepted-prompt-id`, responses carry `data-chatgpt-assistant-response` with their ID in `data-chatgpt-search-message-ids`, and the controls are labelled “Stop” and “Copy”. A hidden duplicate composer can hold its own Stop button, so only a visible one counts. Sending from a new chat replaces `/` with a placeholder `/c/local-chatgpt%3A<id>` route and then the server-assigned `/c/<id>`; the adapter follows both steps and records only the final ID. The evidence field distinguishes submission, observed text growth and generation controls. Debugging instrumentation accepts enumerated outcomes and counts and is separate from exported observations. Durable extension-owned storage is a later phase.

## Phase 3 estimation

`src/estimation/estimate.ts` takes observation metadata and an explicit versioned profile. The content script attaches the estimate to each tab-memory upsert. Composition-time attachment and active-tool signals, media in the prompt or reply, and media or tool sidecars belonging to the current prompt/answer or its transcript interval make an attempt unsupported. The adapter snapshots existing markers at send time and uses turn ownership and transcript boundaries to exclude historical sidecars. It checks removal mutations so a tool card or tool attribute can qualify even if it disappears before the next animation frame. Unsupported classification stays with the attempt through completion. Hidden tools remain unobservable.

The existing widget aggregates compatible estimates for the identified conversation across the latest 20 retained attempts in the tab. It reports estimated and unestimated counts and rounds quantities only for display. Each estimate carries an `exclusion` code: the first eligibility check the attempt failed, or null when estimated. Totals group unestimated attempts by that code. An attempt with a different profile, version or metric scope counts as `incompatible-method`. A lifecycle upsert moves an attempt between groups rather than counting it twice. Unmatched request action counts live in tab memory beside the records and are cleared with them. Counts are kept per conversation. Actions from a page without a conversation ID, such as `/` before the first prompt is accepted, are kept in one separate tab-level count. That count appears in every conversation's breakdown and never merges into a conversation's own count. Clear is available whenever records or unmatched counts exist. Export appears only when records exist. A provisional or missing conversation ID cannot pool unrelated observations. Clearing the tab records also clears totals. The metadata export retains its array structure and adds an `impact` object to each record.

## Planned structure

Proposed layout (adapt to WXT conventions):

```
entrypoints/
  chatgpt.content/       # isolated widget and visible DOM observer
  background.ts         # message routing and persistence owner
  popup/                # pause/settings and coverage
src/
  platforms/chatgpt/    # selectors, lifecycle, observation adapter
  domain/               # usage records, estimate types and invariants
  estimation/           # pure functions and versioned source profiles
  storage/              # IndexedDB migrations, idempotent upserts
  ui/                   # reusable, accessible widget components
  utils/                # formatting, units
tests/                  # synthetic fixtures, unit/integration tests
docs/
```

## Data flow
Visible new request/response -> platform adapter -> transient token estimation (optional) -> metadata-only observation -> extension background -> pure estimator -> IndexedDB -> widget/history. UI gets aggregates through extension messaging. Use an isolated Shadow DOM root for injected UI. No request payloads leave the extension.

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
