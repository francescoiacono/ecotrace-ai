import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type BrowserContext } from "playwright";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

const extension = resolve(".output/chrome-mv3");
let browser: BrowserContext;

beforeAll(async () => {
  browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await browser.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<main><p>Earlier synthetic reply</p><textarea aria-label="Message"></textarea></main>',
    }),
  );
});

afterAll(async () => {
  await browser?.close();
});

it("packages a ChatGPT-only MV3 content script without extra permissions", () => {
  const manifest = JSON.parse(readFileSync(resolve(extension, "manifest.json"), "utf8"));
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.permissions ?? []).toEqual([]);
  expect(manifest.host_permissions ?? []).toEqual([]);
  expect(manifest.content_scripts).toEqual([
    expect.objectContaining({
      matches: ["https://chatgpt.com/*"],
    }),
  ]);
  expect(manifest.content_scripts[0].world ?? "ISOLATED").toBe("ISOLATED");
});

it("shows an empty disclosure, supports keyboard input and respects the system theme", async () => {
  const page = await browser.newPage();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("https://chatgpt.com/");
  const summary = page.locator("ecotrace-widget summary");
  await summary.waitFor();
  await page.getByRole("textbox").focus();
  await page.keyboard.press("Tab");
  expect(await summary.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
  await page.keyboard.press("Enter");
  const message = page.getByText("Footprint estimates are unavailable.", { exact: false });
  expect(await message.isVisible()).toBe(true);
  for (const [theme, color] of [
    ["light", "rgb(255, 255, 255)"],
    ["dark", "rgb(23, 37, 31)"],
  ] as const) {
    await page.emulateMedia({ colorScheme: theme });
    expect(
      await page.locator("details").evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe(color);
  }
  const bounds = await message.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  await page.keyboard.press("Space");
  expect(await message.isVisible()).toBe(false);
  await page.close();
});

it("remounts one disclosure across SPA navigation without disturbing the composer", async () => {
  const page = await browser.newPage();
  await page.goto("https://chatgpt.com/c/first");
  await page.locator("summary").click();
  const composer = page.getByRole("textbox");
  await composer.fill("Synthetic draft");
  for (const navigate of [
    () => page.evaluate(() => history.pushState(null, "", "/c/second")),
    () => page.evaluate(() => history.back()),
  ]) {
    await navigate();
    await page.locator("details:not([open])").waitFor();
    expect(await page.locator("ecotrace-widget").count()).toBe(1);
    expect(await composer.inputValue()).toBe("Synthetic draft");
    expect(await composer.evaluate((el) => el.matches(":focus"))).toBe(true);
    await page.locator("summary").click();
    await composer.focus();
  }
  await page.goto("https://example.org/");
  expect(await page.locator("ecotrace-widget").count()).toBe(0);
  await page.close();
});
