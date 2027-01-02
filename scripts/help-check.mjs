/**
 * Walks through the help in a real browser and says which steps found their place. For development only.
 *   node scripts/help-check.mjs <url> <folder for screenshots> [options]
 * The address is that of `npm run dev` (the sandbox) or `npm run dev:live` (the live app, with a server; see docs/live-app.md). Options:
 *   --full                     the sandbox with a company that has run for two years, instead of a new game. With `--state busy` or `short` the company
 *                              of that name below
 *   --page ops/PRICES          only this page; can be given more than once. `welcome` is the tour, `walk` goes from BRIEF through all pages with NEXT
 *   --shots                    a screenshot of every step, not only of the first look at a page
 *   --at ops/BUILD --click S   goes to the page, presses what the selector S finds (again for each --click), and checks the help of what opened
 *   --width 360 --height 640   another screen than 390 x 844
 *   --account <id>             the live app, as this test account instead of a new one
 *   --email a@b.c --log FILE   the live app, signed in by email. FILE is where the output of the server goes, as it writes the code there. The account
 *                              needs a company first: see "Signing in by email" in docs/live-app.md. Without a real address `a@example.com` does
 * It ends with 1 when a page shows a step without its box, when a box or the page does not fit, when a tap got through to the game, or when the walk
 * takes another way than it should. In the tour it says which steps drew an example, and presses everything in it.
 *   node scripts/help-check.mjs --make-world pglite:<folder> [--state busy|short|away]   makes a live world whose company has three buildings, to start
 *     the server with. `busy` has what is rare instead: every kind of building, empty land, finds, land on the public list, a takeover loan, and works under
 *     way in a founder's first days. `short` has no cash and no finds, and a bond on offer that nobody takes. `away` was frozen for some weeks.
 */
import { createRequire, registerHooks } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: o, positionals: [url, out] } = parseArgs({ allowPositionals: true, options: {
  full: { type: 'boolean' }, shots: { type: 'boolean' }, page: { type: 'string', multiple: true }, at: { type: 'string' }, click: { type: 'string', multiple: true },
  width: { type: 'string', default: '390' }, height: { type: 'string', default: '844' }, account: { type: 'string' }, email: { type: 'string' }, log: { type: 'string' }, 'make-world': { type: 'string' }, state: { type: 'string', default: 'grown' },
} });
/** A company that has been run for two years, among the computer-run ones. */
const grown = async () => { const { runBot, strategies } = await import('../src/engine/bots.ts'); return runBot('Manager', strategies.manager(true), 104, { seed: 2 }).state; };

/** The worlds of the tests, which check their steps with Vitest. That cannot be loaded outside of it, so a small stand-in takes its place. */
async function ofTests(file) {
  registerHooks({ resolve: (name, context, next) => (name === 'vitest' ? { url: 'data:text/javascript,' + encodeURIComponent('export const expect = (x) => ({ toBeNull() { if (x !== null) throw new Error(x); }, toEqual() {} });'), shortCircuit: true } : next(name, context)) });
  return Promise.all([import('../tests/' + file), import('../src/engine/index.ts')]);
}
/** Cash from the owners, or back to them when it is below zero. */
const give = (E, c, cash) => E.post(c.ledger, { cash, paidIn: -cash }, c.cf, 'financing'), ok = (why) => { if (why !== null) throw new Error(why); };
async function busy(short) {
  const [{ at, fresh }, E] = await ofTests('orderCases.ts'), s = fresh({ args: () => [] }), other = s.rivals[0];
  const searched = () => { for (let n = 0; n < 60 && !E.surveyFinds(s).length; n++) { E.advanceTick(s); E.payTaxes(s); } };
  ok(E.reviewSurvey(s)); // onto the public list
  if (!short) { ok(E.surveyLand(s, 0, 'M1', 2)); searched(); } // while finds wait, no other survey can be ordered
  ok(E.buyPlot(other, 0, 'outskirts', 20)); ok(E.askForPlot(other, other.plots[0].id, 40_000_00));
  ok(E.setSoilCare(s, at(s, 'F1').id, { floor: 0.5 }));
  ok(E.build(s, 'F18', 0)); s.founder.welcomeUntil = s.tick + 400;
  // Nobody can buy this much at once, and it is sold only as a whole.
  const bond = { face: 3_000_000_00, termTicks: 240, couponBp: 0, mode: 'all' };
  ok(E.issueBond(s, { ...bond, couponBp: E.bondQuote(s, bond).floorBp + 25 }));
  if (short) give(E, s, 1_000_00 - s.ledger.cash);
  E.assertSound(s);
  return s;
}
async function away() {
  const [{ pair, week }, E] = await ofTests('freezeWorld.ts'), s = pair();
  ok(E.surveyLand(s, 0, 'F1')); week(s, 12);
  s.personal.cash = 400_000_00; // enough for a part of the debts, so that the government lends the rest
  ok(E.freezeCompany(s, E.humansOf(s)[0].id)); week(s, 60);
  return s;
}
const STATES = { grown, busy: () => busy(false), short: () => busy(true), away };

