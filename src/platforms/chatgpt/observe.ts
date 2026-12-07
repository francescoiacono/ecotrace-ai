import type { Observation } from "../../domain/contracts";
import {
  composerSelector,
  conversationId,
  editorText,
  estimateVisibleTokens,
  messages,
  messageSelector,
  messageText,
  stopSelector,
  selectedModel,
  turnSelector,
  userBefore,
  visible,
} from "./dom";

interface Attempt {
  record: Observation;
  before: Set<string>;
  draft: string;
  userId?: string;
  responseId?: string;
  editId?: string;
  path: string;
  sawGeneration: boolean;
  published: boolean;
  outputLength: number;
}

// DOM signals vary by ChatGPT release. Missing evidence leaves the attempt incomplete.
export function observeChatGPT(onObservation: (record: Observation) => void) {
  const listeners = new AbortController();
  let active: Attempt | undefined;
  let paused = false;
  let timer: number | undefined;
  let frame: number | undefined;
  const observer = new MutationObserver(() => {
    if (frame === undefined)
      frame = requestAnimationFrame(() => {
        frame = undefined;
        scan();
      });
  });

  function publish(a: Attempt) {
    a.published = true;
    onObservation({ ...a.record });
  }

  function finish(status: Observation["status"]) {
    const a = active;
    active = undefined;
    observer.disconnect();
    clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (!a?.published) return;
    a.record.status = status;
    a.record.endedAtMs = Date.now();
    a.record.durationMs = Math.max(0, a.record.endedAtMs - a.record.startedAtMs);
    publish(a);
  }

  function deadline() {
    clearTimeout(timer);
    timer = window.setTimeout(() => finish("unknown"), 120_000);
  }

  function scan() {
    const a = active;
    if (!a) return;
    const list = messages();
    const id = conversationId(location.pathname);
    const promoting = a.path === "/" && id !== null;
    if (location.pathname !== a.path && !promoting) return finish("unknown");
    const candidates = list.filter((el) => {
      if (el.dataset.messageAuthorRole !== "user") return false;
      if (a.userId) return el.dataset.messageId === a.userId;
      return (
        (!a.before.has(el.dataset.messageId!) || el.dataset.messageId === a.editId) &&
        messageText(el) === a.draft
      );
    });
    if (candidates.length > 1) return finish("unknown");
    if (promoting) a.path = location.pathname;
    const user = candidates[0];
    if (!user) {
      if (a.userId && a.published) finish("unknown");
      return;
    }
    a.userId = user.dataset.messageId!;
    a.draft = "";
    a.path = location.pathname;
    a.record.conversationId = id;
    const next = list[list.indexOf(user) + 1];
    const reply =
      next?.dataset.messageAuthorRole === "assistant" && !a.before.has(next.dataset.messageId!)
        ? next
        : undefined;
    if (a.responseId && reply?.dataset.messageId !== a.responseId) return finish("unknown");
    const generating =
      visible(document.querySelector<HTMLElement>(stopSelector)) ||
      !!reply?.querySelector(".result-streaming") ||
      !!reply?.matches(".result-streaming");
    a.sawGeneration ||= generating;
    if (!a.sawGeneration) return;
    if (!a.published) publish(a);
    if (!reply) return;
    a.responseId = reply.dataset.messageId!;
    const turn = reply.closest(turnSelector);
    const unsupported = [user, reply].some((el) =>
      el.querySelector(
        'img, audio, video, canvas, [data-testid*="attachment"], [data-testid*="tool-call"]',
      ),
    );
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
      return finish("unknown");
    if (
      !generating &&
      output &&
      turn?.querySelector('button[data-testid="copy-turn-action-button"]')
    )
      finish("complete");
  }

  function start(action: Observation["action"], input: string, source?: HTMLElement) {
    if (paused || !input || (location.pathname !== "/" && !conversationId(location.pathname)))
      return;
    if (visible(document.querySelector<HTMLElement>(stopSelector))) return;
    if (active) {
      // A keyboard send may also dispatch a click and a submit before the DOM changes.
      if (active.record.action === action && active.draft === input && !active.published) return;
      finish("unknown");
    }
    const modelLabel = selectedModel();
    active = {
      path: location.pathname,
      draft: input,
      before: new Set(
        Array.from(
          document.querySelectorAll<HTMLElement>(messageSelector),
          (el) => el.dataset.messageId!,
        ),
      ),
      ...(source && action === "regenerate" ? { userId: source.dataset.messageId! } : {}),
      ...(source && action === "edit" ? { editId: source.dataset.messageId! } : {}),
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
        modelLabel,
        modelSource: modelLabel ? "selector" : null,
        modality: "unknown",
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
      attributeFilter: [
        "class",
        "data-message-id",
        "data-message-model-slug",
        "data-testid",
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
        const origin = turn || (trigger && trigger.closest(turnSelector));
        const previous = origin && userBefore(origin);
        if (previous) start("regenerate", messageText(previous), previous);
        return;
      }
    }
    if (event.type === "click" && button && button.closest(turnSelector)) {
      const turn = button.closest(turnSelector)!;
      const editor = turn.querySelector<HTMLElement>('textarea,[contenteditable="true"]');
      const user = turn.querySelector<HTMLElement>(
        '[data-message-author-role="user"][data-message-id]',
      );
      if (visible(editor) && /^(send|save(?: & submit)?)$/i.test(button.innerText.trim())) {
        start("edit", editorText(editor), user ?? undefined);
        return;
      }
    }
    const composer = document.querySelector<HTMLElement>(composerSelector);
    if (!visible(composer)) return;
    if (event instanceof KeyboardEvent) {
      if (
        !composer.contains(target) ||
        event.key !== "Enter" ||
        event.shiftKey ||
        event.altKey ||
        event.isComposing ||
        event.repeat
      )
        return;
    } else if (event.type === "submit") {
      if (!target.contains(composer)) return;
    } else if (
      !button?.matches('button[data-testid="send-button"], button[aria-label="Send prompt" i]') ||
      button.closest(messageSelector)
    )
      return;
    start("send", editorText(composer));
  }

  for (const type of ["click", "keydown", "submit"])
    document.addEventListener(type, action, { capture: true, signal: listeners.signal });
  window.addEventListener("pagehide", () => finish("unknown"), { signal: listeners.signal });
  return {
    navigate: scan,
    setPaused(value: boolean) {
      paused = value;
      if (value) finish("unknown");
    },
    dispose() {
      listeners.abort();
      finish("unknown");
    },
  };
}
