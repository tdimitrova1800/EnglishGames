// Shared steps for the end-to-end tests.
import { expect } from '@playwright/test';

export const GAME = '/games/hero-flight/';

export async function setup(page) {
  await page.addInitScript(() => { window.EG_DB = 'demo'; window.EG_TIME_SCALE = 8; window.EG_DEMO_MIN_GAP = 0; });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
}
export async function noErrors(page) { expect(page.errors, 'no JavaScript errors').toEqual([]); }

export async function login(page, nick = 'Demo', code = 'tiger-1234') {
  await page.goto(GAME);
  await page.fill('#nick', nick);
  await page.fill('#code', code);
  await page.click('#bIn');
}

// Plays the open level to the end with the right answers (optionally one wrong gate first).
export async function playLevel(page, { wrongFirstGate = false } = {}) {
  let wrongDone = !wrongFirstGate;
  for (let step = 0; step < 400; step++) {
    if (await page.locator('#resStars').count()) return;
    // 1. match pairs
    if (await page.locator('.mt[data-s="L"]:not(.done)').count()) {
      const j = await page.locator('.mt[data-s="L"]:not(.done)').first().getAttribute('data-j');
      await page.click(`.mt[data-s="L"][data-j="${j}"]`);
      await page.click(`.mt[data-s="R"][data-j="${j}"]`);
      continue;
    }
    // 2. flight: steer to the right gate
    if (await page.locator('#cv').count()) {
      if (await page.locator('#mgo').isVisible().catch(() => false)) { await page.click('#mgo'); continue; }
      const steered = await page.evaluate(wrong => { const F = window.EG_TEST_HOOK.F; if (!F || !F.gate) return false;
        const c = F.gate.cells.find(x => wrong ? !x.ok && !x.wall : x.ok); if (c) F.lane = c.lane; return true; }, !wrongDone);
      if (steered && !wrongDone) { await page.waitForSelector('#mgo', { timeout: 20000 }); wrongDone = true; }
      await page.waitForTimeout(60);
      continue;
    }
    // 3. super shot: build the sentence word by word
    if (await page.locator('.toks .tok').count() && await page.locator('#bc').isEnabled() && !(await page.locator('#bn').count())) {
      const sentence = await page.evaluate(() => { const R = window.EG_TEST_HOOK.R; const h = document.querySelector('h2').textContent.match(/(\d+)\//); return R.order[+h[1] - 1].s; });
      for (const w of sentence.split(' ')) await page.locator('.toks .tok:not(.used)', { hasText: new RegExp('^' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }).first().click();
      await page.click('#bc');
      continue;
    }
    if (await page.locator('#bn').count()) { await page.click('#bn'); continue; }
    // 4. penalties: shoot at the right corner
    if (await page.locator('.corner[data-ok="1"]').count() && !(await page.locator('#modal').count())) {
      await page.locator('.corner[data-ok="1"]').first().click();
      await page.waitForTimeout(1700);
      continue;
    }
    await page.waitForTimeout(100);
  }
  throw new Error('level did not finish');
}

