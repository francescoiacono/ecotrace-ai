import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll, expect, it, vi } from "vite-plus/test";

vi.setConfig({ testTimeout: 60_000 });
// CI runners are slow, and each poll step drives the widget UI.
const poll = <T>(check: () => Promise<T>, options: { timeout?: number } = {}) =>
  expect.poll(check, { timeout: 15_000, ...options });

// One fixed profile, so closing and relaunching Chromium is a real browser restart.
const profileDir = mkdtempSync(join(tmpdir(), "ecotrace-persistence-"));
const extension = resolve(".output/chrome-mv3-dev");
const fixture =
  '<main></main><form onsubmit="return false"><textarea id="prompt-textarea"></textarea><button data-testid="send-button">Send</button></form>';
let context: BrowserContext;

async function launch() {
  context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    args: [`--load-extension=${extension}`, `--disable-extensions-except=${extension}`],
  });
  await context.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: fixture }),
  );
}
beforeAll(launch);
afterAll(async () => {
  await context?.close();
  rmSync(profileDir, { recursive: true, force: true });
});

async function worker() {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
}
// Every row the extension persisted, read straight from IndexedDB.
async function dump() {
  return (await worker()).evaluate(
    () =>
      new Promise<Record<string, unknown[]>>((resolve) => {
        const open = indexedDB.open("ecotrace");
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction([...db.objectStoreNames]);
          const out: Record<string, unknown[]> = {};
          for (const name of db.objectStoreNames) {
            const all = tx.objectStore(name).getAll();
            all.onsuccess = () => (out[name] = all.result);
          }
          tx.oncomplete = () => {
            db.close();
            resolve(out);
          };
        };
      }),
  );
}

const turn = (role: string, id: string, text: string, controls = "") =>
  `<article data-turn="${role}"><div data-message-id="${id}" data-message-author-role="${role}"><div class="markdown">${text}</div></div>${controls}</article>`;
const stop = '<button data-testid="stop-button">Stop</button>';
const copy = '<button data-testid="copy-turn-action-button">Copy</button>';

