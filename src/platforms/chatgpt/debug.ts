import {
  composerSelector,
  sendSelector,
  formSendSelector,
  stopSelector,
  textSelector,
  messageSelector,
  userSelector,
  assistantSelector,
  visible,
} from "./dom";

type Stage =
  | "Idle"
  | "Submission observed"
  | "Waiting for user"
  | "Waiting for generation"
  | "Waiting for assistant"
  | "Streaming"
  | "Complete"
  | "Stopped"
  | "Incomplete"
  | "Expired"
  | "Paused";
export type Reason =
  | "None"
  | "No visible supported composer"
  | "Multiple visible composers"
  | "Unrecognized send control"
  | "No matching user turn for retry"
  | "Empty draft"
  | "Unsupported route"
  | "Generation already active"
  | "Duplicate intent"
  | "Route changed"
  | "Multiple matching users"
  | "Correlated user disappeared"
  | "Assistant identity changed"
  | "Visible turn identity changed"
  | "Response error"
  | "Replaced by another intent"
  | "Observation paused"
  | "Page closed"
  | "Adapter disposed"
  | "Inactivity timeout";
export type SendEvent = "Enter" | "Click" | "Submit";
interface Trace {
  stage: Stage;
  user:
    | "Waiting for new visible text block"
    | "Waiting for unique visible composer"
    | "Waiting for composer to clear"
    | "New visible block differs from draft"
    | "Matched visible draft"
    | "Not checked"
    | "No new user with ID"
    | "Text wrapper missing or empty"
    | "Draft did not match"
    | "Matched"
    | "Ambiguous";
  following: boolean;
  assistant: boolean;
  stop: boolean;
  streamingMarker: boolean;
  copy: boolean;
}
const initial: Trace = {
  stage: "Idle",
  user: "Not checked",
  following: false,
  assistant: false,
  stop: false,
  streamingMarker: false,
  copy: false,
};

function counts(selector: string) {
  const nodes = [...document.querySelectorAll<HTMLElement>(selector)];
  return `${nodes.filter(visible).length} visible / ${nodes.length} matched`;
}

// Report structural landmarks around known text wrappers without copying page strings.
function wrapperPaths() {
  const paths = new Set<string>();
  for (const node of document.querySelectorAll<HTMLElement>(textSelector)) {
    if (!visible(node)) continue;
    const levels: string[] = [];
    for (let el: Element | null = node; el && levels.length < 12; el = el.parentElement) {
      const tag = el.localName;
      const parts = [
        /^(div|section|article|main|p|span|li|ol|ul|body)$/.test(tag) ? tag : "element",
      ];
      if (el.matches(".markdown")) parts.push(".markdown");
      if (el.matches(".whitespace-pre-wrap")) parts.push(".whitespace-pre-wrap");
      for (const attr of [
        "data-testid",
        "data-turn",
        "data-message-id",
        "data-message-author-role",
        "data-accepted-prompt-id",
        "data-chatgpt-assistant-response",
        "data-turn-key",
        "aria-label",
        "aria-labelledby",
      ]) {
        if (el.hasAttribute(attr)) parts.push("[" + attr + "]");
      }
      for (const role of ["user", "assistant"]) {
        if (el.getAttribute("data-turn") === role) parts.push("(" + role + ")");
      }
      levels.push(parts.join(""));
      if (el.matches('main, [role="main"], body')) break;
    }
    paths.add(levels.join(" ← "));
    if (paths.size === 4) break;
  }
  return [...paths].join("\n") || "No visible wrappers";
}

// Only fixed field names, counts and enumerated decisions cross into the debugging UI.
export function createDebug(onChange: () => void) {
  let trace = { ...initial };
  let rejection: Reason = "None";
  let lastEnd = "None";
  let lastEvent = "None";
  const sends = { Enter: 0, Click: 0, Submit: 0 };
  function inspect() {
    return {
      "Composer selector": counts(composerSelector),
      "Send button selectors": counts(sendSelector + ", " + formSendSelector),
      "Textarea / editable candidates": counts('textarea, [contenteditable="true"]'),
      "Stop button selector": counts(stopSelector),
      "User role nodes": counts(userSelector),
      "Assistant role nodes": counts(assistantSelector),
      "Message nodes with role and ID": counts(messageSelector),
      "Message text wrappers": counts(textSelector),
    };
  }
  let dom = inspect();
  let paths = "Select Inspect current DOM";
  return {
    refresh() {
      dom = inspect();
      paths = wrapperPaths();
      onChange();
    },
    begin() {
      trace = { ...initial, stage: "Waiting for user" };
      rejection = "None";
      onChange();
    },
    update(next: Partial<Trace>) {
      if (Object.entries(next).every(([k, v]) => trace[k as keyof Trace] === v)) return;
      Object.assign(trace, next);
      onChange();
    },
    event(kind: SendEvent, recognized: boolean) {
      lastEvent = kind + (recognized ? " (recognized)" : " (unmatched candidate)");
      if (recognized) sends[kind]++;
      dom = inspect();
      onChange();
    },
    reject(reason: Reason) {
      rejection = reason;
      onChange();
    },
    end(stage: Stage, reason: Reason) {
      lastEnd = reason === "None" ? stage : `${reason} · ${trace.stage}`;
      trace.stage = stage;
      onChange();
    },
    snapshot() {
      return {
        ...dom,
        "Text wrapper paths": paths,
        "Recognized trusted send events": `Enter ${sends.Enter}, click ${sends.Click}, submit ${sends.Submit}`,
        "Last trusted candidate": lastEvent,
        "Adapter state": trace.stage,
        "User correlation": trace.user,
        "Following unlabelled text block": trace.following,
        "New adjacent assistant": trace.assistant,
        "Stop control observed": trace.stop,
        "Streaming marker observed": trace.streamingMarker,
        "Completion control observed": trace.copy,
        "Last rejection": rejection,
        "Last termination": lastEnd,
      };
    },
  };
}
export type AdapterDebug = ReturnType<typeof createDebug>;
