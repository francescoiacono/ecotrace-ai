export const composerSelector = [
  "#prompt-textarea",
  'textarea[data-testid="prompt-textarea"]',
  'textarea#mobile-composer-prompt[name="prompt"]',
  'form div.ProseMirror[contenteditable="true"][role="textbox"][aria-label]:is(main *, [role="main"] *)',
].join(", ");
export const sendSelector = 'button[data-testid="send-button"], button[aria-label="Send prompt" i]';
export const formSendSelector = 'button[type="submit"][aria-label="Send message" i]';
export const textSelector = ".markdown, .whitespace-pre-wrap, [data-dil-response]";
// The late-2026 transcript has no author-role attributes: prompts and responses carry their own IDs.
export const userSelector =
  '[data-message-author-role="user"][data-message-id], [data-accepted-prompt-id]';
export const assistantSelector =
  '[data-message-author-role="assistant"][data-message-id], [data-chatgpt-assistant-response][data-chatgpt-search-message-ids]';
export const messageSelector = userSelector + ", " + assistantSelector;
export const turnSelector =
  '[data-testid^="conversation-turn-"], article[data-turn], [data-turn-key]';
export const stopSelector =
  'button[data-testid="stop-button"], button[aria-label="Stop generating" i], button[aria-label="Stop streaming" i], button[aria-label="Stop"]';

export function role(element: Element) {
  return element.matches(userSelector) ? "user" : "assistant";
}

export function messageId(element: HTMLElement) {
  const { messageId, acceptedPromptId, chatgptSearchMessageIds } = element.dataset;
  return messageId ?? acceptedPromptId ?? chatgptSearchMessageIds?.split(" ")[0] ?? "";
}

// A response placeholder seen live on 2026-12-08 carried a "fallback" ID before the real one.
export function stableMessageId(id: string) {
  return /^[\w-]{1,128}$/.test(id) && !/^fallback/i.test(id) ? id : null;
}

// A hidden composer elsewhere in the page can hold its own Stop button.
export function generating() {
  return [...document.querySelectorAll<HTMLElement>(stopSelector)].some(visible);
}

export function visible<T extends HTMLElement>(element: T | null): element is T {
  return !!element?.checkVisibility({ visibilityProperty: true, opacityProperty: true });
}

export function messages() {
  return [...document.querySelectorAll<HTMLElement>(messageSelector)].filter(visible);
}

export function conversationId(path: string) {
  return path.match(/^(?:\/g\/[\w-]+)?\/c\/([\w-]{1,128})\/?$/)?.[1] ?? null;
}

// A new chat passes through a client-side placeholder route before the server assigns its ID.
export function pendingConversation(path: string) {
  return /^(?:\/g\/[\w-]+)?\/c\/local-chatgpt(?::|%3A)[\w-]{1,128}\/?$/i.test(path);
}

export function messageText(element: HTMLElement) {
  const parts = [...element.querySelectorAll<HTMLElement>(textSelector)].filter(visible);
  // Some preformatted descendants are themselves inside the markdown wrapper.
  return parts
    .filter((part) => !parts.some((parent) => parent !== part && parent.contains(part)))
    .map((part) => part.innerText)
    .join("\n")
    .trim();
}

export function editorText(editor: HTMLElement) {
  return (editor instanceof HTMLTextAreaElement ? editor.value : editor.innerText).trim();
}

export function estimateVisibleTokens(text: string) {
  // Rough English-text heuristic. Decline empty and non-ASCII text.
  if (!text || /[^\x20-\x7E\r\n\t]/u.test(text)) return null;
  return Math.ceil(text.length / 4);
}

// Position relative to the activated control, not its turn: the late-2026 layout puts the prompt
// and its reply in one turn container, so a turn-level comparison skips the prompt being retried.
export function userBefore(control: Element) {
  return messages()
    .filter(
      (el) =>
        role(el) === "user" &&
        !el.contains(control) &&
        !!(el.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING),
    )
    .at(-1);
}

export function selectedModel() {
  const picker = document.querySelector<HTMLElement>(
    'button[data-testid="model-switcher-dropdown-button"]',
  );
  if (!visible(picker)) return null;
  const label = picker.innerText.trim();
  return /^(?:(?:ChatGPT|GPT)[ -]?(?:[0-9][\w.-]*|[Oo][0-9][\w.-]*)|o[0-9][\w.-]*)(?: (?:Thinking|Instant|Pro|mini))?$/i.test(
    label,
  )
    ? label
    : null;
}

// Inspect structural evidence only. Do not infer tools from words in the prompt or reply.
const toolTestIds = [
  "attachment",
  "tool-call",
  "web-search",
  "deep-research",
  "image-generation",
  "code-interpreter",
  "agent-mode",
];
const toolMarker = [
  '[data-message-author-role="tool"]',
  "[data-tool-name]",
  "[data-tool-call-id]",
  ...toolTestIds.map((id) => `[data-testid*="${id}" i]`),
].join(",");
const media = "img, picture, audio, video, canvas, iframe, object, embed";

