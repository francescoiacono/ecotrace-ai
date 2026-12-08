import { composerSelector, editorText, messageSelector, textSelector, visible } from "./dom";

// A nested pre-wrap span is part of its outer block, not another turn.
function blocks(root: Element) {
  return Array.from(root.querySelectorAll<HTMLElement>(textSelector)).filter(
    (el) =>
      !el.parentElement?.closest(textSelector) &&
      !el.closest(
        'form, [contenteditable="true"], nav, aside, button, [data-message-author-role], ' +
          messageSelector,
      ),
  );
}

export function watchVisibleSend(editor: HTMLElement) {
  const root = editor.closest('main, [role="main"]');
  if (!root) return;
  const original = blocks(root);
  const existing = new WeakSet(root.querySelectorAll(textSelector));
  const prefix = original.filter(visible);
  let user: HTMLElement | undefined;
  let following: HTMLElement | undefined;
  let previousLength = 0;
  let growing = false;

  return {
    get editorConnected() {
      return root.contains(editor);
    },
    get user() {
      return user;
    },
    scan(draft: string) {
      if (!root.isConnected) return "lost";
      const current = blocks(root).filter(visible);
      if (!prefix.every((el, index) => current[index] === el)) return "lost";
      const [echo, next, extra] = current.slice(prefix.length);
      if (!echo) return user ? "lost" : "Waiting for new visible text block";
      if (existing.has(echo) || extra || (next && existing.has(next))) return "lost";
      if (!user) {
        const editors = [...root.querySelectorAll<HTMLElement>(composerSelector)].filter(visible);
        const [composer] = editors;
        if (editors.length !== 1 || !composer) return "Waiting for unique visible composer";
        if (editorText(composer)) return "Waiting for composer to clear";
        if (echo.innerText.trim() !== draft) return "New visible block differs from draft";
        if (next?.innerText.trim() === draft) return "lost";
        user = echo;
      }
      if (user !== echo || (following && following !== next)) return "lost";
      if (!next) return { following: false, growing: false, output: "" };
      const output = next.innerText.trim();
      if (following && previousLength > 0 && output.length > previousLength) growing = true;
      following = next;
      previousLength = output.length;
      return { following: true, growing, output };
    },
  };
}
