export const composerSelector = [
  "#prompt-textarea",
  'textarea[data-testid="prompt-textarea"]',
  'textarea#mobile-composer-prompt[name="prompt"]',
  'form div.ProseMirror[contenteditable="true"][role="textbox"][aria-label]:is(main *, [role="main"] *)',
].join(", ");
export const sendSelector = 'button[data-testid="send-button"], button[aria-label="Send prompt" i]';
export const formSendSelector = 'button[type="submit"][aria-label="Send message" i]';
export const copySelector =
  'button[data-testid="copy-turn-action-button"], button[aria-label="Copy"]';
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

export function userBefore(turn: Element) {
  return messages()
    .filter(
      (el) =>
        role(el) === "user" &&
        !!(el.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING),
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
const toolMarker = [
  '[data-message-author-role="tool"]',
  "[data-tool-name]",
  "[data-tool-call-id]",
  '[data-testid*="attachment" i]',
  '[data-testid*="tool-call" i]',
  '[data-testid*="web-search" i]',
  '[data-testid*="deep-research" i]',
  '[data-testid*="image-generation" i]',
  '[data-testid*="code-interpreter" i]',
  '[data-testid*="agent-mode" i]',
].join(",");
const media = "img, picture, audio, video, canvas, iframe, object, embed";

export function unsupportedMessage(message: HTMLElement) {
  const turn = message.closest(turnSelector) ?? message;
  return (
    !!message.querySelector(media) || turn.matches(toolMarker) || !!turn.querySelector(toolMarker)
  );
}

// Some transcripts render tool results as separate nodes between the prompt and answer.
export function interveningTool(user: HTMLElement, next: HTMLElement | undefined) {
  const root = user.closest('main, [role="main"]') ?? document.body;
  return [...root.querySelectorAll(toolMarker)].some(
    (el) =>
      !!(user.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      !el.closest("form, nav, aside") &&
      (!next || !!(next.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)),
  );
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
