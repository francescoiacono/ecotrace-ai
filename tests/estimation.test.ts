import { describe, expect, it } from "vite-plus/test";
import type { Observation } from "../src/domain/contracts";
import { estimate, conversationTotals } from "../src/estimation/estimate";
import { june2025Baseline as baseline, millilitresPerUsGallon } from "../src/estimation/profile";

const observed: Observation = {
  provider: "chatgpt",
  status: "complete",
  evidence: "generation-control",
  modality: "text",
  action: "send",
  attemptId: "a",
  conversationId: "c",
  startedAtMs: 0,
  endedAtMs: 10,
  durationMs: 10,
  modelLabel: null,
  modelSource: null,
  responseId: null,
  tokenMethod: "visible-chars-v1",
  visibleInputTokensEstimate: null,
  visibleOutputTokensEstimate: null,
};
function entry(changes: Partial<Observation> = {}) {
  const record = { ...observed, ...changes };
  return { ...record, impact: estimate(record, baseline) };
}

describe("June 2025 historical ChatGPT baseline", () => {
  it("converts US liquid gallons at full precision and attributes estimates", () => {
    const result = estimate(Object.freeze({ ...observed }), baseline);
    expect(millilitresPerUsGallon).toBe(3785.411784);
    expect(result.electricity).toMatchObject({
      status: "estimated",
      value: 0.34,
      unit: "Wh",
      scope: baseline.electricityScope,
    });
    expect(result.water).toMatchObject({
      status: "estimated",
      unit: "mL",
      scope: baseline.waterScope,
    });
    expect(result.water.value).toBeCloseTo(0.32176000164, 11);
    expect(result.carbon).toMatchObject({ status: "unavailable", value: null, unit: "g CO2e" });
    expect(result).toMatchObject({
      sourceUrl: baseline.source.url,
      methodologyVersion: "1.0.0",
      profileId: baseline.id,
    });
  });
  it.each(["submitted", "pending", "streaming", "stopped", "unknown"] as const)(
    "excludes %s attempts",
    (status) => {
      const impact = entry({ status }).impact;
      for (const metric of [impact.electricity, impact.water, impact.carbon]) {
        expect(metric).toMatchObject({
          status: "unavailable",
          value: null,
          reason: expect.any(String),
        });
      }
    },
  );
  it.each([
    { modality: "unknown" },
    { modality: "unsupported" },
    { evidence: "visible-text-growth" },
    { evidence: "visible-submission" },
    { endedAtMs: null },
    { endedAtMs: -1 },
    { endedAtMs: Number.NaN },
  ] satisfies Partial<Observation>[])(
    "rejects insufficient evidence or applicability %j",
    (change) => {
      expect(entry(change).impact.water.value).toBeNull();
    },
  );
  it.each(["send", "edit", "regenerate"] as const)(
    "uses the same fixed average for a completed %s",
    (action) => {
      expect(
        entry({
          action,
          visibleInputTokensEstimate: 9000,
          visibleOutputTokensEstimate: 9000,
          modelLabel: "synthetic",
          durationMs: 9000,
        }).impact,
      ).toEqual(entry().impact);
    },
  );
  it("keeps a released version reproducible when a second profile is injected", () => {
    const first = entry().impact;
    const example = { ...baseline, version: "test-only", electricityWhPerQuery: 9 };
    expect(estimate(observed, example).electricity.value).toBe(9);
    expect(estimate(observed, baseline)).toEqual(first);
  });
});

