export interface QueryAverageProfile {
  readonly id: string;
  readonly version: string;
  readonly source: {
    readonly author: string;
    readonly title: string;
    readonly published: string;
    readonly accessed: string;
    readonly url: string;
  };
  readonly applicability: string;
  readonly electricityWhPerQuery: number;
  readonly waterUsGallonsPerQuery: number;
  readonly electricityScope: string;
  readonly waterScope: string;
  readonly uncertainty: string;
}

// Released profiles are immutable methodology snapshots. Add a new version for any change.
export const june2025Baseline = {
  id: "chatgpt-query-average-2025-06",
  version: "1.0.0",
  source: {
    author: "Sam Altman",
    title: "The Gentle Singularity",
    published: "2025-06-10",
    accessed: "2026-12-08",
    url: "https://blog.samaltman.com/the-gentle-singularity/",
  },
  applicability: "One observed, completed ChatGPT text request with generation-control evidence.",
  electricityWhPerQuery: 0.34,
  waterUsGallonsPerQuery: 0.000085,
  electricityScope:
    "Reported average electricity per ChatGPT query, infrastructure boundary undisclosed.",
  waterScope:
    "Reported average water use per ChatGPT query, consumption/withdrawal and direct/indirect boundaries undisclosed.",
  uncertainty: "The source provides no statistical uncertainty interval.",
} as const satisfies QueryAverageProfile;

// Exact US liquid volume conversion, NIST Handbook 44 (2024), Appendix C.
export const millilitresPerUsGallon = 3785.411784;
