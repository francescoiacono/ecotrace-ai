export const composerSelector = [
  "#prompt-textarea",
  'textarea[data-testid="prompt-textarea"]',
  'textarea#mobile-composer-prompt[name="prompt"]',
  'form div.ProseMirror[contenteditable="true"][role="textbox"][aria-label]:is(main *, [role="main"] *)',
].join(", ");
export const sendSelector = 'button[data-testid="send-button"], button[aria-label="Send prompt" i]';
export const formSendSelector = 'button[type="submit"][aria-label="Send message" i]';
export const copySelector = 'button[data-testid="copy-turn-action-button"]';
export const textSelector = ".markdown, .whitespace-pre-wrap";
export const messageSelector = "[data-message-author-role][data-message-id]";
export const turnSelector = '[data-testid^="conversation-turn-"], article[data-turn]';
export const stopSelector =
  'button[data-testid="stop-button"], button[aria-label="Stop generating" i], button[aria-label="Stop streaming" i]';

export function visible<T extends HTMLElement>(element: T | null): element is T {
  return !!element?.checkVisibility({ visibilityProperty: true, opacityProperty: true });
}

export function messages() {
  return [...document.querySelectorAll<HTMLElement>(messageSelector)].filter(visible);
}

export function conversationId(path: string) {
  return path.match(/^(?:\/g\/[\w-]+)?\/c\/([\w-]{1,128})\/?$/)?.[1] ?? null;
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
        el.dataset.messageAuthorRole === "user" &&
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