async function open(path: string) {
  const page = await context.newPage();
  await page.goto(`https://chatgpt.com${path}`);
  await page.locator("ecotrace-widget .indicator").click();
  await poll(() => page.locator("ecotrace-widget output").innerText()).not.toBe(
    "Loading saved data",
  );
  return page;
}
async function append(page: Page, html: string) {
  await page
    .locator("main")
    .evaluate((main, html) => main.insertAdjacentHTML("beforeend", html), html);
}
async function settings(page: Page) {
  if (!(await page.getByRole("button", { name: "Back to overview" }).count()))
    await page.getByRole("button", { name: "Settings", exact: true }).click();
}
// Sends a prompt and streams a reply. Completes it unless told to leave it streaming.
async function request(page: Page, prompt: string, reply: string, { finish = true } = {}) {
  await page.locator("textarea").first().fill(prompt);
  await page.locator('[data-testid="send-button"]').click();
  await append(
    page,
    turn("user", `u-${reply}`, prompt) + turn("assistant", reply, `Answer ${reply}`, copy) + stop,
  );
  await settings(page);
  await page.getByText("send · streaming", { exact: true }).last().waitFor();
  if (!finish) return;
  await page.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await page.getByText("send · complete", { exact: true }).last().waitFor();
}
async function exported(page: Page) {
  await settings(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export metadata" }).click();
  return JSON.parse(readFileSync((await (await download).path())!, "utf8")) as Record<
    string,
    any
  >[];
}
// The footer status is shown on the overview.
async function status(page: Page, text: string | RegExp, timeout = 5_000) {
  const back = page.getByRole("button", { name: "Back to overview" });
  if (await back.count()) await back.click();
  await poll(() => page.locator("ecotrace-widget output").innerText(), { timeout }).toMatch(text);
}
async function tracked(page: Page) {
  const back = page.getByRole("button", { name: "Back to overview" });
  if (await back.count()) await back.click();
  const summary = page.getByRole("button", { name: /Estimation coverage/ });
  if (!(await summary.count())) return 0;
  if ((await summary.getAttribute("aria-expanded")) === "false") await summary.click();
  const text = await page.getByRole("region", { name: "Observation coverage" }).innerText();
  return Number(/Requests tracked in this conversation\s+(\d+)/.exec(text)?.[1] ?? NaN);
}

it("restores totals and verified labels after reload, keeping raw text out of storage", async () => {
  const page = await open("/c/reload");
  await request(page, "Private prompt about my garden", "a1");
  await page.getByRole("checkbox", { name: "Show estimates beside responses" }).check();
  await page.locator("ecotrace-response").waitFor();

  // The reloaded page renders the same history, as ChatGPT does.
  await page.reload();
  await append(
    page,
    turn("user", "u-a1", "Private prompt about my garden") +
      turn("assistant", "a1", "Answer a1", copy),
  );
  await page.locator("ecotrace-widget .indicator").click();
  await poll(() => tracked(page)).toBe(1);
  const badge = page.locator('article:has([data-message-id="a1"]) ecotrace-response');
  await badge.waitFor();
  expect(await badge.locator("small").innerText()).toBe("Est. 0.34 Wh · 0.32 mL");
  // A duplicate ID appearing later makes the match ambiguous until it goes away.
  await append(
    page,
    turn("assistant", "a1", "Duplicate", copy).replace("<article", '<article id="dup"'),
  );
  await badge.first().waitFor({ state: "detached" });
  await page.locator("#dup").evaluate((el) => el.remove());
  await badge.waitFor();
  // A response whose ID appears twice cannot be verified, so it stays unlabelled.
  await page.reload();
  await append(
    page,
    turn("assistant", "a1", "Answer a1", copy) + turn("assistant", "a1", "Copy", copy),
  );
  await page.locator("ecotrace-widget .indicator").click();
  await poll(() => tracked(page)).toBe(1);
  await page.waitForTimeout(300);
  expect(await page.locator("ecotrace-response").count()).toBe(0);

  const records = await exported(page);
  expect(records).toMatchObject([
    { conversationId: "reload", responseId: "a1", status: "complete" },
  ]);
  const stored = JSON.stringify(await dump());
  for (const secret of ["Private prompt", "garden", "Answer a1"]) {
    expect(JSON.stringify(records)).not.toContain(secret);
    expect(stored).not.toContain(secret);
  }
  await page.close();
});

it("synchronizes records, pause and clear across tabs without resurrecting cleared attempts", async () => {
  const first = await open("/c/shared");
  const second = await open("/c/shared");
  await request(first, "One", "s1");
  await poll(() => tracked(second)).toBe(1);

  await settings(second);
  await second.getByRole("button", { name: "Pause observation" }).click();
  await status(first, "Tracking paused");
  await second.getByRole("button", { name: "Resume observation" }).click();
  await status(first, /Tracking locally|Response in progress/);

  // An attempt is still streaming in the first tab when the second clears everything.
  await request(first, "Two", "s2", { finish: false });
  await poll(
    async () =>
      (await dump()).observations!.filter((r: any) => r.conversationId === "shared").length,
  ).toBe(2);
  await settings(second);
  await second.getByRole("button", { name: "Clear observations" }).click();
  await poll(() => tracked(first)).toBe(0);
  // Its late completion must not bring the cleared record back.
  await first.locator('[data-testid="stop-button"]').evaluate((el) => el.remove());
  await first.waitForTimeout(500);
  expect((await dump()).observations).toEqual([]);
  expect(await tracked(second)).toBe(0);
  await first.close();
  await second.close();
});

it("closes an attempt interrupted by reload as unknown instead of estimating it", async () => {
  const page = await open("/c/interrupted");
  await request(page, "Will be cut off", "i1", { finish: false });
  await page.reload();
  await page.locator("ecotrace-widget .indicator").click();
  await poll(
    async () => (await exported(page)).find((r) => r.conversationId === "interrupted")?.status,
    {
      timeout: 15_000,
    },
  ).toBe("unknown");
  const [record] = (await exported(page)).filter((r) => r.conversationId === "interrupted");
  expect(record!.impact.exclusion).toBe("unconfirmed-completion");
  await page.close();
});

it("keeps saving after the service worker is stopped", async () => {
  const page = await open("/c/worker");
  await request(page, "Before", "w1");
  const cdp = await context.newCDPSession(page);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  await request(page, "After", "w2");
  await poll(() => tracked(page)).toBe(2);
  const ids = (await dump()).observations!.map((r: any) => r.responseId);
  expect(ids).toEqual(expect.arrayContaining(["w1", "w2"]));
  await page.close();
});

// A newer schema version than this build knows makes every open fail with VersionError.
async function breakStorage() {
  await (
    await worker()
  ).evaluate(
    () =>
      new Promise<void>((resolve) => {
        const bump = indexedDB.open("ecotrace", 99);
        bump.onsuccess = () => {
          bump.result.close();
          resolve();
        };
      }),
  );
}
// Removing the incompatible database lets the extension recreate it.
async function repairStorage() {
  await (
    await worker()
  ).evaluate(
    () =>
      new Promise<void>((resolve) => {
        indexedDB.deleteDatabase("ecotrace").onsuccess = () => resolve();
      }),
  );
}

it("fails closed on unknown settings, separates unsaved data, and saves once storage recovers", async () => {
  await breakStorage();
  const page = await open("/c/failing");
  // The saved pause state cannot be read, so observation does not start by itself.
  await status(page, "Paused · saved settings unavailable");
  await settings(page);
  expect(await page.getByText("Observation stays paused until you resume it.").count()).toBe(1);
  await page.getByRole("button", { name: "Resume observation" }).click();
  await request(page, "Unsaved", "f1");
  await status(page, "1 not saved · storage unavailable");
  expect(await tracked(page)).toBe(1);
  expect(await page.locator("#coverage-breakdown").innerText()).toMatch(
    /Not yet saved, this page only\s+1/,
  );
  // The fallback export is named for what it holds.
  await settings(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export metadata" }).click();
  expect((await download).suggestedFilename()).toBe("ecotrace-unsaved-page-observations.json");

  await repairStorage();
  await status(page, "Tracking locally", 15_000);
  await poll(async () => (await dump()).observations?.length).toBe(1);
  // The explicit resume was saved, not lost.
  expect((await dump()).settings).toMatchObject([{ paused: false }]);
  await page.close();
});

it("shows a clear as pending while storage fails instead of reporting success", async () => {
  const page = await open("/c/pending-clear");
  await request(page, "Kept until storage returns", "p1");
  const own = async () =>
    (await dump()).observations!.filter((r: any) => r.conversationId === "pending-clear").length;
  await poll(own).toBe(1);
  await breakStorage();
  await settings(page);
  await page.getByRole("button", { name: "Clear observations" }).click();
  await poll(() => page.getByRole("button", { name: "Clearing observations" }).isDisabled()).toBe(
    true,
  );
  expect(
    await page
      .getByText("Saved observations will be deleted once extension storage responds.", {
        exact: false,
      })
      .count(),
  ).toBe(1);
  await status(page, /Clear pending · storage unavailable|Clearing saved data/);
  // Still saved: nothing was deleted yet.
  expect(await own()).toBe(1);
  await repairStorage();
  await status(page, "Tracking locally", 15_000);
  expect(await tracked(page)).toBe(0);
  await page.close();
});

it("keeps records and preferences across a browser restart", async () => {
  const page = await open("/c/restart");
  await request(page, "Before restart", "r1");
  await page.getByRole("checkbox", { name: "Show estimates beside responses" }).check();
  await context.close();
  await launch();
  const reopened = await open("/c/restart");
  await poll(() => tracked(reopened)).toBe(1);
  await settings(reopened);
  expect(
    await reopened.getByRole("checkbox", { name: "Show estimates beside responses" }).isChecked(),
  ).toBe(true);
  await reopened.close();
});
