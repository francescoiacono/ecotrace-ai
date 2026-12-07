# Estimation methodology — draft v0.1

## Scope and caveats
EcoTrace AI estimates, not measures, the environmental impact of remote AI inference. The browser does not expose actual GPU power, hidden reasoning tokens, cache hit rates, hardware, electricity mix or cooling system. Visible conversation text is not equivalent to actual processed tokens. The first version deliberately prioritises transparent coverage over apparent precision.

## Visible text heuristic (Phase 2)

`visible-chars-v1` rounds visible character count divided by four up to the next integer. This is a rough size estimate based on OpenAI’s English-text guidance, accessed 2026-12-07. The implementation limits the heuristic to nonempty ASCII text. ASCII does not establish the language, and estimates for code and non-English text can be particularly inaccurate. Empty, non-ASCII or unavailable text has a null estimate. Counts exclude conversation history, hidden reasoning, tools and billing overhead. They do not feed any environmental calculation. [OpenAI token guidance](https://help.openai.com/en/articles/4936856-understanding-and-counting-tokens)

## Baseline profile
A June 2025 statement by Sam Altman reports a ChatGPT average of 0.34 Wh and 0.000085 US gallons of water per query (~0.322 mL using 3,785.411784 mL/US gallon). Source: https://blog.samaltman.com/the-gentle-singularity/

This is a historical provider-reported average, not a per-model measurement. The underlying methodology and water boundary are not disclosed in that statement. Use only as a labelled illustrative baseline per observed completed supported text request. Do not adjust it for length, reasoning mode or token counts without validation. Do not apply to images, video, voice, agent actions or unsupported modes. No statistical uncertainty interval is provided; display this fact rather than inventing one. Keep incomplete attempts unestimated under this profile.

For N eligible observed requests: energy Wh = N * 0.34; water mL = N * 0.000085 * 3785.411784. Preserve numeric precision internally; round for presentation. This baseline does not establish direct versus indirect water consumption, full lifecycle impact, or current model accuracy. Label clearly. Carbon is unavailable by default for this profile.

## Future model-specific profile
Review EcoLogits (https://ecologits.ai/latest/methodology/llm_inference/) and pin a reviewed version before adapting any method or data. Respect its licence and attribution. Evaluate hardware/model mapping, input/output tokens, utilisation, PUE, on-site and off-site water, electricity carbon intensity and embodied impact. Never assume a closed model's parameter count or infrastructure without an appropriate documented source. Do not silently map a new model to an unrelated one.

When energy and a suitable emissions factor are documented with compatible boundaries, operational emissions in g CO2e = energy Wh / 1000 * intensity g CO2e/kWh. UK user location does not identify inference location. A selected illustrative grid scenario is not actual provider emissions. Do not add embodied emissions unless separately sourced and labelled. Water factors must distinguish consumption from withdrawal and direct cooling from indirect electricity water. Do not add indirect water to a reported figure of unknown scope.

## Source registry and transparency
Store profile ID/version, publication date, URL, access date, units, scope, applicability and known limitations. Preserve each record's method version. Use source-backed ranges or explicitly labelled scenarios only; never invent confidence intervals. Show tracked and unestimated request counts alongside totals, and explain that totals are partial. A missing metric is null with a reason, never zero. Export metadata and methodology version with estimates.

## Tests
- One eligible request: 0.34 Wh and about 0.32176 mL, carbon unavailable.
- Five: 1.70 Wh and about 1.609 mL.
- Zero eligible: zero aggregate for covered requests only; no implication that unestimated requests had no footprint.
- Unsupported, stopped, ambiguous and duplicate records: no unsupported estimate/double count.
- Historical profile remains reproducible after coefficient updates; incompatible water/carbon scopes cannot silently aggregate.