if (o['make-world']) {
  const [{ openDb }, { migrate }, { createWorld }, { openFirstTick }, { nextTimes, WEEK_MS, MIN_LEAD_MS }] = await Promise.all(['db/client.ts', 'db/migrate.ts', 'db/worldRows.ts', 'db/ticks.ts', 'server/tick/run.ts'].map((f) => import('../src/' + f)));
  const db = await openDb(o['make-world'], { max: 1 });
  try { await migrate(db); await createWorld(db, 1, await STATES[o.state]()); await openFirstTick(db, 1, nextTimes(new Date(), new Date(0), WEEK_MS, MIN_LEAD_MS)); } finally { await db.close(); }
  console.log(`Made a world in ${o['make-world']}. Run one week of it (npm run tick -- --now) before the server.`);
  process.exit(0);
}
if (!url || !out) { console.error('Usage: node scripts/help-check.mjs <url> <folder> [--full] [--page KEY] [--shots] [--at KEY --click SELECTOR]'); process.exit(2); }

const { PAGES, WELCOME, pageOf } = await import('../src/help/pages/index.ts');
const { WALK, byTabs } = await import('../src/help/walk.ts');
// Playwright is installed for the machine and not for the project.
const need = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = need('playwright')); } catch { ({ chromium } = need(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'playwright'))); }
mkdirSync(out, { recursive: true });
const size = { width: Number(o.width), height: Number(o.height) }, browser = await chromium.launch(), context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, hasTouch: true });
const page = await context.newPage(), problems = [], wrong = (text) => { problems.push(text); console.log(`  !! ${text}`); };
page.on('pageerror', (e) => wrong(`the page failed: ${e.message}`));
if (o.full) {
  const [{ packState }, { SAVE_KEY }] = await Promise.all([import('../src/engine/index.ts'), import('../src/app/device.ts')]);
  await page.addInitScript(([key, text]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, text); }, [SAVE_KEY, JSON.stringify(packState(await STATES[o.state]()))]);
}
await page.goto(url);
await page.waitForSelector('.nav, .land-foot, .front, .door', { timeout: 30_000 });
if (!(await page.$('.nav'))) {
  // The live app, and nobody is signed in.
  await page.getByRole('button', { name: 'SIGN IN', exact: true }).first().click();
  const dev = page.locator('details.dev');
  if (o.email) {
    const before = readFileSync(o.log, 'utf8').length;
    await page.fill('#email', o.email); await page.press('#email', 'Enter');
    await page.waitForSelector('#code');
    await page.fill('#code', /\b\d{6}\b/.exec(readFileSync(o.log, 'utf8').slice(before))[0]); await page.press('#code', 'Enter');
  } else {
  await dev.waitFor();
  if (!(await dev.getAttribute('open').then((x) => x !== null))) await dev.locator('summary').click();
  if (o.account) { await page.fill('#dev', o.account); await page.press('#dev', 'Enter'); } else await page.getByRole('button', { name: 'START A TEST COMPANY' }).click();
  }
  await page.waitForSelector('.nav', { timeout: 30_000 });
}
await page.waitForTimeout(400);
const app = (await page.$('.clock .cbtn')) ? 'sandbox' : 'live';
console.log(`The ${app}, ${size.width} x ${size.height}`);

