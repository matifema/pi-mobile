import { readFileSync } from "node:fs";
// Dev-only end-to-end UI harness (not part of the runtime, not a bun test).
// Drives a server that is already running with fake pi:
//   PI_BIN=... PI_BIN_ARGS=test/fake-pi.ts PORT=8791 bun server/index.ts
//   BASE=http://127.0.0.1:8791 TOKEN=$(cat ~/.pi-mobile/token) bun test/ui-integration.mjs
// Playwright is supplied by the machine image, not by the app (zero runtime deps).
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "/home/matifema/progetti/jev-rush-hour/node_modules/playwright-core/index.mjs"
);

const BASE = process.env.BASE || "http://127.0.0.1:8791";
const TOKEN = process.env.TOKEN;
const OUT = process.env.OUT || "shots";
const CHROME = process.env.CHROME_PATH || "/home/matifema/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome";
if (!TOKEN) throw new Error("TOKEN is required");

const errors = [];
const failures = [];
let checks = 0;

function check(condition, message) {
  checks += 1;
  if (condition) {
    console.log(`ok   ${message}`);
  } else {
    failures.push(message);
    console.log(`FAIL ${message}`);
  }
}

function watch(page) {
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
}

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });

async function openApp(viewport, colorScheme = "dark") {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: viewport.width < 500 ? 2 : 1,
    isMobile: viewport.width < 500,
    hasTouch: viewport.width < 500,
    colorScheme,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(`${BASE}/api/login?token=${TOKEN}`, { waitUntil: "load" });
  await page.waitForSelector("#input");
  await page.waitForTimeout(500);
  return { ctx, page };
}

