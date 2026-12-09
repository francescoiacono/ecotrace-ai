import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Page, type BrowserContext } from "playwright";
import { beforeAll, afterAll, beforeEach, afterEach, expect, it } from "vite-plus/test";
import {
  estimateVisibleTokens,
  conversationId,
  pendingConversation,
} from "../src/platforms/chatgpt/dom";

let context: BrowserContext;
let page: Page;
const fixture =
  '<main></main><form onsubmit="return false"><textarea id="prompt-textarea"></textarea><button data-testid="send-button">Send</button></form>';
beforeAll(async () => {
  const path = resolve(".output/chrome-mv3-dev");
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--load-extension=${path}`, `--disable-extensions-except=${path}`],
  });
  await context.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: fixture }),
  );
});
afterAll(async () => {
  await context?.close();
});
beforeEach(async () => {
  page = await context.newPage();
  await page.goto("https://chatgpt.com/");
  await openSettings();
});
afterEach(async () => {
  await resetStore();
  await page.close();
});

async function worker() {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
}
// Empties the extension's database between tests without any test-only extension code.
async function resetStore() {
  await (
    await worker()
  ).evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("ecotrace");
        // Never create the database here: the extension owns its schema.
        open.onupgradeneeded = () => open.transaction!.abort();
        open.onerror = () => resolve();
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction([...db.objectStoreNames], "readwrite");
          for (const name of db.objectStoreNames) tx.objectStore(name).clear();
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}

function turn(role: string, id: string, text: string, controls = "") {
  return `<article data-turn="${role}"><div data-message-id="${id}" data-message-author-role="${role}"><div class="markdown">${text}</div></div>${controls}</article>`;
}
const stop = '<button data-testid="stop-button">Stop</button>';
const copy = '<button data-testid="copy-turn-action-button">Copy</button>';
const regen = '<button data-testid="regenerate-response-button">Try again</button>';
async function append(html: string) {
  await page
    .locator("main")
    .evaluate((main, html) => main.insertAdjacentHTML("beforeend", html), html);
}
async function send(text: string) {
  await page.locator("textarea").first().fill(text);
  await page.locator('[data-testid="send-button"]').click();
}
async function openSettings() {
  await page.locator("ecotrace-widget .indicator").click();
  // Observation starts once the saved pause state has loaded.
  await expect
    .poll(() => page.locator("ecotrace-widget output").innerText())
    .not.toBe("Loading saved data");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
}
async function backToOverview() {
  await page.getByRole("button", { name: "Back to overview" }).click();
}
function status(label: string) {
  return page.getByText(label, { exact: true });
}
async function records() {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export metadata" }).click();
  const path = await (await download).path();
  return JSON.parse(readFileSync(path!, "utf8"));
}

it("ignores hydration and unrelated turns; upserts streamed text, model and timings across first-chat promotion", async () => {
  await append(
    turn("user", "history", "Earlier question") + turn("assistant", "old", "Earlier reply", copy),
  );
  await send("Synthetic question");
  await append(
    turn("user", "unrelated", "Different question") +
      turn("assistant", "other", "Different reply", copy),
  );
  await append(turn("user", "new-user", "Synthetic question") + stop);
  await status("send · pending").waitFor();
  await page.evaluate(() => history.replaceState(null, "", "/c/synthetic-chat?private=discard"));
  await openSettings();
  await append(turn("assistant", "new-answer", "Half"));
  await status("send · streaming").waitFor({ state: "attached" });
  await page.locator('[data-message-id="new-answer"]').evaluate((el) => {
    el.setAttribute("data-message-model-slug", "synthetic-model");
    el.querySelector(".markdown")!.textContent = "Whole answer";
  });
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await page
    .locator("article")
    .last()
    .evaluate((el, html) => el.insertAdjacentHTML("beforeend", html), copy);
  await status("send · complete").waitFor({ state: "attached" });
  const data = await records();
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({
    action: "send",
    status: "complete",
    conversationId: "synthetic-chat",
    modality: "text",
    modelLabel: "synthetic-model",
    visibleInputTokensEstimate: 5,
    visibleOutputTokensEstimate: 3,
  });
  expect(data[0].durationMs).toBe(data[0].endedAtMs - data[0].startedAtMs);
  expect(JSON.stringify(data)).not.toMatch(/Whole answer|Synthetic question|private=|Earlier/);
});

it("tracks the attribute-less transcript through the placeholder new-chat route", async () => {
  // Synthetic copy of the late-2026 layout: no author-role attributes, a hidden duplicate Stop.
  const reply = (text: string) =>
    `<div data-chatgpt-assistant-response data-chatgpt-search-message-ids="new-answer new-answer"><div data-dil-response><p>${text}</p></div></div>`;
  await append('<button aria-label="Stop" hidden>Stop</button>');
  await send("Fresh question");
  await page.evaluate(() => history.replaceState(null, "", "/c/local-chatgpt%3Atemp-1"));
  await openSettings();
  await append(
    `<div data-turn-key="t"><div data-talvt-turn-state="in_progress"><div data-accepted-prompt-id="new-user"><div class="whitespace-pre-wrap">Fresh question</div></div><span id="slot"></span></div></div><button aria-label="Stop">Stop</button>`,
  );
  await status("send · pending").waitFor({ state: "attached" });
  await page.evaluate(() => history.replaceState(null, "", "/c/real-chat"));
  await openSettings();
  await page.locator("#slot").evaluate((el, html) => (el.outerHTML = html), reply("One"));
  await status("send · streaming").waitFor({ state: "attached" });
  await page.locator("[data-dil-response] p").evaluate((el) => (el.textContent = "One two"));
  await page
    .locator('main > button[aria-label="Stop"]:not([hidden])')
    .evaluate((el) => el.remove());
  await page.locator("[data-talvt-turn-state]").evaluate((el) => {
    el.setAttribute("data-talvt-turn-state", "complete");
    el.insertAdjacentHTML("beforeend", '<button aria-label="Copy">Copy</button>');
  });
  await status("send · complete").waitFor({ state: "attached" });
  const data = await records();
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({
    action: "send",
    status: "complete",
    conversationId: "real-chat",
    modality: "text",
    visibleOutputTokensEstimate: 2,
  });
});

it("separates regeneration and confirmed edits, stops partial replies, and closes interrupted attempts on navigation", async () => {
  await page.goto("https://chatgpt.com/c/first");
  await openSettings();
  await append(turn("user", "u", "Old draft") + turn("assistant", "a", "Old reply", regen));
  await page.getByText("Try again").click();
  await page
    .locator("article")
    .last()
    .evaluate((el) => el.remove());
  await append(turn("assistant", "retry", "Partial") + stop);
  await status("regenerate · streaming").waitFor();
  await page.getByText("Stop", { exact: true }).click();
  await status("regenerate · stopped").waitFor();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await page
    .locator("article")
    .first()
    .evaluate((el) =>
      el.insertAdjacentHTML(
        "beforeend",
        "<textarea>Edited draft</textarea><button>Save &amp; submit</button>",
      ),
    );
  await page.getByText("Save & submit").click();
  await page.locator("main").evaluate((el) => el.replaceChildren());
  await append(
    turn("user", "u", "Edited draft") + turn("assistant", "edited", "Partial two") + stop,
  );
  await status("edit · streaming").waitFor();
  await page.evaluate(() => history.pushState(null, "", "/c/second"));
  await openSettings();
  await status("edit · unknown").waitFor({ state: "attached" });
  const data = await records();
  expect(data.map((r: { status: string }) => r.status)).toEqual(["stopped", "unknown"]);
  expect(data[0].attemptId).not.toBe(data[1].attemptId);
  expect(data[1].conversationId).toBe("first");
});

it("keeps historical, paused and unsolicited generations out of the session", async () => {
  await append(turn("user", "historical", "Old") + turn("assistant", "old", "Reply", copy));
  await page.getByRole("button", { name: "Pause observation" }).click();
  await send("Paused");
  await append(turn("user", "p", "Paused") + turn("assistant", "pa", "Paused reply") + stop);
  await page.getByRole("button", { name: "Resume observation" }).click();
  await append(turn("assistant", "hydrated", "Old reply", copy));
  expect(await status("Waiting for a new request.").isVisible()).toBe(true);
  expect(await page.getByRole("button", { name: "Export metadata" }).count()).toBe(0);
});

it("keeps diagnostics out of the production script and defines heuristic boundaries", () => {
  expect(readFileSync(".output/chrome-mv3/content-scripts/chatgpt.js", "utf8")).not.toContain(
    "Observation diagnostics",
  );
  expect(readFileSync(".output/chrome-mv3/content-scripts/chatgpt.js", "utf8")).not.toMatch(
    /Adapter debugging|Recognized trusted send events|Inspect current DOM/,
  );
  expect(estimateVisibleTokens("hello")).toBe(2);
  expect(estimateVisibleTokens("")).toBeNull();
  expect(estimateVisibleTokens("你好")).toBeNull();
  expect(conversationId("/g/g-example/c/chat-1")).toBe("chat-1");
  expect(conversationId("/share/private")).toBeNull();
  expect(conversationId("/c/local-chatgpt%3Atemp")).toBeNull();
  expect(pendingConversation("/c/local-chatgpt%3Atemp")).toBe(true);
  expect(pendingConversation("/c/chat-1")).toBe(false);
});

it("handles Enter, reports unsupported media and clears an active observation without resurrecting it", async () => {
  await append('<button data-testid="model-switcher-dropdown-button">GPT-4o</button>');
  const editor = page.locator("#prompt-textarea");
  await editor.fill("Example");
  await editor.press("Enter");
  await append(
    turn("user", "u", "Example") + turn("assistant", "a", "Example output<canvas></canvas>") + stop,
  );
  await status("send · streaming").waitFor();
  const [record] = await records();
  expect(record).toMatchObject({
    action: "send",
    modality: "unsupported",
    modelLabel: "GPT-4o",
    modelSource: "selector",
  });
  await page.getByRole("button", { name: "Clear observations" }).click();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await page
    .locator("article")
    .last()
    .evaluate((el, html) => el.insertAdjacentHTML("beforeend", html), copy);
  await status("Waiting for a new request.").waitFor();
  expect(await page.getByText("send · complete", { exact: true }).count()).toBe(0);
});

it("marks a streaming error incomplete even when the turn also exposes a copy action", async () => {
  await send("Example");
  await append(turn("user", "u", "Example") + turn("assistant", "a", "Example output") + stop);
  await status("send · streaming").waitFor();
  await page
    .locator("article")
    .last()
    .evaluate((el, html) => {
      el.insertAdjacentHTML("beforeend", '<div role="alert">Synthetic error</div>' + html);
      document.querySelector('[data-testid="stop-button"]')!.remove();
    }, copy);
  await status("send · unknown").waitFor();
  expect((await records())[0].modelLabel).toBeNull();
});

function debugField(label: string) {
  return page
    .locator("ecotrace-widget dt")
    .filter({ hasText: new RegExp("^" + label + "$") })
    .locator("+ dd");
}

it("recognizes the observed signed-out composer and reports each correlation gate without content", async () => {
  await page.locator("form").evaluate((form) => {
    form.innerHTML =
      '<textarea hidden id="prompt-textarea"></textarea><textarea id="mobile-composer-prompt" name="prompt"></textarea><button type="submit" aria-label="Send message">Send</button>';
  });
  await page.getByText("Adapter debugging", { exact: true }).click();
  await page.getByRole("button", { name: "Inspect current DOM" }).click();
  expect(await debugField("Composer selector").innerText()).toBe("1 visible / 2 matched");
  expect(await debugField("Send button selectors").innerText()).toBe("1 visible / 1 matched");
  await page.locator("#mobile-composer-prompt").fill("private-synthetic-prompt");
  await page.getByRole("button", { name: "Send message" }).click();
  expect(await debugField("Recognized trusted send events").innerText()).toBe(
    "Enter 0, click 1, submit 1",
  );
  expect(await debugField("Adapter state").innerText()).toBe("Waiting for user");
  await append(
    turn("user", "synthetic-user", "private-synthetic-prompt") +
      turn("assistant", "synthetic-assistant", "private-synthetic-reply", copy),
  );
  await expect.poll(() => debugField("Adapter state").innerText()).toBe("Waiting for generation");
  expect(await debugField("User correlation").innerText()).toBe("Matched");
  expect(await debugField("New adjacent assistant").innerText()).toBe("true");
  expect(await debugField("Completion control observed").innerText()).toBe("true");
  expect(await page.getByRole("button", { name: "Export metadata" }).count()).toBe(0);
  await append(stop);
  await status("send · streaming").waitFor();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await status("send · complete").waitFor();
  expect(await debugField("Stop control observed").innerText()).toBe("true");
  expect(await debugField("Adapter state").innerText()).toBe("Complete");
  const panel = page
    .locator("ecotrace-widget details")
    .filter({ has: page.getByRole("button", { name: "Inspect current DOM" }) })
    .last();
  expect(await panel.textContent()).not.toMatch(
    /private-synthetic|synthetic-user|synthetic-assistant/,
  );
});

it("explains unmatched controls and expires an uncorrelated trusted intent", async () => {
  await page.getByText("Adapter debugging", { exact: true }).click();
  await page.locator("textarea").evaluate((el) => el.removeAttribute("id"));
  await page.locator("textarea").fill("private-unknown");
  await page.locator("textarea").press("Enter");
  expect(await debugField("Last rejection").innerText()).toBe("No visible supported composer");
  expect(await debugField("Last trusted candidate").innerText()).toBe(
    "Enter (unmatched candidate)",
  );
  await page.locator("textarea").evaluate((el) => (el.id = "prompt-textarea"));
  await send("private-expected");
  await append(turn("user", "synthetic-id", "private-mismatch"));
  await expect.poll(() => debugField("User correlation").innerText()).toBe("Draft did not match");
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setVirtualTimePolicy", { policy: "advance", budget: 125000 });
  await expect.poll(() => debugField("Adapter state").textContent()).toBe("Expired");
  expect(await debugField("Last termination").textContent()).toBe(
    "Inactivity timeout · Waiting for user",
  );
  expect(await page.getByRole("button", { name: "Export metadata" }).count()).toBe(0);
});

it("recognizes Enter in the reported ProseMirror composer and waits for identifiable turns", async () => {
  await page.evaluate(() => {
    document.querySelector("form")!.remove();
    const editor =
      '<div class="ProseMirror" role="textbox" aria-label="Synthetic editor" contenteditable="true"></div>';
    document.querySelector("main")!.innerHTML =
      "<form>" +
      editor +
      "<textarea hidden></textarea>" +
      '<button type="button">One</button>'.repeat(4) +
      '</form><div class="markdown">Synthetic history</div>';
    document.body.insertAdjacentHTML("afterbegin", "<aside><form>" + editor + "</form></aside>");
  });
  await page.getByText("Adapter debugging", { exact: true }).click();
  await page.getByRole("button", { name: "Inspect current DOM" }).click();
  expect(await debugField("Composer selector").innerText()).toBe("1 visible / 1 matched");
  expect(await debugField("Send button selectors").innerText()).toBe("0 visible / 0 matched");
  expect(await debugField("Text wrapper paths").innerText()).toContain("div.markdown ← main");
  expect(await debugField("Text wrapper paths").innerText()).not.toContain("Synthetic history");
  const unrelated = page.locator('aside [role="textbox"]');
  await unrelated.fill("Synthetic note");
  await unrelated.press("Enter");
  expect(await debugField("Adapter state").innerText()).toBe("Idle");
  const editor = page.locator('main [role="textbox"]');
  await editor.fill("Synthetic prompt");
  await editor.press("Enter");
  expect(await debugField("Recognized trusted send events").innerText()).toBe(
    "Enter 1, click 0, submit 0",
  );
  await append('<div class="markdown">Synthetic unlabelled reply</div>');
  await expect
    .poll(() => debugField("User correlation").innerText())
    .toBe("Waiting for composer to clear");
  expect(await debugField("Adapter state").innerText()).toBe("Waiting for user");
  expect(await page.getByRole("button", { name: "Export metadata" }).count()).toBe(0);
});

async function setupUnlabelledConversation() {
  await page.evaluate(() => {
    document.querySelector("form")!.remove();
    document.querySelector("main")!.innerHTML =
      '<div class="whitespace-pre-wrap">Repeated prompt</div><form><div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Synthetic input"></div></form>';
  });
  const editor = page.getByRole("textbox");
  await editor.fill("Repeated prompt");
  await editor.press("Enter");
  return editor;
}

it("correlates an ID-less echoed send once and distinguishes static text from observed growth", async () => {
  const editor = await setupUnlabelledConversation();
  await editor.fill("");
  await append(
    '<div class="whitespace-pre-wrap"><span class="whitespace-pre-wrap">Repeated prompt</span></div><div class="whitespace-pre-wrap">First</div>',
  );
  await status("send · submitted").waitFor();
  expect(await records()).toMatchObject([
    { evidence: "visible-submission", visibleOutputTokensEstimate: null },
  ]);
  await page
    .locator("main > div.whitespace-pre-wrap")
    .last()
    .evaluate((el) => el.append(" part"));
  await status("send · streaming").waitFor();
  const [record] = await records();
  expect(record).toMatchObject({
    evidence: "visible-text-growth",
    visibleOutputTokensEstimate: 3,
    endedAtMs: null,
  });
  await page.evaluate(() => history.pushState(null, "", "/settings"));
  await openSettings();
  await status("send · unknown").waitFor({ state: "attached" });
  const output = await records();
  expect(output).toHaveLength(1);
  expect(output[0]).toMatchObject({
    attemptId: record.attemptId,
    status: "unknown",
    durationMs: null,
  });
  expect(JSON.stringify(output)).not.toMatch(/Repeated prompt|First part/);
});

it("does not reuse rehydrated history, including identical prompt text, for an ID-less send", async () => {
  const editor = await setupUnlabelledConversation();
  await editor.fill("");
  await page
    .locator("main > .whitespace-pre-wrap")
    .evaluate((el) => el.replaceWith(el.cloneNode(true)));
  await append(
    '<div class="whitespace-pre-wrap">Repeated prompt</div><div class="whitespace-pre-wrap">Historical reply</div>',
  );
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect(await page.getByRole("button", { name: "Export metadata" }).count()).toBe(0);
});

it("shows historical estimates for this conversation and preserves estimate metadata in exports", async () => {
  await page.goto("https://chatgpt.com/c/estimated");
  await openSettings();
  await send("Synthetic text");
  await append(
    turn("user", "user-a", "Synthetic text") +
      turn("assistant", "answer-a", "Plain text", copy) +
      stop,
  );
  await status("send · streaming").waitFor();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await status("send · complete").waitFor();
  await backToOverview();
  const totals = page.getByRole("region", { name: "Estimated conversation totals" });
  expect(await totals.innerText()).toContain("1 of 1 request");
  expect(await totals.innerText()).toContain("0.34 Wh");
  expect(await totals.innerText()).toContain("0.32 mL");
  await page.getByRole("button", { name: "About estimates" }).click();
  const about = page.getByRole("region", { name: "About estimates" });
  expect(await about.innerText()).toContain("extension storage until you clear them");
  expect(await about.innerText()).toMatch(/Carbon emissions\s+Unavailable/);
  await backToOverview();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const [record] = await records();
  expect(record.impact).toMatchObject({
    methodologyVersion: "1.0.0",
    electricity: { value: 0.34 },
    carbon: { value: null },
  });
  await page.evaluate(() => history.pushState(null, "", "/c/other"));
  await page.locator("ecotrace-widget details:not([open])").first().waitFor();
  await page.locator(".indicator").click();
  expect(await totals.innerText()).toContain("0 of 0 requests");
  expect(await totals.innerText()).not.toContain("0.34 Wh");
});

it.each(["composer tool", "attachment", "intervening tool", "turn tool"])(
  "keeps %s unestimated even if its marker disappears before completion",
  async (kind) => {
    await page.goto("https://chatgpt.com/c/tool");
    await openSettings();
    if (kind === "composer tool" || kind === "attachment") {
      await page
        .locator("form")
        .evaluate(
          (el, k) =>
            el.insertAdjacentHTML(
              "beforeend",
              k === "attachment"
                ? '<div data-testid="file-preview"></div>'
                : '<button type="button" aria-pressed="true" aria-label="Web search"></button>',
            ),
          kind,
        );
    }
    await send("Tool prompt");
    await page
      .locator('[data-testid="file-preview"], [aria-pressed="true"]')
      .evaluateAll((els) => els.forEach((el) => el.remove()));
    await append(
      turn("user", "tool-user", "Tool prompt") +
        (kind === "intervening tool" ? '<div data-message-author-role="tool"></div>' : "") +
        turn(
          "assistant",
          "tool-answer",
          "Rendered text",
          kind === "turn tool" ? '<div data-tool-name="synthetic"></div>' : "",
        ) +
        stop,
    );
    await status("send · streaming").waitFor();
    await page
      .locator('[data-tool-name],[data-message-author-role="tool"]')
      .evaluateAll((els) => els.forEach((el) => el.remove()));
    await page
      .locator("article")
      .last()
      .evaluate((el, html) => el.insertAdjacentHTML("beforeend", html), copy);
    await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
    await status("send · complete").waitFor();
    const [record] = await records();
    expect(record).toMatchObject({
      modality: "unsupported",
      impact: { water: { value: null }, electricity: { value: null } },
    });
    await backToOverview();
    expect(
      await page.getByRole("region", { name: "Estimated conversation totals" }).innerText(),
    ).toContain("0 of 1 request");
  },
);

it("remembers a tool result that disappears before the first answer text arrives", async () => {
  await send("Tool before answer");
  await append(
    turn("user", "u", "Tool before answer") + '<div data-tool-call-id="synthetic"></div>' + stop,
  );
  await status("send · pending").waitFor();
  await page.locator("[data-tool-call-id]").evaluate((el) => el.remove());
  await append(turn("assistant", "a", "Visible answer", copy));
  await status("send · streaming").waitFor();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await status("send · complete").waitFor();
  expect((await records())[0]).toMatchObject({
    modality: "unsupported",
    impact: { electricity: { value: null } },
  });
});

it.each([
  "between messages",
  "beside the answer",
  "after the answer turn",
  "transient tool card",
  "transient tool attribute",
])("excludes current-attempt sidecar evidence %s", async (location) => {
  await send("Synthetic sidecar");
  await append(
    turn("user", "u", "Synthetic sidecar") + turn("assistant", "a", "Text answer") + stop,
  );
  await status("send · streaming").waitFor();
  await page
    .locator("article")
    .last()
    .evaluate((turn, location) => {
      const card = document.createElement("div");
      if (location === "between messages") turn.before(card);
      else if (location === "beside the answer") turn.append(card);
      else turn.after(card);
      if (location === "transient tool attribute") {
        card.setAttribute("data-tool-call-id", "synthetic");
        card.removeAttribute("data-tool-call-id");
      } else if (location === "transient tool card") {
        card.setAttribute("data-tool-name", "synthetic");
        card.remove();
      } else {
        card.append(document.createElement("video"));
      }
    }, location);
  await page
    .locator("article")
    .last()
    .evaluate((el, html) => el.insertAdjacentHTML("beforeend", html), copy);
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await status("send · complete").waitFor();
  expect((await records())[0]).toMatchObject({
    modality: "unsupported",
    impact: { electricity: { value: null }, water: { value: null } },
  });
});

it("ignores historical turns, including tool mutations while a different reply streams", async () => {
  await append(
    turn("user", "old-u", "Old prompt") +
      turn("assistant", "old-a", "Old answer", "<video></video>"),
  );
  await send("Fresh plain text");
  await append(
    turn("user", "u", "Fresh plain text") + turn("assistant", "a", "Plain text", copy) + stop,
  );
  await status("send · streaming").waitFor();
  await page
    .locator("article")
    .nth(1)
    .evaluate((el) => {
      el.insertAdjacentHTML("beforeend", '<div data-tool-name="old"></div>');
      el.lastElementChild!.remove();
    });
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await status("send · complete").waitFor();
  expect((await records())[0]).toMatchObject({
    modality: "text",
    impact: { electricity: { value: 0.34 } },
  });
});

it("keeps code-block and generic Copy buttons from completing a response", async () => {
  await send("Example code");
  await append(
    turn("user", "u", "Example code") +
      turn(
        "assistant",
        "a",
        '<pre><code>example</code><button aria-label="Copy">Copy</button></pre>',
        '<button aria-label="Copy">Copy</button>',
      ) +
      stop,
  );
  await status("send · streaming").waitFor();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect((await records())[0]).toMatchObject({
    status: "streaming",
    impact: { electricity: { value: null } },
  });
  await page
    .locator("article")
    .last()
    .evaluate((el, html) => el.insertAdjacentHTML("beforeend", html), copy);
  await status("send · complete").waitFor();
});

it("labels only the observed eligible response and drops its badge on DOM identity changes", async () => {
  await page.goto("https://chatgpt.com/c/badges");
  await openSettings();
  await append(turn("assistant", "history", "Earlier answer", copy));
  await send("New question");
  await append(
    turn("user", "u", "New question") + turn("assistant", "a", "New answer", copy) + stop,
  );
  await status("send · streaming").waitFor();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await status("send · complete").waitFor();
  expect(await page.locator("ecotrace-response").count()).toBe(0);
  const toggle = page.getByRole("checkbox", { name: "Show estimates beside responses" });
  await toggle.check();
  const badge = page.locator('article:has([data-message-id="a"]) button + ecotrace-response');
  await badge.waitFor();
  expect(await badge.locator("small").innerText()).toBe("Est. 0.34 Wh · 0.32 mL");
  expect(await page.locator("ecotrace-response").count()).toBe(1);
  await toggle.uncheck();
  await badge.waitFor({ state: "detached" });
  await toggle.check();
  await badge.waitFor();
  await page.locator('[data-message-id="a"]').evaluate((el) => el.replaceWith(el.cloneNode(true)));
  await badge.waitFor({ state: "detached" });
  expect(await page.locator("ecotrace-response").count()).toBe(0);
});

// Synthetic copy of the late-2026 layout: each prompt shares one turn container with its reply.
function combinedTurn(key: string, user: string, prompt: string, reply: string, menu: string) {
  return `<div data-turn-key="${key}"><div data-talvt-turn-state="complete"><div data-accepted-prompt-id="${user}"><div class="whitespace-pre-wrap">${prompt}</div></div><div data-chatgpt-assistant-response data-chatgpt-search-message-ids="${reply}"><div data-dil-response><p>${prompt} reply</p></div></div><button aria-label="Copy">Copy</button><button aria-label="More actions" aria-controls="${menu}">More</button></div></div>`;
}
const liveStop = '<button aria-label="Stop" id="live-stop">Stop</button>';
async function finishCombinedTurn(key: string) {
  await page.locator("#live-stop").evaluate((el) => el.remove());
  await page
    .locator(`[data-turn-key="${key}"] [data-talvt-turn-state]`)
    .evaluate((el) => el.setAttribute("data-talvt-turn-state", "complete"));
}

it("correlates a menu retry with the prompt in the same combined turn, not the previous one", async () => {
  await page.goto("https://chatgpt.com/c/combined");
  await openSettings();
  await append(
    combinedTurn("t1", "u1", "First prompt", "a1", "menu-1") +
      combinedTurn("t2", "u2", "Second prompt", "a2", "menu-2"),
  );
  // The host renders the actions menu in a portal outside the transcript.
  await page.evaluate(() =>
    document.body.insertAdjacentHTML(
      "afterbegin",
      '<div role="menu" id="menu-2"><div role="menuitem">Retry</div></div>',
    ),
  );
  await page.getByRole("menuitem", { name: "Retry" }).click();
  await page.evaluate((stop) => {
    document.querySelector('[role="menu"]')!.remove();
    const turn = document.querySelector('[data-turn-key="t2"] [data-talvt-turn-state]')!;
    turn.setAttribute("data-talvt-turn-state", "in_progress");
    document.querySelector('[data-chatgpt-search-message-ids="a2"]')!.remove();
    document.querySelector("main")!.insertAdjacentHTML("beforeend", stop);
  }, liveStop);
  await page
    .locator('[data-accepted-prompt-id="u2"]')
    .evaluate((el) =>
      el.insertAdjacentHTML(
        "afterend",
        '<div data-chatgpt-assistant-response data-chatgpt-search-message-ids="a3"><div data-dil-response><p>Regenerated</p></div></div>',
      ),
    );
  await status("regenerate · streaming").waitFor({ state: "attached" });
  await finishCombinedTurn("t2");
  await status("regenerate · complete").waitFor({ state: "attached" });
  const data = await records();
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({
    action: "regenerate",
    status: "complete",
    visibleInputTokensEstimate: 4,
    impact: { exclusion: null, electricity: { value: 0.34 } },
  });
});

it("classifies an inline edit submitted from a transcript form as an edit, not a composer send", async () => {
  await page.goto("https://chatgpt.com/c/combined");
  await openSettings();
  await append(combinedTurn("t1", "u1", "First prompt", "a1", "menu-1"));
  // The inline editor is a labelled ProseMirror textbox in a form inside main, like the composer.
  await page
    .locator('[data-accepted-prompt-id="u1"]')
    .evaluate((el) =>
      el.insertAdjacentHTML(
        "beforeend",
        '<form onsubmit="return false"><div class="ProseMirror" contenteditable="true" role="textbox" aria-label="Edit message">Edited prompt</div><button type="button">Cancel</button><button>Send</button></form>',
      ),
    );
  // Enter in the inline editor inserts a line break on the host and is not a composer send.
  await page.getByText("Adapter debugging", { exact: true }).click();
  await page.getByRole("textbox", { name: "Edit message" }).press("Enter");
  expect(await debugField("Adapter state").innerText()).toBe("Idle");
  expect(await debugField("Last trusted candidate").innerText()).toBe("None");
  // Collapse the expanded diagnostics so the top-layer panel leaves the transcript clickable.
  await page.getByText("Adapter debugging", { exact: true }).click();
  await page.locator("main").getByRole("button", { name: "Send", exact: true }).click();
  await page.evaluate((stop) => {
    document.querySelector('[data-turn-key="t1"]')!.remove();
    document.querySelector("main")!.insertAdjacentHTML("beforeend", stop);
  }, liveStop);
  await append(
    combinedTurn("t2", "u2", "Edited prompt", "a2", "menu-2").replace(
      'data-talvt-turn-state="complete"',
      'data-talvt-turn-state="in_progress"',
    ),
  );
  await status("edit · streaming").waitFor({ state: "attached" });
  await finishCombinedTurn("t2");
  await status("edit · complete").waitFor({ state: "attached" });
  const data = await records();
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({
    action: "edit",
    status: "complete",
    impact: { exclusion: null },
  });
});

it("breaks coverage down by exclusion reason and separates unmatched request actions", async () => {
  await page.goto("https://chatgpt.com/c/coverage");
  await openSettings();
  const completed = (label: string) => page.getByText(label, { exact: true });
  await send("Text prompt");
  await append(turn("user", "u1", "Text prompt") + turn("assistant", "a1", "Text", copy) + stop);
  await expect.poll(() => completed("send · streaming").count()).toBe(1);
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await expect.poll(() => completed("send · complete").count()).toBe(1);
  await send("Media prompt");
  await append(
    turn("user", "u2", "Media prompt") +
      turn("assistant", "a2", "Text<canvas></canvas>", copy) +
      stop,
  );
  await expect.poll(() => completed("send · streaming").count()).toBe(1);
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await expect.poll(() => completed("send · complete").count()).toBe(2);
  await send("Stopped prompt");
  await append(turn("user", "u3", "Stopped prompt") + turn("assistant", "a3", "Part") + stop);
  await expect.poll(() => completed("send · streaming").count()).toBe(1);
  await page.getByText("Stop", { exact: true }).click();
  await status("send · stopped").waitFor();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  // A trusted send that never produces a new prompt turn expires without a record.
  await send("Lost prompt");
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setVirtualTimePolicy", { policy: "advance", budget: 125000 });
  await backToOverview();
  const toggle = page.getByRole("button", { name: /Estimation coverage/ });
  expect(await toggle.getAttribute("aria-expanded")).toBe("false");
  expect(await toggle.innerText()).toMatch(/1 of 3 requests/);
  expect(await page.locator("#coverage-breakdown").count()).toBe(0);
  await toggle.click();
  expect(await toggle.getAttribute("aria-expanded")).toBe("true");
  const observation = page.getByRole("region", { name: "Observation coverage" });
  await expect.poll(() => observation.innerText()).toMatch(/Recognized actions not matched\s+1/);
  expect(await observation.innerText()).toMatch(/Requests tracked in this conversation\s+3/);
  const estimation = await page.getByRole("region", { name: "Estimation breakdown" }).innerText();
  expect(estimation).toMatch(/Estimated\s+1/);
  expect(estimation).toMatch(/Interrupted response\s+1/);
  expect(estimation).toMatch(/Unsupported modality \(tools or media\)\s+1/);
  expect(estimation).not.toMatch(/Unconfirmed completion|Insufficient evidence|In progress/);
  await toggle.press("Enter");
  expect(await toggle.getAttribute("aria-expanded")).toBe("false");
  // Counts belong to their conversation and leave with Clear.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Clear observations" }).click();
  await backToOverview();
  await toggle.click();
  expect(await observation.innerText()).not.toContain("not matched");
});

// Fast-forward past the two-minute intent deadline, then let scheduled page work run again:
// once the budget is spent, virtual time stays paused and deferred renders never flush.
async function expireIntent() {
  const session = await context.newCDPSession(page);
  const expired = new Promise((resolve) =>
    session.once("Emulation.virtualTimeBudgetExpired", resolve),
  );
  await session.send("Emulation.setVirtualTimePolicy", { policy: "advance", budget: 125000 });
  await expired;
  await session.send("Emulation.setVirtualTimePolicy", { policy: "advance" });
}
async function breakdown() {
  const back = page.getByRole("button", { name: "Back to overview" });
  if (await back.count()) await back.click();
  await page.getByRole("button", { name: /Estimation coverage/ }).click();
  return page.getByRole("region", { name: "Observation coverage" });
}

it("keeps unmatched actions without a conversation ID apart, and lets Clear remove counts alone", async () => {
  // The new-chat page has no conversation ID yet.
  await send("Lost new-chat prompt");
  await expireIntent();
  const observation = await breakdown();
  await expect.poll(() => observation.innerText()).toMatch(/Not matched, no conversation ID\s+1/);
  expect(await observation.innerText()).not.toContain("Recognized actions not matched");
  expect(await page.locator("#coverage-breakdown").innerText()).toContain(
    "Other missed interactions are not counted",
  );
  // The tab-level count stays separate from an identified conversation's own count.
  await page.evaluate(() => history.pushState(null, "", "/c/identified"));
  await page.locator("ecotrace-widget details:not([open])").first().waitFor();
  await page.locator(".indicator").click();
  const identified = await breakdown();
  expect(await identified.innerText()).toMatch(/Not matched, no conversation ID\s+1/);
  expect(await identified.innerText()).toMatch(/Requests tracked in this conversation\s+0/);
  expect(await identified.innerText()).not.toContain("Recognized actions not matched");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  expect(await page.getByRole("button", { name: "Export metadata" }).count()).toBe(0);
  await page.getByRole("button", { name: "Clear observations" }).click();
  await expect.poll(() => page.getByRole("button", { name: "Clear observations" }).count()).toBe(0);
  const cleared = await breakdown();
  expect(await cleared.innerText()).not.toContain("not matched");
});

it("counts a recognized retry that fails correlation once, without recording or disturbing an attempt", async () => {
  await page.goto("https://chatgpt.com/c/retry");
  await openSettings();
  // A retry control with no preceding prompt cannot be correlated.
  await page
    .locator("main")
    .evaluate(
      (main, html) => main.insertAdjacentHTML("afterbegin", html),
      turn("assistant", "orphan", "Orphan", regen),
    );
  await send("Real prompt");
  await append(turn("user", "u", "Real prompt") + turn("assistant", "a", "Answer", copy) + stop);
  await status("send · streaming").waitFor();
  // While a reply is generating the retry is rejected outright and not counted.
  await page.getByText("Try again", { exact: true }).click();
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await status("send · complete").waitFor();
  await page.getByText("Try again", { exact: true }).click();
  const data = await records();
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({
    action: "send",
    status: "complete",
    impact: { exclusion: null },
  });
  const observation = await breakdown();
  expect(await observation.innerText()).toMatch(/Recognized actions not matched\s+1/);
  expect(await observation.innerText()).toMatch(/Requests tracked in this conversation\s+1/);
  expect(await observation.innerText()).not.toContain("no conversation ID");
});