describe("conversation coverage", () => {
  it("sums five distinct attempts and counts unestimated attempts separately", () => {
    const five = Array.from({ length: 5 }, (_, i) => entry({ attemptId: String(i) }));
    const total = conversationTotals([...five, entry({ modality: "unsupported" })], "c", baseline);
    expect(total).toMatchObject({ estimated: 5, unestimated: 1, carbonGCo2e: null });
    expect(total.electricityWh).toBeCloseTo(1.7, 12);
    expect(total.waterMl).toBeCloseTo(1.6088000082, 10);
  });
  it("leaves missing totals unavailable, and distinguishes an empty conversation from zero coverage", () => {
    expect(conversationTotals([], "c", baseline)).toEqual({
      estimated: 0,
      unestimated: 0,
      excluded: {},
      electricityWh: null,
      waterMl: null,
      carbonGCo2e: null,
    });
    expect(conversationTotals([entry({ status: "stopped" })], "c", baseline)).toMatchObject({
      estimated: 0,
      unestimated: 1,
      electricityWh: null,
      waterMl: null,
    });
    expect(conversationTotals([entry({ conversationId: null })], null, baseline).estimated).toBe(0);
  });
  it("upserts lifecycle snapshots before filtering by conversation and retains distinct retries", () => {
    const updates = [
      entry({ status: "pending", conversationId: null }),
      entry(),
      entry(),
      entry({ action: "regenerate", attemptId: "b" }),
      entry({ attemptId: "other", conversationId: "z" }),
    ];
    expect(
      conversationTotals(
        [...updates, entry({ status: "streaming", endedAtMs: null })],
        "c",
        baseline,
      ),
    ).toMatchObject({
      estimated: 2,
      unestimated: 0,
      electricityWh: 0.68,
    });
    expect(
      conversationTotals([...updates, entry({ status: "unknown" })], "c", baseline),
    ).toMatchObject({ estimated: 1, unestimated: 1 });
  });
  it("omits incompatible versions, profiles and metric boundaries from totals", () => {
    const record = entry();
    for (const impact of [
      { ...record.impact, methodologyVersion: "other" },
      { ...record.impact, profileId: "other" },
      { ...record.impact, water: { ...record.impact.water, scope: "withdrawal only" } },
      { ...record.impact, electricity: { ...record.impact.electricity, scope: "lifecycle" } },
    ]) {
      expect(conversationTotals([{ ...record, impact }], "c", baseline)).toMatchObject({
        estimated: 0,
        unestimated: 1,
        waterMl: null,
      });
    }
  });
  it("reports the first failed eligibility check without changing eligibility", () => {
    const cases: [Partial<Observation>, string | null][] = [
      [{}, null],
      [{ status: "streaming", endedAtMs: null }, "in-progress"],
      [{ status: "stopped" }, "interrupted"],
      [{ status: "stopped", modality: "unsupported" }, "interrupted"],
      [{ status: "unknown" }, "unconfirmed-completion"],
      [{ status: "submitted", evidence: "visible-submission" }, "unconfirmed-completion"],
      [{ evidence: "visible-text-growth" }, "insufficient-evidence"],
      [{ modality: "unsupported" }, "unsupported-modality"],
      [{ modality: "unknown" }, "unconfirmed-modality"],
    ];
    for (const [changes, exclusion] of cases) {
      const impact = estimate({ ...observed, ...changes }, baseline);
      expect(impact.exclusion).toBe(exclusion);
      expect(impact.electricity.status).toBe(exclusion ? "unavailable" : "estimated");
      expect(impact.water.value === null).toBe(!!exclusion);
    }
  });
  it("groups unestimated attempts by exclusion and flags incompatible methods", () => {
    const record = entry({ attemptId: "old" });
    const total = conversationTotals(
      [
        entry(),
        entry({ attemptId: "b", modality: "unsupported" }),
        entry({ attemptId: "c", modality: "unsupported" }),
        entry({ attemptId: "d", status: "stopped" }),
        entry({ attemptId: "e", status: "unknown" }),
        entry({ attemptId: "f", status: "streaming", endedAtMs: null }),
        { ...record, impact: { ...record.impact, methodologyVersion: "0.9.0" } },
        entry({ attemptId: "elsewhere", conversationId: "z", status: "stopped" }),
      ],
      "c",
      baseline,
    );
    expect(total).toMatchObject({ estimated: 1, unestimated: 6 });
    expect(total.excluded).toEqual({
      "unsupported-modality": 2,
      interrupted: 1,
      "unconfirmed-completion": 1,
      "in-progress": 1,
      "incompatible-method": 1,
    });
    // A lifecycle upsert moves the attempt between groups instead of counting it twice.
    const upserted = conversationTotals(
      [entry({ status: "streaming", endedAtMs: null }), entry({ status: "stopped" })],
      "c",
      baseline,
    );
    expect(upserted.excluded).toEqual({ interrupted: 1 });
  });
});