async function overflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    offenders: [...document.querySelectorAll("body *")]
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && (rect.right > window.innerWidth + 1 || rect.left < -1);
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`),
  }));
}

async function send(page, text) {
  await page.fill("#input", text);
  await page.press("#input", "Enter");
}

async function settle(page) {
  await page.waitForFunction(() => document.getElementById("stateBtn").textContent === "idle", null, {
    timeout: 20_000,
  });
}

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// ---------------------------------------------------------------- mobile
const mobile = await openApp({ width: 390, height: 844 });
const page = mobile.page;
const before = await page.locator(".msg-user").count();
let layout = await overflow(page);
check(layout.scrollWidth <= layout.innerWidth && !layout.offenders.length, `mobile has no horizontal overflow (${layout.offenders})`);
await page.screenshot({ path: `${OUT}/app-mobile-empty.png` });

const probe = `integration probe ${Date.now()}`;
await send(page, probe);
await page.waitForFunction((text) => document.getElementById("thread").textContent.includes(text), probe, {
  timeout: 20_000,
});
await settle(page);
check((await page.locator(".msg-user").count()) === before + 1, "send adds exactly one user message");
check((await page.textContent("#thread")).includes(`echo: ${probe}`), "assistant echo rendered");
await page.waitForTimeout(350);
await page.screenshot({ path: `${OUT}/app-mobile-chat.png` });

await send(page, "__slow__");
await page.waitForFunction(() => document.getElementById("stopBtn").hidden === false, null, { timeout: 10_000 });
await page.waitForTimeout(450);
check((await page.textContent("#stateBtn")) === "streaming", "streaming state drives the stop button");
await page.screenshot({ path: `${OUT}/app-mobile-streaming.png` });
await page.click("#stopBtn");
await settle(page);
check((await page.isHidden("#stopBtn")) && (await page.isVisible("#sendBtn")), "stop restores the send button");

await page.locator('input[type="file"]').nth(1).setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: png });
await page.waitForSelector(".attach-thumb img", { timeout: 10_000 });
await send(page, "image payload");
await settle(page);
await page.waitForTimeout(250);
const lastUser = page.locator(".msg-user").last();
check((await lastUser.locator(".thumb").count()) === 1, "attached image renders as a user thumbnail");
await page.screenshot({ path: `${OUT}/app-mobile-image.png` });

// Files: upload with the message, cancel, failure and retry, and download back.
const files = page.locator('input[type="file"]').nth(2);
const csv = Buffer.from("fruit,price\napple,2\n");
await files.setInputFiles([
  { name: "my prices.csv", mimeType: "text/csv", buffer: csv },
  { name: "photo.png", mimeType: "image/png", buffer: png },
  { name: "drop me.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
]);
await page.waitForFunction(() => document.querySelectorAll('.attach-file[data-state="done"]').length === 3);
check(!(await page.isDisabled("#sendBtn")), "a file can be sent without any text");
await page.screenshot({ path: `${OUT}/app-mobile-files.png` });
await page.click('.attach-remove[aria-label^="Remove drop_me"]');
await page.click("#sendBtn");
await settle(page);
await page.waitForTimeout(250);
const sent = page.locator(".msg-user").last();
check((await sent.locator(".file-link").allTextContents()).every((name) => /^(my_prices|photo)(-\d+)?\.(csv|png)$/.test(name)), "uploaded files show as links by name");
check((await sent.locator(".file-link").count()) === 2 && (await sent.locator(".bubble").count()) === 0, "a removed file is not sent and the path block is hidden");
const [download] = await Promise.all([page.waitForEvent("download"), sent.locator(".file-link").first().click()]);
check(readFileSync(await download.path()).equals(csv), "an uploaded file downloads back unchanged");
await page.screenshot({ path: `${OUT}/app-mobile-files-sent.png` });
await page.route("**/api/upload*", (route) => route.abort());
await files.setInputFiles([{ name: "retry.txt", mimeType: "text/plain", buffer: Buffer.from("r") }]);
await page.waitForSelector('.attach-file[data-state="failed"]');
check(await page.isDisabled("#sendBtn"), "a failed upload blocks sending");
await page.unroute("**/api/upload*");
// The aborted request above is deliberate; its console line is not an app error.
const expected = errors.findIndex((line) => line.includes("net::ERR_FAILED"));
if (expected >= 0) errors.splice(expected, 1);
await page.click(".attach-file-main");
await page.waitForSelector('.attach-file[data-state="done"]');
await page.click(".attach-remove");
check((await page.locator(".attach-file").count()) === 0, "a failed upload can be retried and removed");

await send(page, "__ask__");
await page.waitForSelector(".sheet-root.open .sheet-dialog", { timeout: 15_000 });
await page.waitForTimeout(300);
check((await page.textContent(".sheet-title")) === "Continue?", "extension dialog becomes a bottom sheet");
await page.screenshot({ path: `${OUT}/app-mobile-dialog.png` });
await page.click(".sheet-actions .btn-primary");
await page.waitForFunction(() => !document.querySelector(".sheet-dialog"), null, { timeout: 10_000 });
await settle(page);
check((await page.textContent("#thread")).includes("confirmed"), "dialog answer reaches the model");

await page.reload({ waitUntil: "load" });
await page.waitForSelector(".msg-user", { timeout: 20_000 });
await page.waitForTimeout(700);
const reloaded = await page.evaluate(() => ({
  users: document.querySelectorAll(".msg-user").length,
  text: document.getElementById("thread").textContent,
}));
check(reloaded.users >= before + 3 && reloaded.text.includes("confirmed"), "reload resyncs the transcript from bootstrap");
layout = await overflow(page);
check(layout.scrollWidth <= layout.innerWidth && !layout.offenders.length, "mobile reload has no horizontal overflow");

await page.fill("#input", "");
await page.click("#input");
await page.keyboard.type("/skill");
await page.waitForTimeout(300);
check((await page.isVisible("#palette")) && (await page.textContent("#palette")).includes("/skill:pptx"), "palette lists real skill commands");
await page.screenshot({ path: `${OUT}/app-mobile-palette.png` });
await page.keyboard.press("Escape");

await page.click("#sessionBtn");
await page.waitForSelector(".chat", { timeout: 10_000 });
await page.waitForTimeout(300);
check((await page.locator(".chat[aria-current]").count()) === 1, "the chat list marks the open chat");
await page.screenshot({ path: `${OUT}/app-mobile-chats.png` });
await page.click('#pageRoot [aria-label="Settings"]');
await page.waitForFunction(() => /None|MB|kB| B/.test(document.querySelector(".page.open:last-child")?.textContent || ""), null, { timeout: 10_000 });
const shorten = page.locator('[role="switch"]:has-text("Shorten long chats")');
await shorten.click();
await page.waitForTimeout(300);
const compaction = () => page.evaluate(async () => (await (await fetch("/api/bootstrap")).json()).state.autoCompactionEnabled);
check((await shorten.getAttribute("aria-checked")) === "false" && (await compaction()) === false, "a setting for pi reaches pi");
await shorten.click();
await page.waitForTimeout(300);
await page.click('.row:has-text("Thinking")');
await page.waitForSelector(".think-track input");
await page.waitForTimeout(400);
await page.keyboard.press("Home");
await page.waitForTimeout(400);
check(
  (await page.evaluate(async () => (await (await fetch("/api/bootstrap")).json()).state.thinkingLevel)) === "off" &&
    (await page.textContent("#thinkingBtn")) === "No thinking",
  "the thinking slider reaches pi"
);
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
check((await page.locator(".page").count()) === 0 && !(await page.$eval("#dock", (el) => el.inert)), "Escape leaves a sheet, settings and the chat list one at a time");
await mobile.ctx.close();

// ---------------------------------------------------------------- desktop
const desktop = await openApp({ width: 1280, height: 800 });
await desktop.page.screenshot({ path: `${OUT}/app-desktop-chat.png` });
layout = await overflow(desktop.page);
check(layout.scrollWidth <= layout.innerWidth && !layout.offenders.length, "desktop has no horizontal overflow");
await desktop.page.click("#modelBtn");
await desktop.page.waitForSelector(".sheet-root.open .row", { timeout: 10_000 });
await desktop.page.waitForTimeout(300);
await desktop.page.screenshot({ path: `${OUT}/app-desktop-sheet.png` });
check((await desktop.page.locator(".sheet-body .row").count()) >= 2, "model sheet lists models");
await desktop.page.keyboard.press("Escape");
await desktop.ctx.close();

// ---------------------------------------------------------------- mock
for (const [name, viewport] of [
  ["mobile", { width: 390, height: 844 }],
  ["desktop", { width: 1280, height: 800 }],
]) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: viewport.width < 500 ? 2 : 1,
    isMobile: viewport.width < 500,
    hasTouch: viewport.width < 500,
    colorScheme: "dark",
  });
  const mockPage = await ctx.newPage();
  watch(mockPage);
  await mockPage.goto(`${BASE}/?mock=1&dialog=0`, { waitUntil: "load" });
  await mockPage.waitForTimeout(900);
  layout = await overflow(mockPage);
  check(layout.scrollWidth <= layout.innerWidth && !layout.offenders.length, `mock ${name} has no horizontal overflow`);
  await mockPage.screenshot({ path: `${OUT}/app-${name}-mock.png` });

  if (name === "mobile") {
    const run = await mockPage.evaluate(() => {
      const group = document.querySelector(".run-group");
      return group ? { open: group.open, text: group.querySelector(".run-summary")?.textContent || "" } : null;
    });
    check(Boolean(run) && !run.open, "thinking/tool runs collapse to one line");
    check(
      /thought \d+ times?/.test(run?.text || "") && /used \d+ tools?/.test(run?.text || ""),
      "run line counts thoughts and tools"
    );
    await mockPage.click(".run-group > summary");
    await mockPage.waitForTimeout(250);
    check((await mockPage.$$eval(".run-group .tool", (els) => els.length)) >= 3, "the run expands to its tool cards");
    await mockPage.$eval('.tool[data-tool-id="call_subagent_7"] .tool-head', (el) => el.click());
    await mockPage.waitForTimeout(200);
    const worker = await mockPage.evaluate(() => {
      const card = document.querySelector('.tool[data-tool-id="call_subagent_7"]');
      return card ? { rows: card.querySelectorAll(".worker").length, text: card.querySelector(".worker-head")?.textContent || "" } : null;
    });
    check(worker?.rows === 1, "subagent card lists its worker");
    check(/reviewer/.test(worker?.text || "") && /tok/.test(worker?.text || ""), "worker row shows agent, tokens and duration");
    await mockPage.screenshot({ path: `${OUT}/app-mobile-run.png` });

    check((await mockPage.textContent(".fleet-title")) === "1 subagent working", "fleet card shows active workers");
    check(Boolean(await mockPage.$(".worker-notice")), "subagent completion renders as a compact notice");
    await mockPage.click(".fleet-card");
    await mockPage.waitForSelector(".fleet-row", { timeout: 10_000 });
    const fleetRows = await mockPage.$$eval(".fleet-row", (els) => els.map((el) => el.textContent));
    check(fleetRows.length === 3, "fleet sheet lists every worker");
    check((await mockPage.textContent(".sheet-sub")).includes("1 working"), "fleet sheet counts active workers");
    await mockPage.$$eval(".fleet-row", (els) => els[0].click());
    await mockPage.waitForTimeout(300);
    check((await mockPage.textContent(".sheet-title")).includes("scout · running"), "tapping a worker opens its live detail");
    check((await mockPage.$$eval(".fleet-facts dt", (els) => els.map((e) => e.textContent))).includes("model"), "worker detail lists model and counters");
    check((await mockPage.$$eval(".fleet-tool", (els) => els.length)) >= 1, "worker detail lists recent tools");
    await mockPage.screenshot({ path: `${OUT}/app-mobile-fleet.png` });
    await mockPage.click(".sheet-actions .btn");
    await mockPage.waitForTimeout(300);
    await mockPage.click(".sheet-close");
    await mockPage.waitForTimeout(300);

    // Feel: the logo shows work, the arrow returns to the newest message, sheets drag and go back.
    check(await mockPage.isVisible("#waiting .mark"), "the logo shows that pi is working");
    const jump = () => mockPage.$eval("#jumpBtn", (el) => el.classList.contains("show"));
    await mockPage.$eval("#transcript", (el) => (el.scrollTop = 0));
    await mockPage.waitForTimeout(250);
    check(await jump(), "scrolling up offers a way back to the newest message");
    await mockPage.click("#jumpBtn");
    await mockPage.waitForTimeout(900);
    check(
      !(await jump()) && (await mockPage.$eval("#transcript", (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 4)),
      "the arrow scrolls to the newest message and goes away"
    );

    const touch = await ctx.newCDPSession(mockPage);
    const drag = async (distance, steps, pause) => {
      const box = await mockPage.locator(".sheet-title").boundingBox();
      const point = (y) => [{ x: box.x + 20, y }];
      const top = box.y + 6;
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(top) });
      for (let step = 1; step <= steps; step++) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(top + (distance * step) / steps) });
        await mockPage.waitForTimeout(pause);
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await mockPage.waitForTimeout(450);
    };
    const sheetOpen = () => mockPage.$eval("#sheetRoot", (el) => el.classList.contains("open") && el.childElementCount > 0);
    await mockPage.click("#ctxBtn");
    await mockPage.waitForTimeout(450);
    await drag(40, 8, 40);
    check(
      (await sheetOpen()) && (await mockPage.$eval(".sheet", (el) => new DOMMatrix(getComputedStyle(el).transform).m42)) === 0,
      "a short pull lets the sheet settle back"
    );
    await drag(320, 12, 16);
    check(!(await sheetOpen()), "pulling the sheet down closes it");

    // Context: every part has a row, and the parts add up to what pi reports.
    await mockPage.click("#ctxBtn");
    await mockPage.waitForTimeout(500);
    const tokens = (text) => (text.endsWith("k") ? Number(text.slice(0, -1)) * 1000 : Number(text));
    const parts = await mockPage.$$eval(".ctx-legend button", (rows) => rows.map((row) => [row.dataset.part, row.querySelector(".ctx-tokens").textContent]));
    const usedTokens = parts.filter(([id]) => id !== "free").reduce((total, [, text]) => total + tokens(text), 0);
    check(parts.length === 6 && Math.abs(usedTokens - 60_000) < 300, "the context breakdown adds up to pi's total");
    await mockPage.click('.ctx-legend [data-part="tools"]');
    check((await mockPage.locator(".ctx-bar .dim").count()) === 5, "tapping a part singles it out in the bar");
    await mockPage.click(".sheet-close");
    await mockPage.waitForTimeout(300);

    // Thinking: the thumb follows a finger, then settles on the nearest level.
    await mockPage.click("#thinkingBtn");
    await mockPage.waitForTimeout(500);
    const track = await mockPage.locator(".think-track input").boundingBox();
    const finger = (share) => [{ x: track.x + 12 + (track.width - 24) * share, y: track.y + track.height / 2 }];
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: finger(0.6) });
    for (const share of [0.68, 0.75, 0.83]) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: finger(share) });
    await mockPage.waitForTimeout(80);
    check((await mockPage.textContent(".sheet-title")) === "High thinking", "sliding shows the level under the finger");
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await mockPage.waitForTimeout(500);
    check(
      (await mockPage.$eval(".think-track input", (el) => Number(el.value))) === 4 && (await mockPage.textContent("#thinkingBtn")) === "Think high",
      "letting go settles on the level and saves it"
    );
    check(
      await mockPage.evaluate(() => {
        const line = document.querySelector(".think-line span").getBoundingClientRect().right;
        const box = document.querySelectorAll(".think-track i")[4].getBoundingClientRect();
        return Math.abs(line - (box.left + box.width / 2)) < 1;
      }),
      "the line ends exactly at the chosen level"
    );
    await mockPage.click(".sheet-close");
    await mockPage.waitForTimeout(300);

    // Chats: one list, newest first, with search, hold for rename and delete, and a check before pi is stopped.
    await mockPage.click("#sessionBtn");
    await mockPage.waitForSelector(".chat");
    await mockPage.waitForTimeout(350);
    const names = () => mockPage.$$eval(".chat-name", (els) => els.map((el) => el.textContent));
    check((await names()).length === 7 && (await mockPage.locator(".chat-group").count()) >= 4, "chats are one list grouped by day");
    layout = await overflow(mockPage);
    check(layout.scrollWidth <= layout.innerWidth, "the chat list has no horizontal overflow");
    await mockPage.fill(".search .field", "website menu");
    check((await names()).join() === "Make the menu work on phones", "search looks at titles, messages and folders");
    await mockPage.fill(".search .field", "");
    const hold = async (text) => {
      const box = await mockPage.locator(`.chat:has-text("${text}")`).boundingBox();
      const at = [{ x: box.x + 60, y: box.y + 20 }];
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at });
      await mockPage.waitForTimeout(620);
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await mockPage.waitForTimeout(450);
    };
    await hold("Rename 400 scans");
    check((await mockPage.textContent(".sheet-title")) === "Rename 400 scans by date", "holding a chat opens its menu, not the chat");
    await mockPage.click('.sheet .row:has-text("Rename")');
    await mockPage.waitForTimeout(400);
    await mockPage.fill(".sheet .field", "Scans");
    await mockPage.keyboard.press("Enter");
    await mockPage.waitForTimeout(600);
    check((await names()).includes("Scans"), "a chat can be renamed");
    await hold("Scans");
    await mockPage.click('.sheet .row:has-text("Delete")');
    await mockPage.waitForTimeout(400);
    await mockPage.click(".sheet .btn-danger");
    await mockPage.waitForTimeout(600);
    check(!(await names()).includes("Scans"), "a chat can be deleted after confirming");
    await mockPage.click('.chat:has-text("Check the references")');
    await mockPage.waitForTimeout(450);
    check((await mockPage.textContent(".sheet-title")) === "Open another chat?", "leaving a working chat asks before stopping pi");
    await mockPage.click('.sheet .btn:has-text("Stop pi")');
    await mockPage.waitForFunction(() => !document.querySelector(".page"), null, { timeout: 5_000 });
    check(
      (await mockPage.textContent("#sessionName")) === "Check the references in chapter 3" && (await mockPage.textContent("#thread")).includes("Rossi 2019"),
      "tapping a chat opens it"
    );
    await mockPage.click("#newBtn");
    await mockPage.waitForTimeout(500);
    check((await mockPage.isVisible("#empty")) && (await mockPage.textContent("#sessionName")) === "New chat", "+ starts a new chat at once");

    // Settings kept on the phone apply at once and survive a reload.
    await mockPage.click("#sessionBtn");
    await mockPage.waitForTimeout(350);
    await mockPage.click('#pageRoot [aria-label="Settings"]');
    await mockPage.waitForTimeout(450);
    await mockPage.click('.choice button:has-text("Light")');
    await mockPage.click('.choice button:has-text("Large")');
    await mockPage.click('[role="switch"]:has-text("Enter sends")');
    await mockPage.reload({ waitUntil: "load" });
    await mockPage.waitForTimeout(500);
    const kept = await mockPage.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      zoom: getComputedStyle(document.getElementById("thread")).zoom,
      key: document.getElementById("input").enterKeyHint,
    }));
    check(kept.background === "rgb(252, 252, 252)" && kept.zoom === "1.15" && kept.key === "enter", "theme, text size and the Enter key survive a reload");
    await mockPage.fill("#input", "one");
    await mockPage.focus("#input");
    await mockPage.keyboard.press("Enter");
    check((await mockPage.inputValue("#input")) === "one\n", "Enter can start a new line instead of sending");
    await mockPage.evaluate(() => localStorage.clear());

    // Keyboard. Android shrinks the page, iPhones lay the keyboard over it; the message box must stay whole.
    const composerFits = (height) =>
      mockPage.$eval("#composer", (el, bottom) => el.getBoundingClientRect().bottom <= bottom && el.getBoundingClientRect().bottom > bottom - 40, height);
    check(
      /interactive-widget=resizes-content/.test(await mockPage.getAttribute('meta[name="viewport"]', "content")) &&
        !/viewport-fit/.test(await mockPage.getAttribute('meta[name="viewport"]', "content")),
      "Chrome keeps the page above the keyboard and the gesture bar"
    );
    await mockPage.setViewportSize({ width: 390, height: 470 });
    await mockPage.waitForTimeout(300);
    check(await composerFits(470), "the message box stays whole when the page shrinks");
    await mockPage.setViewportSize({ width: 390, height: 844 });
    await mockPage.evaluate(() => {
      Object.defineProperty(visualViewport, "height", { value: 480, configurable: true });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await mockPage.waitForTimeout(200);
    check(await composerFits(480), "the message box stays whole when the keyboard covers the page");
    await mockPage.evaluate(() => {
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await mockPage.waitForTimeout(200);

    // Escape reaches the browser's close request, the same path as Android's back gesture. The app's
    // own Escape handler is held back so only that path can close the sheet.
    await mockPage.click("#ctxBtn");
    await mockPage.waitForTimeout(450);
    await mockPage.evaluate(() => window.addEventListener("keydown", (event) => event.stopImmediatePropagation(), { capture: true }));
    await mockPage.keyboard.press("Escape");
    await mockPage.waitForTimeout(450);
    check(!(await sheetOpen()), "the back gesture closes the open sheet");
    await mockPage.click("#sessionBtn");
    await mockPage.waitForTimeout(400);
    await mockPage.click('#pageRoot [aria-label="Settings"]');
    await mockPage.waitForTimeout(400);
    await mockPage.keyboard.press("Escape");
    await mockPage.waitForTimeout(400);
    const afterOne = await mockPage.locator(".page").count();
    await mockPage.keyboard.press("Escape");
    await mockPage.waitForTimeout(400);
    check(afterOne === 1 && (await mockPage.locator(".page").count()) === 0, "the back gesture goes from settings to the chats to the chat");

    const multiPage = await ctx.newPage();
    watch(multiPage);
    await multiPage.goto(`${BASE}/?mock=1&dialog=multi`, { waitUntil: "load" });
    await multiPage.waitForSelector(".check-row", { timeout: 10_000 });
    check((await multiPage.$$eval(".check-box", (els) => els.length)) === 3, "multi-select renders checkbox rows");
    check((await multiPage.textContent(".dialog-question")).trim() === "Which toppings?", "multi-select shows only the question, not the option list");
    await multiPage.$$eval(".check-box", (els) => {
      for (const index of [0, 2]) {
        els[index].checked = true;
        els[index].dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    check((await multiPage.$$eval(".check-box:checked", (els) => els.length)) === 2, "several choices can be selected");
    await multiPage.screenshot({ path: `${OUT}/app-mobile-multi.png` });
    await multiPage.close();
  }

  const dialogPage = await ctx.newPage();
  watch(dialogPage);
  await dialogPage.goto(`${BASE}/?mock=1&dialog=confirm`, { waitUntil: "load" });
  await dialogPage.waitForSelector(".sheet-root.open .sheet-dialog", { timeout: 10_000 });
  await dialogPage.waitForTimeout(350);
  await dialogPage.screenshot({ path: `${OUT}/app-${name}-mock-dialog.png` });
  await ctx.close();
}

await browser.close();

if (errors.length) {
  console.log("\nconsole/page errors:");
  for (const error of errors) console.log(`  ${error}`);
}
console.log(`\n${checks - failures.length}/${checks} checks passed, ${errors.length} console errors`);
if (failures.length || errors.length) process.exit(1);
