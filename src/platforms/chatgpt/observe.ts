import { watchVisibleSend } from "./visible-turns";
import type { AdapterDebug, Reason } from "./debug";
import type { Observation } from "../../domain/contracts";
import {
  composerSelector,
  sendSelector,
  formSendSelector,
  responseCompletionControl,
  conversationId,
  editorText,
  estimateVisibleTokens,
  generating,
  hasUnsupportedAttemptContent,
  existingContentMarkers,
  removedMarkers,
  unsupportedAtSend,
  messageId,
  messages,
  messageSelector,
  messageText,
  pendingConversation,
  role,
  stopSelector,
  selectedModel,
  stableMessageId,
  turnSelector,
  userBefore,
  userSelector,
  visible,
} from "./dom";

interface Attempt {
  record: Observation;
  before: Set<string>;
  existingMarkers: WeakSet<Element>;
  draft: string;
  userId?: string;
  responseId?: string;
  editId?: string;
  path: string;
  sawGeneration: boolean;
  published: boolean;
  outputLength: number;
  visibleSend?: ReturnType<typeof watchVisibleSend>;
}

// Ends that say nothing about whether the host accepted the request.
const quietEnds = new Set<Reason>(["Observation paused", "Adapter disposed", "Page closed"]);

// DOM signals vary by ChatGPT release. Missing evidence leaves the attempt incomplete.
export function observeChatGPT(
  onObservation: (record: Observation, completedReply?: HTMLElement) => void,
  instrumentation?: AdapterDebug,
  // A recognized request action that never correlated with a new request. No content is passed.
  onUntracked?: (conversationId: string | null) => void,
) {
  const debug = import.meta.env.MODE === "development" ? instrumentation : undefined;
  const listeners = new AbortController();
  let active: Attempt | undefined;
  let paused = false;
  let timer: number | undefined;
  let frame: number | undefined;
  const observer = new MutationObserver((changes) => {
    if (active && active.record.modality !== "unsupported") {
      const removed = removedMarkers(changes);
      if (removed.length) scan(removed);
      if (!active) return;
    }
    if (frame === undefined)
      frame = requestAnimationFrame(() => {
        frame = undefined;
        scan();
      });
  });

  function publish(a: Attempt, completedReply?: HTMLElement) {
    a.published = true;
    a.record.responseId = a.responseId ? stableMessageId(a.responseId) : null;
    onObservation({ ...a.record }, completedReply);
  }

  function finish(
    status: "complete" | "unknown" | "stopped",
    reason: Reason = "None",
    completedReply?: HTMLElement,
  ) {
    const a = active;
    active = undefined;
    observer.disconnect();
    clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (!a) return;
    debug?.end(
      reason === "Inactivity timeout"
        ? "Expired"
        : status === "complete"
          ? "Complete"
          : status === "stopped"
            ? "Stopped"
            : "Incomplete",
      reason,
    );
    if (!a.published) {
      if (!quietEnds.has(reason)) onUntracked?.(conversationId(a.path));
      return;
    }
    a.record.status = status;
    a.record.endedAtMs = Date.now();
    a.record.durationMs =
      a.record.evidence === "visible-submission" ||
      (a.record.evidence === "visible-text-growth" && status === "unknown")
        ? null
        : Math.max(0, a.record.endedAtMs - a.record.startedAtMs);
    publish(a, completedReply);
  }

  function deadline() {
    clearTimeout(timer);
    timer = window.setTimeout(() => finish("unknown", "Inactivity timeout"), 120_000);
  }

  function scan(removed: ReturnType<typeof removedMarkers> = []) {
    const a = active;
    if (!a) return;
    const list = messages();
    const id = conversationId(location.pathname);
    const provisional = a.path === "/" || pendingConversation(a.path);
    const promoting = provisional && (id !== null || pendingConversation(location.pathname));
    if (location.pathname !== a.path && !promoting) return finish("unknown", "Route changed");
    const users = list.filter(
      (el) =>
        role(el) === "user" &&
        !!messageId(el) &&
        (a.userId
          ? messageId(el) === a.userId
          : !a.before.has(messageId(el)) || messageId(el) === a.editId),
    );
    let hasText = false;
    const candidates = a.userId
      ? users
      : users.filter((el) => {
          const text = messageText(el);
          hasText ||= !!text;
          return text === a.draft;
        });
    const stopVisible = generating();
    if (stopVisible) debug?.update({ stop: true });
    if (candidates.length > 1) {
      debug?.update({ user: "Ambiguous" });
      return finish("unknown", "Multiple matching users");
    }
    if (promoting) a.path = location.pathname;
    const user = candidates[0];
    if (!user) {
      // Stable role/ID turns take priority. Restrict the fallback to an ID-less transcript.
      if (a.visibleSend && !list.length && !a.before.size && !a.userId) {
        if (promoting && !a.visibleSend.user && !a.visibleSend.editorConnected)
          a.visibleSend = undefined;
        const match = a.visibleSend?.scan(a.draft);
        if (match === "lost") {
          a.visibleSend = undefined;
          debug?.reject("Visible turn identity changed");
          if (a.published) return finish("unknown", "Visible turn identity changed");
        } else if (typeof match === "string") {
          debug?.update({ user: match });
          return;
        } else if (match) {
          a.draft = "";
          const evidence = match.growing ? "visible-text-growth" : "visible-submission";
          const tokens = match.growing ? estimateVisibleTokens(match.output) : null;
          if (
            !a.published ||
            a.record.conversationId !== id ||
            a.record.evidence !== evidence ||
            a.outputLength !== match.output.length ||
            a.record.visibleOutputTokensEstimate !== tokens
          ) {
            a.record.conversationId = id;
            a.record.evidence = evidence;
            a.record.status = match.growing ? "streaming" : "submitted";
            a.record.visibleOutputTokensEstimate = tokens;
            a.outputLength = match.output.length;
            publish(a);
            deadline();
          }
          debug?.update({
            user: "Matched visible draft",
            stage: match.growing ? "Streaming" : "Submission observed",
            following: match.following,
          });
          return;
        }
      }
      if (a.visibleSend?.user && a.published)
        return finish("unknown", "Visible turn identity changed");
      debug?.update({
        user: !users.length
          ? "No new user with ID"
          : hasText
            ? "Draft did not match"
            : "Text wrapper missing or empty",
      });
      if (a.userId && a.published) finish("unknown", "Correlated user disappeared");
      return;
    }
    a.userId = messageId(user);
    a.draft = "";
    a.path = location.pathname;
    a.record.conversationId = id;
    const index = list.indexOf(user);
    const next = list[index + 1];
    const reply =
      next && role(next) === "assistant" && !!messageId(next) && !a.before.has(messageId(next))
        ? next
        : undefined;
    const after = reply ? list[index + 2] : next;
    if (
      a.record.modality !== "unsupported" &&
      hasUnsupportedAttemptContent(user, reply, after, a.existingMarkers, removed)
    ) {
      a.record.modality = "unsupported";
      if (a.published) publish(a);
    }
    if (a.responseId && reply && messageId(reply) !== a.responseId)
      return finish("unknown", "Assistant identity changed");
    const marker =
      !!reply?.querySelector(".result-streaming") || !!reply?.matches(".result-streaming");
    const busy = stopVisible || marker;
    const turn = reply?.closest(turnSelector);
    const copy = reply && responseCompletionControl(reply);
    debug?.update({
      user: "Matched",
      assistant: !!reply,
      ...(marker && { streamingMarker: true }),
      ...(copy && { copy: true }),
      stage:
        !a.sawGeneration && !busy
          ? "Waiting for generation"
          : reply
            ? "Streaming"
            : "Waiting for assistant",
    });
    a.sawGeneration ||= busy;
    if (!a.sawGeneration) return;
    if (!a.published) publish(a);
    if (!reply) return;
    a.responseId = messageId(reply);
    const unsupported = a.record.modality === "unsupported";
    const output = messageText(reply);
    const tokens = estimateVisibleTokens(output);
    const model = reply.dataset.messageModelSlug;
    const responseLabel = model && /^[\w.-]{1,64}$/.test(model) ? model : null;
    const label = responseLabel ?? a.record.modelLabel;
    const modelSource = responseLabel ? "response" : a.record.modelSource;
    const modality = unsupported ? "unsupported" : output ? "text" : "unknown";
    if (output.length !== a.outputLength) {
      a.outputLength = output.length;
      deadline();
    }
    if (
      a.record.status !== "streaming" ||
      tokens !== a.record.visibleOutputTokensEstimate ||
      a.record.modelLabel !== label ||
      a.record.modelSource !== modelSource ||
      a.record.modality !== modality
    ) {
      a.record.status = "streaming";
      a.record.modality = modality;
      a.record.visibleOutputTokensEstimate = tokens;
      a.record.modelLabel = label;
      a.record.modelSource = modelSource;
      publish(a);
      deadline();
    }
    if (turn?.querySelector('[role="alert"], [data-testid="conversation-turn-error"]'))
      return finish("unknown", "Response error");
    if (!busy && output && copy) finish("complete", "None", reply);
  }

  function supportedRoute() {
    const path = location.pathname;
    return path === "/" || !!conversationId(path) || pendingConversation(path);
  }

  function start(action: Observation["action"], input: string, source?: HTMLElement) {
    if (paused) return;
    if (!input) return debug?.reject("Empty draft");
    if (!supportedRoute()) return debug?.reject("Unsupported route");
    if (generating()) return debug?.reject("Generation already active");
    if (active) {
      if (active.record.action === action && active.draft === input && !active.published)
        return debug?.reject("Duplicate intent");
      finish("unknown", "Replaced by another intent");
    }
    debug?.begin();
    const modelLabel = selectedModel();
    active = {
      visibleSend: source && action === "send" ? watchVisibleSend(source) : undefined,
      path: location.pathname,
      draft: input,
      existingMarkers: existingContentMarkers(),
      before: new Set(
        Array.from(document.querySelectorAll<HTMLElement>(messageSelector), (el) => messageId(el)),
      ),
      ...(source && action === "regenerate" ? { userId: messageId(source) } : {}),
      ...(source && action === "edit" ? { editId: messageId(source) } : {}),
      sawGeneration: false,
      published: false,
      outputLength: 0,
      record: {
        attemptId: crypto.randomUUID(),
        provider: "chatgpt",
        action,
        conversationId: conversationId(location.pathname),
        startedAtMs: Date.now(),
        endedAtMs: null,
        durationMs: null,
        status: "pending",
        evidence: "generation-control",
        modelLabel,
        modelSource: modelLabel ? "selector" : null,
        responseId: null,
        modality:
          source && action === "send" && unsupportedAtSend(source) ? "unsupported" : "unknown",
        visibleInputTokensEstimate: estimateVisibleTokens(input),
        visibleOutputTokensEstimate: null,
        tokenMethod: "visible-chars-v1",
      },
    };
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: [
        "class",
        "data-message-id",
        "data-accepted-prompt-id",
        "data-chatgpt-search-message-ids",
        "data-message-model-slug",
        "data-testid",
        "data-talvt-turn-state",
        "data-tool-name",
        "data-tool-call-id",
        "data-message-author-role",
        "aria-label",
        "hidden",
        "style",
      ],
    });
    deadline();
  }

  function action(event: Event) {
    if (paused || !event.isTrusted || !(event.target instanceof Element)) return;
    const target = event.target;
    if (target.closest("ecotrace-widget")) return;
    if (
      event instanceof KeyboardEvent &&
      (event.key !== "Enter" || event.shiftKey || event.altKey || event.isComposing || event.repeat)
    )
      return;
    const button = target.closest<HTMLElement>('button,[role="menuitem"]');
    if (event.type === "click" && button && !button.closest(messageSelector)) {
      if (button.matches(stopSelector)) {
        scan();
        finish("stopped");
        return;
      }
      const turn = button.closest(turnSelector);
      const name = (button.getAttribute("aria-label") ?? button.innerText).trim();
      if (
        button.matches('[data-testid="regenerate-response-button"]') ||
        /^(try again|retry|regenerate( response)?)$/i.test(name)
      ) {
        const menu = button.closest('[role="menu"]');
        const trigger =
          menu?.id &&
          [...document.querySelectorAll("[aria-controls]")].find(
            (el) => el.getAttribute("aria-controls") === menu.id,
          );
        const control = turn ? button : trigger && trigger.closest(turnSelector) ? trigger : null;
        const previous = control && userBefore(control);
        if (previous) start("regenerate", messageText(previous), previous);
        else if (generating()) debug?.reject("Generation already active");
        else {
          // A recognized retry that cannot be tied to a prompt: count it, never record it.
          debug?.reject("No matching user turn for retry");
          if (supportedRoute()) onUntracked?.(conversationId(location.pathname));
        }
        return;
      }
    }
    // An inline edit box can match the composer selector. Never read transcript input as a send.
    // Enter in the live edit box (inspected 2026-12-08) inserts a line break, so only a click submits.
    const turn = target.closest(turnSelector);
    if (turn) {
      const editor = [
        ...turn.querySelectorAll<HTMLElement>('textarea,[contenteditable="true"]'),
      ].find(visible);
      if (
        editor &&
        event.type === "click" &&
        button &&
        /^(send|save(?: & submit)?)$/i.test(button.innerText.trim())
      )
        start(
          "edit",
          editorText(editor),
          editor.closest<HTMLElement>(userSelector) ??
            turn.querySelector<HTMLElement>(userSelector) ??
            undefined,
        );
      return;
    }
    const kind = event.type === "keydown" ? "Enter" : event.type === "submit" ? "Submit" : "Click";
    // Observe only Enter in editors and button activations. Never collect typed keys.
    if (
      kind === "Enter" &&
      !target.closest('textarea,[contenteditable="true"],' + composerSelector)
    )
      return;
    if (kind === "Click" && (!button || button.closest(messageSelector))) return;
    if (
      kind === "Click" &&
      !button?.matches(sendSelector + "," + formSendSelector) &&
      !button?.closest("form")
    ) {
      debug?.event(kind, false);
      return;
    }
    const form = target.closest("form");
    const editors = [...(form ?? document).querySelectorAll<HTMLElement>(composerSelector)].filter(
      visible,
    );
    const composer =
      kind === "Enter"
        ? editors.find((el) => el.contains(target))
        : editors.length === 1
          ? editors[0]
          : undefined;
    if (!composer) {
      debug?.event(kind, false);
      return debug?.reject(
        editors.length > 1 ? "Multiple visible composers" : "No visible supported composer",
      );
    }
    if (
      kind === "Click" &&
      !button?.matches(sendSelector) &&
      !(form && button?.matches(formSendSelector))
    ) {
      debug?.event(kind, false);
      return debug?.reject("Unrecognized send control");
    }
    debug?.event(kind, true);
    start("send", editorText(composer), composer);
  }

  for (const type of ["click", "keydown", "submit"])
    document.addEventListener(type, action, { capture: true, signal: listeners.signal });
  window.addEventListener("pagehide", () => finish("unknown", "Page closed"), {
    signal: listeners.signal,
  });
  return {
    navigate: scan,
    setPaused(value: boolean) {
      paused = value;
      if (value) finish("unknown", "Observation paused");
      debug?.update({ stage: value ? "Paused" : "Idle" });
    },
    dispose() {
      listeners.abort();
      finish("unknown", "Adapter disposed");
    },
  };
}
