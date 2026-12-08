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
  const summary = page.locator("ecotrace-widget .indicator");
  await summary.waitFor();
  await page.getByRole("textbox").focus();
  await page.keyboard.press("Tab");
  expect(await summary.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
  await page.keyboard.press("Enter");
  const message = page.getByText("Unavailable", { exact: true }).first();
  await message.waitFor();
  for (const [theme, color] of [
    ["light", "rgb(255, 255, 255)"],
    ["dark", "rgb(41, 41, 41)"],
  ] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.locator(`ecotrace-widget[data-theme="${theme}"]`).waitFor();
    expect(
      await page.locator(".panel").evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe(color);
  }
  const bounds = await message.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  await summary.focus();
  await page.keyboard.press("Space");
  await message.waitFor({ state: "hidden" });
  expect(await message.isVisible()).toBe(false);
  await page.close();
});

it("remounts one disclosure across SPA navigation without disturbing the composer", async () => {
  const page = await browser.newPage();
  await page.goto("https://chatgpt.com/c/first");
  await page.locator(".indicator").click();
  const composer = page.getByRole("textbox");
  await composer.fill("Synthetic draft");
  for (const navigate of [
    () => page.evaluate(() => history.pushState(null, "", "/c/second")),
    () => page.evaluate(() => history.back()),
  ]) {
    await navigate();
    await page.locator("ecotrace-widget details:not([open])").first().waitFor();
    expect(await page.locator("ecotrace-widget").count()).toBe(1);
    expect(await composer.inputValue()).toBe("Synthetic draft");
    expect(await composer.evaluate((el) => el.matches(":focus"))).toBe(true);
    await page.locator(".indicator").click();
    await composer.focus();
  }
  await page.goto("https://example.org/");
  expect(await page.locator("ecotrace-widget").count()).toBe(0);
  await page.close();
});

it("moves one widget between the composer and bottom-left fallback and follows the host theme", async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("https://chatgpt.com/c/example");
  const floating = page.locator('body > ecotrace-widget[data-placement="floating"]');
  await floating.waitFor();
  const bounds = await floating.boundingBox();
  expect(bounds!.x).toBe(12);
  expect(bounds!.y + bounds!.height).toBeCloseTo(628, 0);
  // Document resets reach the custom-element host, including its margin and padding.
  await page.addStyleTag({ content: "* { margin: 0; padding: 0; }" });
  await page.locator("main").evaluate((el) => {
    el.innerHTML =
      '<form style="margin-top:440px"><textarea id="prompt-textarea"></textarea><button>Send</button></form>';
    document.documentElement.className = "dark";
  });
  const inline = page.locator('form + ecotrace-widget[data-placement="inline"]');
  await inline.waitFor();
  const composerBox = (await page.locator("form").boundingBox())!;
  const indicatorBox = (await inline.locator(".indicator").boundingBox())!;
  expect(indicatorBox.y - composerBox.y - composerBox.height).toBeGreaterThanOrEqual(16);
  await inline.locator(".indicator").click();
  const panel = inline.locator(".panel");
  await panel.waitFor();
  expect(await panel.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    "rgb(41, 41, 41)",
  );
  const box = await panel.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual((await page.locator("form").boundingBox())!.y);
  await page.locator("form").evaluate((el) => el.replaceWith(el.cloneNode(true)));
  await inline.waitFor();
  expect(await page.locator("ecotrace-widget").count()).toBe(1);
  await page.evaluate(() => {
    document.documentElement.className = "light";
  });
  await page.waitForFunction(() =>
    document
      .querySelector("ecotrace-widget")
      ?.getAttribute("style")
      ?.includes("color-scheme: light;"),
  );
  expect(await panel.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    "rgb(255, 255, 255)",
  );
  // ChatGPT may replace both the composer and its parent, detaching the widget.
  await page.locator("main").evaluate((el) => {
    const replacement = document.createElement("main");
    replacement.append(el.querySelector("form")!.cloneNode(true));
    el.replaceWith(replacement);
  });
  await inline.waitFor();
  await panel.waitFor();
  const about = panel.getByRole("button", { name: "About estimates" });
  const settings = panel.getByRole("button", { name: "Settings", exact: true });
  const back = panel.getByRole("button", { name: "Back to overview" });
  expect(await panel.getByRole("button", { name: "Pause observation" }).count()).toBe(0);
  expect(await panel.getByText("Carbon emissions").count()).toBe(0);
  expect(await panel.getByRole("checkbox").count()).toBe(0);
  await about.focus();
  await page.keyboard.press("Enter");
  expect(await back.evaluate((el) => el.matches(":focus"))).toBe(true);
  await panel.getByRole("link", { name: /Sam Altman/ }).waitFor();
  expect(await panel.getByRole("checkbox").count()).toBe(0);
  await back.click();
  expect(await about.evaluate((el) => el.matches(":focus"))).toBe(true);
  await settings.click();
  await panel.getByRole("checkbox").check();
  await panel.getByRole("button", { name: "Pause observation" }).click();
  await back.click();
  expect(await settings.evaluate((el) => el.matches(":focus"))).toBe(true);
  expect(await panel.getByRole("status").innerText()).toBe("Tracking paused");
  await settings.click();
  expect(await panel.getByRole("checkbox").isChecked()).toBe(true);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  expect(await inline.locator(".indicator").evaluate((el) => el.matches(":focus"))).toBe(true);
  await page.keyboard.press("Enter");
  await settings.waitFor();
  expect(await settings.isVisible()).toBe(true);
  await page.locator("form").evaluate((el) => el.remove());
  await floating.waitFor();
  expect(await page.locator("ecotrace-widget").count()).toBe(1);
  await page.close();
});
