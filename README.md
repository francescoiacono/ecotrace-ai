# EcoTrace AI

**Trace your AI footprint.**

A privacy-first browser extension that makes the estimated electricity, water and carbon footprint of AI conversations visible.

## Status
Phase 2 observes newly submitted ChatGPT requests using the visible page. Expand **EcoTrace AI** to pause observation, clear recent attempts, or export their metadata. Each tab keeps up to 20 attempts in memory until reload. Footprint estimates are unavailable.

## MVP
- ChatGPT text interactions observed locally in Chromium.
- Compact in-chat widget with per-conversation electricity and water estimates, carbon where defensible, and coverage/limitations.
- Per-response breakdown and local history, with pause, export and delete controls.
- Transparent methodology and versioned assumptions; no user accounts, analytics or remote processing.

## Stack
WXT · React · TypeScript · Panda CSS · IndexedDB · Vitest. Prefer Vite+ tooling where compatible.

## Install locally

Use Node.js 24 LTS (24.11 or newer in the 24.x line) and its bundled npm. From the repository root, run:

```sh
npm ci
npm run build
```

1. Open `chrome://extensions` in Chromium or Chrome and enable **Developer mode**.
2. Choose **Load unpacked** and select the generated `.output/chrome-mv3` directory containing `manifest.json`.
3. Open or refresh [ChatGPT](https://chatgpt.com/). Tab to **EcoTrace AI** and press Enter or Space to expand the disclosure. It explains why estimates are unavailable. No prompt or account is needed to use the widget.
4. After rebuilding, click **Reload** on the extension card and refresh the ChatGPT tab.

## Development and tests

Run `npm run dev`, keep the terminal open, and load `.output/chrome-mv3-dev` unpacked in a separate Chromium profile. WXT watches source changes. For hot reload, WXT adds a localhost permission, a development worker and the tabs and scripting permissions. The production manifest contains only the ChatGPT content-script match. Use the production directory above for everyday installation.

```sh
npm run lint
npm run typecheck
npx playwright install chromium
npm test
```

On Linux CI, use `npx playwright install --with-deps chromium`. `npm test` builds the production and development extensions and exercises both in Chromium against synthetic pages.

### Validate observations in ChatGPT

1. Run `npx wxt build --mode development`, then load `.output/chrome-mv3-dev` unpacked in a separate Chromium profile. Enable only one EcoTrace build in that profile. Refresh ChatGPT and expand the **EcoTrace AI** widget inside the page.
2. Open a conversation containing older messages. **Observation diagnostics** should stay empty. Send a new text prompt. Expand the attempt to see the conversation ID, observed model label when available, and rough visible token estimates. While the reply streams, check that the same attempt updates.
3. Stop one response, regenerate another, and submit an edited prompt. Check the action and terminal state for each attempt. Navigate away during generation to check for an incomplete (`unknown`) attempt. A newly created chat can acquire a conversation ID while the first response is streaming.
4. Pause observation and send another message. Resume and check that the paused interaction stays absent. **Export metadata** downloads the retained records as JSON. **Clear observations** discards them and cancels any active observation.

The detailed diagnostic view is development-only. Timing runs from the observed action to the observed terminal event and includes browser and network delays. Unrecognized controls, missing identifiers, unsupported languages and ambiguous outcomes can leave fields unavailable or interactions untracked. See the [observation rules](docs/ARCHITECTURE.md).

WXT 0.21.5 accepts Vite 8. The npm lockfile resolves WXT, the React plugin and Vite+ 1.9.0 to the same Vite 8.4.0 core. WXT owns development and extension packaging, including manifest generation. The project-local Vite+ CLI runs lint and Vitest. [WXT Vite configuration](https://wxt.dev/guide/essentials/config/vite.html) · [Vite+ local CLI](https://viteplus.dev/guide/local-cli)

See the [architecture](docs/ARCHITECTURE.md), [methodology](docs/METHODOLOGY.md) and [contributor instructions](AGENTS.md).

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
