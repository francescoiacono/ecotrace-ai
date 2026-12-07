# EcoTrace AI — agent instructions

## Product
EcoTrace AI is a free, open-source, local-first browser extension that makes the estimated environmental footprint of AI interactions visible. Start with ChatGPT on Chromium; design platform adapters so other providers can be added later. Never claim actual metered consumption.

## Stack and conventions
- WXT, React, strict TypeScript, Panda CSS, IndexedDB, Vitest. Prefer Vite+ (`vp`) where compatible with WXT; document any necessary fallback. Use one package manager and commit its lockfile. Verify current official setup docs before choosing versions.
- Use accessible, responsive React components, semantic HTML, keyboard navigation and CSS tokens; support light and dark mode. No Tailwind. Keep dependencies small; no backend, accounts, API keys, telemetry, or remote code.
- Separate platform observation, estimation, persistence and UI. Keep the estimator pure and deterministic; inject assumptions explicitly. Avoid speculative abstractions and unrelated refactors.

## Privacy and browser behaviour
- Request only permissions needed for the supported ChatGPT site. No broad host access, network interception, private endpoints, or reading cookies/auth tokens.
- Process visible message text locally and transiently. Persist only minimal identifiers, timestamps, numeric usage/impact data and methodology version; never store raw prompts or replies. Do not send user content anywhere.
- Track newly observed requests only; historical messages loaded from the DOM do not prove new inference. Handle streaming, navigation, edits, retries, stopped responses and duplicate observer events; distinguish incomplete/untracked interactions. Use stable IDs where available and idempotent upserts. If uncertain, mark a record incomplete rather than silently double-count.
- Provide clear/delete/export controls and an explicit pause option. Never interfere with the host site's input or accessibility.

## Environmental integrity
- Read `docs/METHODOLOGY.md` before implementing calculations. Every coefficient must have a source, date, scope and version. Never fabricate model specs, token counts, geographic location, PUE, water factors or confidence intervals.
- Visible tokens are estimates, not provider billing tokens. Hidden reasoning, tools, caching, backend routing and data centre location are unknown. Unsupported requests are unestimated, not zero.
- Label all estimates and distinguish averages, scenario bounds and measured data. Do not scale a per-query average by token count without a validated calibration. Preserve method versions for historical records; do not silently mix incompatible scopes.
- Water consumption and withdrawal are different; direct and indirect water must not be double counted. CO2e scope must be stated. Prefer unavailable to unsupported precision.

## Delivery and verification
- Implement small vertical slices; consult `docs/ARCHITECTURE.md` and update documentation with changes.
- Add deterministic unit tests for calculations, unit conversion, aggregation and deduplication. Use synthetic DOM fixtures for streaming/navigation/regeneration and never commit real conversations.
- Run lint, typecheck, tests and extension build before reporting completion. Validate in Chromium manually where possible. Report exact commands/results and anything not tested. Avoid claiming live tracking until verified.
- Do not publish to a store, deploy, or change repository visibility without explicit instruction.
