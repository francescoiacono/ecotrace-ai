import {
  composerSelector,
  sendSelector,
  formSendSelector,
  stopSelector,
  textSelector,
  messageSelector,
  visible,
} from "./dom";

type Stage =
  | "Idle"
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
    | "Not checked"
    | "No new user with ID"
    | "Text wrapper missing or empty"
    | "Draft did not match"
    | "Matched"
    | "Ambiguous";
  assistant: boolean;
  stop: boolean;
  streamingMarker: boolean;
  copy: boolean;
}
const initial: Trace = {
  stage: "Idle",
  user: "Not checked",
  assistant: false,
  stop: false,
  streamingMarker: false,
  copy: false,
};

function counts(selector: string) {
  const nodes = [...document.querySelectorAll<HTMLElement>(selector)];
  return `${nodes.filter(visible).length} visible / ${nodes.length} matched`;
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
      "User role nodes": counts('[data-message-author-role="user"]'),
      "Assistant role nodes": counts('[data-message-author-role="assistant"]'),
      "Message nodes with role and ID": counts(messageSelector),
      "Message text wrappers": counts(textSelector),
    };
  }
  let dom = inspect();
  return {
    refresh() {
      dom = inspect();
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
        "Recognized trusted send events": `Enter ${sends.Enter}, click ${sends.Click}, submit ${sends.Submit}`,
        "Last trusted candidate": lastEvent,
        "Adapter state": trace.stage,
        "User correlation": trace.user,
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