const shot = (name) => page.screenshot({ path: join(out, `${app}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`) });
const panel = page.locator('.help-panel'), press = (name) => panel.getByRole('button', { name, exact: true }).click();
/** What the help shows now, and whether it fits. */
const state = () => page.evaluate(() => {
  const p = document.querySelector('.help-panel'), b = document.querySelector('.help-box.on'), r = b?.getBoundingClientRect(), q = p?.getBoundingClientRect();
  const ex = document.querySelector('.help-example');
  return p && { example: ex?.dataset.helpExample ?? null, next: [...p.querySelectorAll('.df button')].map((b) => b.textContent).find((t) => /^NEXT/.test(t)) ?? null, key: p.dataset.page, step: p.dataset.step ?? null, text: p.querySelector('.help-text').textContent, box: r && { top: r.top, bottom: r.bottom, left: r.left, right: r.right }, panel: { top: q.top, bottom: q.bottom, left: q.left, right: q.right }, wide: document.documentElement.scrollWidth > innerWidth || q.right > innerWidth + 1, cut: p.scrollHeight > p.clientHeight + 1 };
});
async function goTo(key) {
  if (await page.$('.help-panel')) await press('CLOSE');
  const [tab, sub] = key.split('/');
  await page.locator('.nav button').filter({ hasText: new RegExp(`^${tab}`, 'i') }).click();
  if (sub) await page.locator('.subnav button, [data-help-nav] button').getByText(sub, { exact: true }).click();
  await page.waitForTimeout(150);
}
/** Goes through all steps of the help that is open. */
async function walk(name) {
  await page.waitForTimeout(150);
  const first = await state(), def = first.key === 'welcome' ? WELCOME : pageOf(first.key);
  console.log(`${first.key}${def ? '' : '   (has no page in src/help/pages)'}`);
  await shot(name);
  if (first.wide) wrong('wider than the screen');
  const met = new Set(), due = (def?.steps ?? []).filter((s) => !s.only || s.only === app);
  if (!due.length) console.log('  no steps yet');
  else for (let n = 0; n < 60 && (await panel.getByRole('button', { name: 'NEXT', exact: true }).count()); n++) {
    await press('NEXT');
    await page.waitForTimeout(due.some((s) => s.go) ? 400 : 120);
    const s = await state();
    if (s.key !== first.key) { wrong(`the page became ${s.key}`); break; }
    met.add(s.step);
    console.log(`  ${s.box ? 'found  ' : 'missing'} ${s.step}${s.box ? '' : '   says its "missing" text'}${s.example ? `   with the example "${s.example}"` : ''}`);
    if (!s.box && !(first.key === 'welcome' && due.find((d) => d.id === s.step)?.missing)) wrong(`${s.step}: no box`);
    if (s.example && first.key !== 'welcome') wrong(`${s.step}: an example outside the tour`);
    if (s.example) {
      await tapAll(s.step, '.help-example button, .help-example tr, .help-example .ctl, .help-example .xrow');
      const now = await state();
      if (now.step !== s.step || now.example !== s.example) wrong(`${s.step}: a tap in the example led to ${now.step}`);
    }
    if (s.box && s.box.bottom > s.panel.top + 1 && s.box.top < s.panel.bottom - 1 && s.box.right > s.panel.left + 1 && s.box.left < s.panel.right - 1) wrong(`${s.step}: the panel covers its box`);
    if (s.box && (s.box.left < -1 || s.box.right > size.width + 1 || s.box.top < -1)) wrong(`${s.step}: its box sticks out of the screen`);
    if (s.wide) wrong(`${s.step}: wider than the screen`);
    if (s.cut) console.log(`          ${s.step}: the text has to be scrolled`);
    if (o.shots) await shot(`${name}-${s.step}`);
  }
  for (const s of due) if (!met.has(s.id)) console.log(`  skipped ${s.id}   not there`);
}
/** From BRIEF to the last page with nothing but NEXT. */
async function walkOn() {
  await goTo('brief'); await page.click('.help-btn'); await page.waitForTimeout(150);
  const way = ['brief'], owned = async () => page.evaluate(() => !!document.querySelector('.body > .tw tr.tap'));
  let building = false;
  for (let n = 0; n < 400; n++) {
    const s = await state();
    if (s.key === 'ops/SITES') building ||= await owned();
    if (s.step && !s.box) wrong(`${s.key} ${s.step}: no box`);
    if (s.example) wrong(`${s.key}: an example outside the tour`);
    if (!s.next) break;
    await panel.locator('.df button').filter({ hasText: /^NEXT/ }).click();
    await page.waitForTimeout(s.next === 'NEXT' ? 60 : 350);
    const { key } = await state();
    if (key !== s.key) { way.push(key); if (o.shots) await shot('walk-' + key); }
  }
  console.log(`The walk: ${way.join(', ')}`);
  const due = WALK.filter((k) => (k !== 'building' || building) && (pageOf(k)?.only ?? app) === app);
  if (way.join() !== due.join()) wrong(`the walk should be ${due.join(', ')}`);
}
/** Presses the middle of everything that can be pressed while help is on. Nothing but the help may change. */
async function tapAll(name, what = '.app button, .app input, .app select, .app tr.tap, .app a, .app summary') {
  const before = await page.evaluate((what) => { const seen = []; for (const el of document.querySelectorAll(what)) { if (el.closest('[data-help-layer]') || el.matches('.nav button, .subnav button, [data-help-nav] button, .help-btn')) continue; const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = r.width ? document.elementFromPoint(x, y) : null; if (top && (top === el || el.contains(top) || top.contains(el))) seen.push([x, y]); } return seen; }, what);
  const look = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('.app .body, .app .sheet')].map((b) => b.innerHTML)) + [...document.querySelectorAll('.app input, .app select')].map((i) => i.value).join());
  const was = await look();
  for (const [x, y] of before) { await page.mouse.click(x, y); await page.touchscreen.tap(x, y); }
  const clock = app === 'live'; // its figures may change by themselves, when a week is published
  if ((await look()) !== was) (clock ? console.log : wrong)(`  ${name}: the page changed while it was tapped`);
  else console.log(`  ${before.length} controls tapped, none of them did anything`);
}

