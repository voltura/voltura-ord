import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { ALPHABET } from "../lib/game.ts";
import { isWord } from "../lib/dictionary.ts";

const base = process.env.TEST_BASE_URL || "http://127.0.0.1:5173";
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/, "Use a local server for disposable test matches");
const browser = await chromium.launch({channel: "chrome", headless: true});
const button = (page, name) => page.getByRole("button", {name, exact: true});

function opening(rack) {
  function choose(length, remaining, chosen, word) {
    if (chosen.length === length) return isWord(word) ? {word, tiles: chosen} : null;
    const seen = new Set();
    for (const tile of remaining) {
      if (seen.has(tile.letter)) continue;
      seen.add(tile.letter);
      const others = remaining.filter(t => t.id !== tile.id);
      for (const letter of tile.letter || ALPHABET) {
        const match = choose(length, others, [...chosen, {...tile, as: letter}], word + letter);
        if (match) return match;
      }
    }
    return null;
  }
  for (let length = 2; length <= rack.length; length++) {
    const match = choose(length, rack, [], "");
    if (match) return match;
  }
  return null;
}

async function place(page, tile, index) {
  const name = tile.letter ? new RegExp("^" + tile.letter + "[ ,]") : /joker/i;
  await page.locator(".rack").getByRole("button", {name}).first().click();
  await page.locator(`[data-cell="${index}"]`).click();
  if (!tile.letter) {
    await page.getByRole("dialog").locator(".joker-grid").getByRole("button", {name: tile.as, exact: true}).click();
  }
}

async function postAction(page, kind, perform) {
  const saved = page.waitForResponse(response => {
    const request = response.request();
    if (request.method() !== "POST" || !request.url().includes("/api/games/")) return false;
    const input = request.postDataJSON();
    return input.op === "action" && input.action.kind === kind;
  });
  const [response] = await Promise.all([saved, perform()]);
  assert.equal(response.status(), 200);
  return response.json();
}

