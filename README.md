# EcoTrace AI

**Trace your AI footprint.**

A privacy-first browser extension that makes the estimated electricity, water and carbon footprint of AI conversations visible.

## Status
EcoTrace AI observes newly submitted ChatGPT requests using the visible page and saves metadata in the extension's local storage. Look for the leaf indicator directly below the ChatGPT composer, or in the bottom-left corner on unsupported layouts. Expand **EcoTrace AI** for estimated electricity, water and request coverage. Open **Settings** to pause, resume, clear or export. **About estimates** explains the method, source, carbon availability and local retention. Press Escape to close it. In **Settings**, enable **Show estimates beside responses** to label eligible answers. After a reload, a saved estimate is shown again only beside the response whose ID it recorded. Pause and the label setting are saved and apply to every ChatGPT tab. If saved settings cannot be read, observation stays paused until you resume it. When extension storage is unavailable, the widget says how many observations are not yet saved, and a clear shows as pending until storage confirms it. Observations stay in this browser profile's extension storage, across reloads and restarts, until you clear them. Totals update in every open tab. Records contain metadata only: no prompt or reply text. For identified conversations, the widget shows partial estimated electricity and water totals using a June 2025 ChatGPT-wide per-query average. Coverage shows how many observed requests received an estimate. Select it to see why the others did not, such as tools or media, an interrupted response or unconfirmed completion. It also counts send, edit and retry actions the extension recognized but could not match to a new request. Interactions it never recognized are not included. Carbon remains unavailable. See the [methodology](docs/METHODOLOGY.md).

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
3. Open or refresh [ChatGPT](https://chatgpt.com/). Tab to **EcoTrace AI** and press Enter or Space to expand the disclosure. It shows coverage and historical-baseline totals once an eligible request completes. No prompt or account is needed to use the widget.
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
2. Open a conversation containing older messages. In **Settings**, **Observation diagnostics** should stay empty. Send a new text prompt. Expand the attempt to see the conversation ID, observed model label when available, and rough visible token estimates. While the reply streams, check that the same attempt updates.
3. Stop one response, regenerate another, and submit an edited prompt. Check the action and terminal state for each attempt. Navigate away during generation to check for an incomplete (`unknown`) attempt. A newly created chat can acquire a conversation ID while the first response is streaming.
4. Pause observation and send another message. Resume and check that the paused interaction stays absent. **Export metadata** downloads every saved record as JSON. **Clear observations** deletes them in every tab and cancels any active observation.
5. Reload the page and check that the totals return. Open the same conversation in a second tab and check that a new request appears in both.

If a send produces no observation, open **Settings**, expand **Adapter debugging** and choose **Inspect current DOM**. This refreshes visible/total counts for the supported controls, message roles, IDs and text wrappers. After a test send, reopen the panel if navigation collapsed the widget. Check the following fields in order:

| Field | What to check |
| --- | --- |
| Composer selector / Send button selectors | A visible match while the draft is ready to send. Enter and form submission can also start observation. |
| Recognized trusted send events | A single gesture may produce both a click and a submit. These counters measure events, not requests. |
| User correlation / New adjacent assistant | A fresh user turn must match the draft, followed by a fresh assistant ID. Missing wrappers and mismatched text have separate outcomes. |
| Adapter state / generation and completion controls | A matched turn can still be waiting for a generation marker. The stop, streaming and completion flags retain the signals seen during the attempt. |
| Last rejection / Last termination | These distinguish an ignored event, a duplicate, a route change, and expiry after two minutes without progress. |

On a layout with zero role and ID matches, a new matching prompt can appear as **send · submitted**. If the following text block grows visibly, the record updates to **send · streaming** with its evidence labelled. A static unlabelled reply leaves output tokens unavailable. If submission is still missing, choose **Inspect current DOM** after the reply appears. **Text wrapper paths** lists up to four distinct structures around visible text wrappers using only standard tag names and fixed marker names. It can help diagnose missing message boundaries without copying the chat.

For a bug report, copy just the field names and values inside **Adapter debugging**. The panel reports counts, flags and fixed reasons. It excludes message text, DOM markup, attribute values, URLs and conversation identifiers. All inspection runs locally.

The detailed diagnostic view is development-only. Timing runs from the observed action to the observed terminal event and includes browser and network delays. Unrecognized controls, missing identifiers, unsupported languages and ambiguous outcomes can leave fields unavailable or interactions untracked. See the [observation rules](docs/ARCHITECTURE.md).

WXT 0.21.5 accepts Vite 8. The npm lockfile resolves WXT, the React plugin and Vite+ 1.9.0 to the same Vite 8.4.0 core. WXT owns development and extension packaging, including manifest generation. The project-local Vite+ CLI runs lint and Vitest. [WXT Vite configuration](https://wxt.dev/guide/essentials/config/vite.html) · [Vite+ local CLI](https://viteplus.dev/guide/local-cli)

See the [architecture](docs/ARCHITECTURE.md), [methodology](docs/METHODOLOGY.md) and [contributor instructions](AGENTS.md).

## Roadmap

| Phase | Milestone | Status |
| --- | --- | --- |
| 1 | [Foundation and local installable extension shell](https://github.com/francescoiacono/ecotrace-ai/issues/1) | Complete |
| 2 | [ChatGPT observation and request lifecycle](https://github.com/francescoiacono/ecotrace-ai/issues/2) | Complete |
| 3 | [Versioned estimation engine and tests](https://github.com/francescoiacono/ecotrace-ai/issues/3) | Complete |
| 4 | [In-chat widget and accessibility](https://github.com/francescoiacono/ecotrace-ai/issues/4) | Complete |
| 5 | [Persistent local storage and preferences](https://github.com/francescoiacono/ecotrace-ai/issues/5) | Complete |
| 6 | [Architecture refactor and developer documentation](https://github.com/francescoiacono/ecotrace-ai/issues/11) | Planned |
| 7 | [Historical conversation estimation](https://github.com/francescoiacono/ecotrace-ai/issues/12) | Planned |
| 8 | [Multimodal and tool activity tracking](https://github.com/francescoiacono/ecotrace-ai/issues/13) | Planned |
| 9 | [Advanced environmental estimation research](https://github.com/francescoiacono/ecotrace-ai/issues/14) | Planned |
| 10 | [Historical footprint dashboard](https://github.com/francescoiacono/ecotrace-ai/issues/15) | Planned |
| 11 | [Additional AI providers and browsers](https://github.com/francescoiacono/ecotrace-ai/issues/6) | Planned |

Tracking and estimation remain separate: an observed interaction can be recorded without an environmental estimate. Retrospective estimates must be distinguishable from live observations and deduplicated. The architecture refactor is intentionally scheduled before expanding these capabilities; it preserves behaviour and privacy while making the codebase easier to extend.

## Licence
MIT.

EcoTrace AI is an independent project, not affiliated with OpenAI. No actual data centre telemetry is available to the extension.