const unsupported = toolMarker + ", " + media;

export function responseCompletionControl(reply: HTMLElement) {
  const turn = reply.closest(turnSelector);
  if (!turn || turn.querySelectorAll(assistantSelector).length !== 1) return undefined;
  const state = reply.closest("[data-talvt-turn-state]");
  const terminal =
    state &&
    turn.contains(state) &&
    ["complete", "completed"].includes(state.getAttribute("data-talvt-turn-state") ?? "");
  return [
    ...turn.querySelectorAll<HTMLElement>(
      'button[data-testid="copy-turn-action-button"], button[aria-label="Copy"]',
    ),
  ].find((button) => {
    if (
      button.closest(turnSelector) !== turn ||
      button.closest(
        messageSelector + ", " + textSelector + ', pre, code, [data-testid*="code-block" i]',
      ) ||
      !(reply.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING)
    )
      return false;
    if (button.dataset.testid === "copy-turn-action-button") return true;
    return terminal && state.contains(button) && visible(button);
  });
}

interface FormerMarker {
  parent: Element;
  position: Node;
  marker: Element;
}

export function removedMarkers(changes: readonly MutationRecord[]): FormerMarker[] {
  const result: FormerMarker[] = [];
  for (const change of changes) {
    const target = change.target;
    if (!(target instanceof Element)) continue;
    if (change.type === "attributes" && change.oldValue !== null) {
      const name = change.attributeName;
      if (
        name === "data-tool-name" ||
        name === "data-tool-call-id" ||
        (name === "data-message-author-role" && change.oldValue === "tool") ||
        (name === "data-testid" &&
          toolTestIds.some((id) => change.oldValue!.toLowerCase().includes(id)))
      ) {
        result.push({ parent: target, position: target, marker: target });
      }
    }
    for (const removed of change.removedNodes) {
      if (!(removed instanceof Element)) continue;
      const markers = removed.matches(unsupported)
        ? [removed]
        : removed.querySelectorAll(unsupported);
      for (const marker of markers) {
        // Never attribute a detached historical message or turn to its former parent.
        if (!marker.closest(messageSelector + ", " + turnSelector))
          result.push({ parent: target, position: change.previousSibling ?? target, marker });
      }
    }
  }
  return result;
}

// Partition sidecars by turn ownership, or by transcript position for unwrapped siblings.
export function hasUnsupportedAttemptContent(
  user: HTMLElement,
  reply: HTMLElement | undefined,
  after: HTMLElement | undefined,
  before: WeakSet<Element>,
  removed: readonly FormerMarker[],
) {
  const root = user.closest('main, [role="main"]') ?? document.body;
  const userTurn = user.closest(turnSelector);
  const replyTurn = reply?.closest(turnSelector);
  function belongs(parent: Element, position: Node, existing: boolean) {
    const owner = parent.closest(messageSelector);
    if (owner) return owner === user || owner === reply;
    if (existing) return false;
    const turn = parent.closest(turnSelector);
    if (turn) return turn === userTurn || turn === replyTurn;
    return (
      !parent.closest('form, nav, aside, header, footer, [role="navigation"]') &&
      root.contains(position) &&
      ((position !== root && position.contains(user)) ||
        !!(user.compareDocumentPosition(position) & Node.DOCUMENT_POSITION_FOLLOWING)) &&
      (!after || !!(after.compareDocumentPosition(position) & Node.DOCUMENT_POSITION_PRECEDING))
    );
  }

  for (const marker of root.querySelectorAll(unsupported)) {
    if (belongs(marker, marker, before.has(marker))) return true;
  }
  return removed.some(({ parent, position, marker }) =>
    belongs(parent, position, before.has(marker)),
  );
}

export function existingContentMarkers() {
  return new WeakSet(document.querySelectorAll(unsupported));
}

export function unsupportedAtSend(editor: HTMLElement) {
  const form = editor.closest("form");
  if (editor.querySelector(media)) return true;
  if (!form) return false;
  return (
    !!form.querySelector('[data-testid*="attachment" i], [data-testid*="file-preview" i]') ||
    [...form.querySelectorAll<HTMLInputElement>('input[type="file"]')].some(
      (input) => !!input.files?.length,
    ) ||
    [
      ...form.querySelectorAll(
        '[aria-pressed="true"],[aria-checked="true"],[data-state="on"],[aria-label$=", click to remove" i]',
      ),
    ].some(
      (el) =>
        el.matches(toolMarker) ||
        /^(web search|search the web|deep research|agent mode|create image|voice mode)(?:,|$)/i.test(
          el.getAttribute("aria-label") ?? "",
        ),
    )
  );
}