try {
  const viewports = [{width:1280, height:900}, {width:393, height:852}];
  const contexts = await Promise.all(viewports.map(viewport => browser.newContext({viewport})));
  for (const context of contexts) {
    // Capture the invitation from the real Copy button without touching the host clipboard.
    await context.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: {writeText: async text => {window.copiedInvitation = text;}},
    }));
  }
  const pages = await Promise.all(contexts.map(context => context.newPage()));
  const errors = [];
  for (const page of pages) {
    page.setDefaultTimeout(20000);
    page.on("pageerror", error => errors.push(error.message));
  }
  const [host, guest] = pages;
  // Hold initialization briefly so the name-field regression is exercised on fast local workers.
  await host.route("**/api/player", async route => {
    if (route.request().method() === "POST" && route.request().postDataJSON().op === "init") {
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    await route.continue();
  });
  const hydrated = host.waitForRequest(r => r.url().endsWith("/api/player") && r.method() === "POST");
  await Promise.all([hydrated, host.goto(base)]);
  await host.getByLabel("Vad heter du?").fill("Testvärd");
  await button(host, "Skapa en match").click();
  await button(host, "Kopiera inbjudan").click();
  const invite = await host.evaluate(() => window.copiedInvitation);
  assert.equal(new URL(invite).origin, base);
  const id = new URLSearchParams(new URL(invite).hash.slice(1)).get("game");
  assert.ok(id);
  await button(host, "Stäng").click();
  await guest.goto(invite);
  await button(guest, "Ta plats i matchen").waitFor();
  await guest.getByLabel("Vad heter du?").fill("Testgäst");
  await button(guest, "Ta plats i matchen").click();
  await guest.locator(".rack").waitFor();
  async function refresh(page) { await page.evaluate(() => window.dispatchEvent(new Event("focus"))); }
  await refresh(host);
  await host.waitForFunction(() => document.querySelector(".turn-indicator")?.textContent?.includes("tur"));
  assert.ok(!host.url().includes("invite=") && !guest.url().includes("invite="));

  async function read(seat, gameId = id) {
    const response = await contexts[seat].request.get(base + "/api/games/" + gameId);
    assert.equal(response.status(), 200);
    return response.json();
  }
  let views = await Promise.all([read(0), read(1)]);
  assert.deepEqual(views.map(view => view.me), [0,1]);
  assert.deepEqual(views[0].players, ["Testvärd","Testgäst"]);
  assert.ok(views.every(v => !Object.hasOwn(v, "racks") && !Object.hasOwn(v, "bag")));
  assert.ok(views[0].rack.every(tile => !views[1].rack.some(other => other.id === tile.id)));

  let actor = views[0].turn, move = opening(views[actor].rack);
  // A consonant-heavy opening is a valid deal. Exchange through the same controls players use.
  for (let attempts=0; !move && attempts<5; attempts++) {
    const page = pages[actor];
    await refresh(page);
    await button(page, "Byt brickor").click();
    const modal = page.getByRole("dialog");
    for (const tile of await modal.locator(".exchange-rack button").all()) await tile.click();
    await postAction(page, "exchange", () => button(modal, "Byt 8 brickor").click());
    views = await Promise.all([read(0), read(1)]);
    actor = views[0].turn;
    move = opening(views[actor].rack);
  }
  assert.ok(move, "Six consecutive racks had no legal opening in the released dictionary");
  const waiting = 1 - actor, active = pages[actor], idle = pages[waiting];
  await refresh(idle);
  await idle.waitForFunction(() => document.querySelector(".game-actions")?.innerText.includes("Stå över") &&
    !document.querySelector(".turn-indicator")?.classList.contains("is-your-turn"));
  assert.ok(await button(idle, "Stå över").isDisabled());
  await place(idle, {...views[waiting].rack[0], as:"A"}, 112);
  await place(idle, {...views[waiting].rack[1], as:"B"}, 210);
  await idle.reload();
  await idle.locator('[data-cell="112"][data-draft]').waitFor();
  await idle.locator('[data-cell="210"][data-draft]').waitFor();

  for (const [i,tile] of move.tiles.entries()) await place(active, tile, 112 + i);
  await active.locator(".preview-points").waitFor();
  assert.ok((await active.locator(".draft-info").innerText()).includes(move.word));
  await active.reload();
  await active.locator(".preview-points").waitFor();
  const points = Number((await active.locator(".preview-points").innerText()).match(/\d+/)[0]);
  let snapshot = await postAction(active, "play", () => active.getByRole("button", {name:/^Spela ord/}).click());
  await active.locator('[data-cell="112"].last-played').waitFor();
  await refresh(idle);
  await idle.locator('[data-cell="112"].last-played').waitFor();
  assert.equal(await idle.locator('[data-cell="112"][data-draft]').count(), 0);
  assert.equal(await idle.locator('[data-cell="210"][data-draft]').count(), 1);
  assert.equal(snapshot.history.at(-1).words[0].text, move.word);
  assert.equal(snapshot.history.at(-1).score, points);
  assert.deepEqual((await read(waiting)).board, snapshot.board);

  await button(idle, "Ta tillbaka alla brickor").click();
  for (let i=0; i<6; i++) {
    const page = pages[snapshot.turn];
    await refresh(page);
    await button(page, "Stå över").click();
    const previous = snapshot.version;
    snapshot = await postAction(page, "pass", () => button(page.getByRole("dialog"), "Stå över").click());
    assert.equal(snapshot.version, previous+1);
  }
  assert.equal(snapshot.status, "finished");
  assert.deepEqual((await read(waiting)).scores, snapshot.scores);
  await refresh(host);
  await button(host, "Spela igen").click();
  await host.waitForFunction(previous => !location.hash.includes(previous) && location.hash.includes("game="), id);
  const nextId = new URLSearchParams(new URL(host.url()).hash.slice(1)).get("game");
  const next = await read(0, nextId);
  assert.equal(next.status, "playing");
  assert.equal(next.remaining, 84);
  assert.equal(next.history.length, 0);
  assert.deepEqual(next.players, views[0].players);
  await guest.reload();
  await guest.waitForURL("**/#game=" + nextId);
  await guest.locator(".rack").waitFor();
  assert.deepEqual(errors, []);
  console.log(`Two-player browser journey passed. ${move.word} scored ${points}. Drafts, settlement and the rematch survived reload.`);
} finally {
  await browser.close();
}
