# Estimation methodology

## Scope and caveats
EcoTrace AI estimates, not measures, the environmental impact of remote AI inference. The browser does not expose actual GPU power, hidden reasoning tokens, cache hit rates, hardware, electricity mix or cooling system. Visible conversation text is not equivalent to actual processed tokens. The first version deliberately prioritises transparent coverage over apparent precision.

## Visible text heuristic (Phase 2)

`visible-chars-v1` rounds visible character count divided by four up to the next integer. This is a rough size estimate based on OpenAI’s English-text guidance, accessed 2026-12-07. The implementation limits the heuristic to nonempty ASCII text. ASCII does not establish the language, and estimates for code and non-English text can be particularly inaccurate. Empty, non-ASCII or unavailable text has a null estimate. Counts exclude conversation history, hidden reasoning, tools and billing overhead. They do not feed any environmental calculation. [OpenAI token guidance](https://help.openai.com/en/articles/4936856-understanding-and-counting-tokens)

## Baseline profile

Phase 3 ships `chatgpt-query-average-2025-06` version `1.0.0`. Sam Altman published the figures on 2025-06-10. The source was checked on 2026-12-08. This profile interprets gallons as US liquid gallons. The exact unit conversion is documented in [NIST Handbook 44 (2024), Appendix C](https://www.nist.gov/system/files/documents/2024/01/14/NIST%20HB%2044%202024%20Appendix%20C%20General%20Tables%20of%20Units%20of%20Measurement.pdf).

Estimation requires a completed, time-bounded ChatGPT attempt, generation-control evidence and observed text modality. A completed retry or edit is independently eligible under its own attempt ID. Missing model labels and visible token counts do not affect the historical average. Submissions, inferred text growth, unknown outcomes and detected tools or media remain unestimated. The DOM can reveal only visible tool activity.

Conversation totals use the latest retained snapshot per attempt and include only the active conversation's matching profile version and scopes. Exports retain the per-attempt source URL, profile ID, version, metric units, scopes and reasons for unavailable values. With no eligible requests the covered count is zero and the footprint is unavailable. No geographic or carbon factor is assumed.
A June 2025 statement by Sam Altman reports a ChatGPT average of 0.34 Wh and 0.000085 US gallons of water per query (~0.322 mL using 3,785.411784 mL/US gallon). Source: https://blog.samaltman.com/the-gentle-singularity/

This is a historical provider-reported average, not a per-model measurement. The underlying methodology and water boundary are not disclosed in that statement. Use only as a labelled illustrative baseline per observed completed supported text request. Do not adjust it for length, reasoning mode or token counts without validation. Do not apply to images, video, voice, agent actions or unsupported modes. No statistical uncertainty interval is provided; display this fact rather than inventing one. Keep incomplete attempts unestimated under this profile.

For N eligible observed requests: energy Wh = N * 0.34; water mL = N * 0.000085 * 3785.411784. Preserve numeric precision internally; round for presentation. This baseline does not establish direct versus indirect water consumption, full lifecycle impact, or current model accuracy. Label clearly. Carbon is unavailable by default for this profile.

## Coverage reporting

Each estimate records an `exclusion` code alongside the existing reason text. The code is the first failed check, in this order:

| Code | Widget label | Condition |
| --- | --- | --- |
| `unsupported-provider` | Unsupported provider | Not a ChatGPT observation |
| `in-progress` | In progress | No end time yet |
| `interrupted` | Interrupted response | Ended `stopped` |
| `unconfirmed-completion` | Unconfirmed completion | Ended without confirmed completion, e.g. `unknown` or `submitted` |
| `insufficient-evidence` | Insufficient evidence | Completed without generation-control evidence |
| `unsupported-modality` | Unsupported modality (tools or media) | Tool or media activity detected |
| `unconfirmed-modality` | Text output unconfirmed | No visible text output confirmed |

Totals add `incompatible-method` for an attempt from another profile, version or metric scope. The codes describe existing rules and do not change eligibility. A stopped tool request therefore reports `interrupted`. No unestimated attempt receives a text-based or zero estimate.

Observation coverage is separate from estimation coverage. It counts requests tracked in the conversation in this browser profile since the last clear. It also counts recognized request actions that never correlated with a new request: per conversation, plus one count for pages without a conversation ID. These counts cover only send, edit and retry actions the adapter recognized. They are not an estimate of every missed interaction. Requests in other browsers or profiles, before installation or while paused remain unknown and are not shown as zero.

Stored records keep the estimate computed when they were saved, with its profile ID and version. A later profile never re-estimates them. An attempt left open when its page went away (reload, closed tab, crash) is closed as `unknown` after a short grace period and reported as `unconfirmed-completion`. It is never estimated.

## Future model-specific profile
Review on 2026-12-08: EcoLogits models GPU and server use, generation latency, facility overhead and electricity mix. It separates usage from embodied impacts and addresses on-site and electricity-related water. ChatGPT's visible DOM does not establish the backend model, hardware, facility or grid for an attempt. Phase 3 therefore uses none of those model-specific coefficients. Before adopting a model-specific profile, pin the method and data versions, verify deployment mapping and review the methodology’s CC BY-SA 4.0 attribution and sharing requirements. [EcoLogits LLM inference methodology](https://ecologits.ai/latest/methodology/llm_inference/) · [Rincé and Banse, JOSS (2025)](https://doi.org/10.21105/joss.07471) Respect its licence and attribution. Evaluate hardware/model mapping, input/output tokens, utilisation, PUE, on-site and off-site water, electricity carbon intensity and embodied impact. Never assume a closed model's parameter count or infrastructure without an appropriate documented source. Do not silently map a new model to an unrelated one.

When energy and a suitable emissions factor are documented with compatible boundaries, operational emissions in g CO2e = energy Wh / 1000 * intensity g CO2e/kWh. UK user location does not identify inference location. A selected illustrative grid scenario is not actual provider emissions. Do not add embodied emissions unless separately sourced and labelled. Water factors must distinguish consumption from withdrawal and direct cooling from indirect electricity water. Do not add indirect water to a reported figure of unknown scope.

## Source registry and transparency
Store profile ID/version, publication date, URL, access date, units, scope, applicability and known limitations. Preserve each record's method version. Use source-backed ranges or explicitly labelled scenarios only; never invent confidence intervals. Show tracked and unestimated request counts alongside totals, and explain that totals are partial. A missing metric is null with a reason, never zero. Export metadata and methodology version with estimates.

## Tests
- One eligible request: 0.34 Wh and about 0.32176 mL, carbon unavailable.
- Five: 1.70 Wh and about 1.609 mL.
- Zero eligible: the estimated request count is zero. Electricity, water and carbon totals are unavailable.
- Unsupported, stopped, ambiguous and duplicate records: no unsupported estimate/double count.
- Exclusion codes follow the check order above; coverage groups count each attempt once by its latest snapshot.
- Historical profile remains reproducible after coefficient updates; incompatible water/carbon scopes cannot silently aggregate.