if (o.at) {
  await goTo(o.at);
  for (const c of o.click ?? []) { await page.locator(c).first().click(); await page.waitForTimeout(app === 'live' ? 700 : 200); }
  await page.click('.help-btn'); await tapAll(o.at); await press('CLOSE'); await page.click('.help-btn');
  await walk('at-' + o.at + (o.click ?? []).map((c) => '-' + c).join(''));
} else {
  await shot('start-help-off');
  for (const p of [WELCOME, ...PAGES].filter((p) => (o.page ? o.page.includes(p.key) : p === WELCOME || byTabs(p.key)))) {
    if (p === WELCOME) { await goTo('brief'); await page.click('.help-btn'); await press('TOUR'); } else { await goTo(p.key); await page.click('.help-btn'); }
    const { key } = await state();
    if (key !== p.key) wrong(`${p.key}: the help that opened is ${key}`);
    if (p !== WELCOME) { await tapAll(p.key); await press('CLOSE'); await page.click('.help-btn'); }
    await walk(p.key);
  }
  if (!o.page || o.page.includes('walk')) await walkOn();
}
await browser.close();
console.log(problems.length ? `${problems.length} problem${problems.length > 1 ? 's' : ''}` : 'No problems');
process.exitCode = problems.length ? 1 : 0;
