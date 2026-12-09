import {
  assistantSelector,
  composerSelector,
  conversationId,
  messageId,
  responseCompletionControl,
  turnSelector,
  visible,
} from "./dom";

function composerForm() {
  const editors = [...document.querySelectorAll<HTMLElement>(composerSelector)].filter(visible);
  if (editors.length !== 1) return null;
  const form = editors[0]!.closest("form");
  if (!form?.parentElement || form.closest(turnSelector + ', dialog, [role="dialog"], aside, nav'))
    return null;
  const layout = getComputedStyle(form.parentElement);
  if (
    ["absolute", "fixed"].includes(getComputedStyle(form).position) ||
    layout.display.includes("grid") ||
    (layout.display.includes("flex") && layout.flexDirection !== "column")
  )
    return null;
  return form;
}

function theme(form: HTMLElement | null) {
  for (let node: HTMLElement | null = form ?? document.body; node; node = node.parentElement) {
    const explicit = node.dataset.theme;
    if (explicit === "dark" || explicit === "light") return explicit;
    if (node.classList.contains("dark")) return "dark";
    if (node.classList.contains("light")) return "light";
    if (node.style.colorScheme === "dark" || node.style.colorScheme === "light")
      return node.style.colorScheme;
  }
  return getComputedStyle(form ?? document.documentElement).colorScheme;
}

interface Restorable {
  key: string;
  responseId: string;
  conversation: string;
  label: string;
}

// Badges bind to a DOM instance. A live completion binds the element it was observed on. A saved
// estimate binds after reload only to the one rendered response carrying its exact host ID in the
// same conversation; an absent or repeated ID leaves it unlabelled.
export function mountChatGPTWidget(host: HTMLElement, onRelocated: () => void) {
  const responses = new Map<
    string,
    { reply: WeakRef<HTMLElement>; id: string; conversation: string; badge: HTMLElement }
  >();
  const restorable = new Map<string, Restorable>();
  // Keys whose badge came from a saved estimate. A live binding follows DOM identity instead.
  const restored = new Set<string>();
  const systemTheme = matchMedia("(prefers-color-scheme: dark)");
  let enabled = false;
  let frame = 0;
  let form: HTMLFormElement | null = null;
  function position() {
    const indicator = host.getBoundingClientRect();
    const top = Math.min(indicator.top, form?.getBoundingClientRect().top ?? indicator.top);
    const below = innerHeight - indicator.bottom;
    const above = top >= 240 || top >= below;
    const width = Math.min(408, innerWidth - 24);
    const gap = form ? 12 : 6;
    host.style.setProperty(
      "--panel-left",
      Math.max(
        12,
        Math.min(innerWidth - width - 12, indicator.left + indicator.width / 2 - width / 2),
      ) + "px",
    );
    host.style.setProperty("--panel-top", above ? "auto" : indicator.bottom + gap + "px");
    host.style.setProperty("--panel-bottom", above ? innerHeight - top + gap + "px" : "auto");
    host.style.setProperty("--panel-height", Math.max(0, (above ? top : below) - gap - 12) + "px");
  }
  function sync() {
    frame = 0;
    const nextForm = composerForm();
    if (form !== nextForm) {
      if (form) resize.unobserve(form);
      form = nextForm;
      if (form) resize.observe(form);
    }
    host.dataset.placement = form ? "inline" : "floating";
    if (form ? form.nextElementSibling !== host : host.parentNode !== document.body) {
      const parent = form?.parentElement ?? document.body;
      const next = form?.nextSibling ?? null;
      if (host.isConnected && typeof parent.moveBefore === "function")
        parent.moveBefore(host, next);
      else parent.insertBefore(host, next);
      onRelocated();
    }
    const scheme = theme(form);
    host.dataset.theme =
      scheme === "dark" || scheme === "light" ? scheme : systemTheme.matches ? "dark" : "light";
    host.style.colorScheme = host.dataset.theme;
    position();
    if (enabled) restore();
    for (const { reply, id, conversation, badge } of responses.values()) {
      const element = reply.deref();
      const control =
        enabled &&
        element?.isConnected &&
        messageId(element) === id &&
        conversation === conversationId(location.pathname) &&
        responseCompletionControl(element);
      if (!control) badge.remove();
      else if (control.nextElementSibling !== badge) control.after(badge);
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(sync);
  }
  // Rechecked on every sync: a restored label stays only while its ID matches exactly one
  // rendered response, and returns if a duplicate later goes away.
  function restore() {
    if (!restorable.size) return;
    const rendered = new Map<string, HTMLElement[]>();
    for (const element of document.querySelectorAll<HTMLElement>(assistantSelector)) {
      const id = messageId(element);
      rendered.set(id, [...(rendered.get(id) ?? []), element]);
    }
    for (const entry of restorable.values()) {
      if (responses.has(entry.key) && !restored.has(entry.key)) continue;
      const [element, ...others] = rendered.get(entry.responseId) ?? [];
      const unique = element && !others.length ? element : null;
      const bound = responses.get(entry.key);
      if (bound && bound.reply.deref() !== unique) {
        bound.badge.remove();
        responses.delete(entry.key);
        restored.delete(entry.key);
      }
      if (
        unique &&
        !responses.has(entry.key) &&
        entry.conversation === conversationId(location.pathname) &&
        visible(unique)
      ) {
        attach(entry.key, unique, entry.conversation, entry.label);
        restored.add(entry.key);
      }
    }
  }
  function attach(key: string, reply: HTMLElement, conversation: string, label: string) {
    const badge = document.createElement("ecotrace-response");
    const shadow = badge.attachShadow({ mode: "open" });
    const text = document.createElement("small");
    text.textContent = label;
    text.style.cssText = "font:500 11px/1.5 system-ui;color:inherit;padding-inline:6px";
    shadow.append(text);
    responses.set(key, { reply: new WeakRef(reply), id: messageId(reply), conversation, badge });
  }
  const observer = new MutationObserver((changes) => {
    if (changes.some((change) => change.target !== host)) schedule();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "class",
      "hidden",
      "style",
      "data-theme",
      "id",
      "role",
      "contenteditable",
      "data-testid",
      "aria-label",
      "data-message-id",
      "data-chatgpt-search-message-ids",
      "data-talvt-turn-state",
    ],
  });
  const resize = new ResizeObserver(schedule);
  resize.observe(host);
  const events = new AbortController();
  systemTheme.addEventListener("change", schedule, { signal: events.signal });
  window.addEventListener("resize", schedule, { signal: events.signal });
  window.addEventListener("scroll", schedule, {
    capture: true,
    passive: true,
    signal: events.signal,
  });
  sync();
  function forget(key: string) {
    responses.get(key)?.badge.remove();
    responses.delete(key);
    restorable.delete(key);
    restored.delete(key);
  }
  return {
    schedule,
    forget,
    bind(key: string, reply: HTMLElement, conversation: string, label: string) {
      forget(key);
      attach(key, reply, conversation, label);
      schedule();
    },
    // Saved estimates that may be labelled once their response renders.
    restore(entries: Restorable[]) {
      let added = false;
      for (const entry of entries)
        if (!restorable.has(entry.key)) {
          restorable.set(entry.key, entry);
          added = true;
        }
      if (added) schedule();
    },
    enable(value: boolean) {
      enabled = value;
      schedule();
    },
    reset() {
      for (const key of responses.keys()) forget(key);
      restorable.clear();
    },
    dispose() {
      observer.disconnect();
      resize.disconnect();
      events.abort();
      cancelAnimationFrame(frame);
      this.reset();
      host.remove();
    },
  };
}
