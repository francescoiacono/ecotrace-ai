# EcoTrace AI

**Trace your AI footprint.**

A privacy-first browser extension that makes the estimated electricity, water and carbon footprint of AI conversations visible.

## Status
Foundation / planning. No working extension yet. Estimates are not actual provider telemetry.

## MVP
- ChatGPT text interactions observed locally in Chromium.
- Compact in-chat widget with per-conversation electricity and water estimates, carbon where defensible, and coverage/limitations.
- Per-response breakdown and local history, with pause, export and delete controls.
- Transparent methodology and versioned assumptions; no user accounts, analytics or remote processing.

## Stack
WXT · React · TypeScript · Panda CSS · IndexedDB · Vitest. Prefer Vite+ tooling where compatible.

## Development
Start with [AGENTS.md](AGENTS.md), [architecture](docs/ARCHITECTURE.md) and [methodology](docs/METHODOLOGY.md). The extension scaffold and verified setup commands are the first implementation milestone. See [the initial Codex task](CODEX-PROMPT.md).

## Roadmap
1. Foundation and local installable extension shell.
2. ChatGPT observation and request lifecycle.
3. Versioned estimation engine and tests.
4. In-chat widget and accessibility.
5. Local history and export.
6. Additional AI providers and browsers.

## Licence
MIT.

EcoTrace AI is an independent project, not affiliated with OpenAI. No actual data centre telemetry is available to the extension.
