# Architecture

## Phase 1 implementation

Chromium injects `entrypoints/chatgpt.content/index.tsx` into the top-level ChatGPT page through a static HTTPS match. The content script attaches a Shadow DOM host to the body and renders `src/ui/Widget.tsx` with a bundled Panda stylesheet. The widget uses a native disclosure and keeps its controls outside ChatGPT's composer. On a pathname change, it unmounts the React root and mounts a fresh disclosure. WXT context invalidation removes the widget.

`src/domain/contracts.ts` defines the observation metadata and per-metric estimate types for future phases. The foundation produces no records and has no background worker, storage or estimator. Chromium tests exercise the packaged content script against synthetic pages.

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
