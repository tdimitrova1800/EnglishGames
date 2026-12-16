// Christmas theme: on by date (1 Dec – 6 Jan), off the rest of the year, and switchable by ?theme=.
import { test, expect } from '@playwright/test';

import { GAME, setup, noErrors, login } from './helpers.js';

test.beforeEach(async ({ page }) => setup(page));
test.afterEach(async ({ page }) => noErrors(page));
const onDate = (page, d) => page.addInitScript(d => { window.EG_DATE = d; }, d);

test('in December: snow, lights, greeting and presents instead of coins', async ({ page }) => {
  await onDate(page, '2026-12-20');
  await page.goto(GAME);
  await expect(page.locator('body')).toHaveClass(/season-xmas/);
  await expect(page.locator('#greet')).toContainText('Merry Christmas');
  await expect(page.locator('.garland')).toHaveCount(1);
  expect(await page.locator('.snow i').count()).toBeGreaterThan(20);
  await page.fill('#nick', 'Demo'); await page.fill('#code', 'tiger-1234'); await page.click('#bIn');
  await expect(page.locator('.hud')).toContainText('🎁');
  await expect(page.locator('.hud')).not.toContainText('🪙');
});

test('6 January is still Christmas, the new year wraps correctly', async ({ page }) => {
  await onDate(page, '2027-01-06');
  await page.goto(GAME);
  await expect(page.locator('body')).toHaveClass(/season-xmas/);
});

test('the rest of the year: no Christmas, coins are coins', async ({ page }) => {
  await onDate(page, '2027-03-10');
  await login(page);
  await expect(page.locator('body')).not.toHaveClass(/season-xmas/);
  await expect(page.locator('.snow')).toHaveCount(0);
  await expect(page.locator('.hud img.ico')).toHaveCount(1);       // the Kenney coin, not a present
  await expect(page.locator('.hud')).not.toContainText('🎁');
});

test('?theme=none turns Christmas off, ?theme=xmas turns it on', async ({ page }) => {
  await onDate(page, '2026-12-20');
  await page.goto(GAME + '?theme=none');
  await expect(page.locator('body')).not.toHaveClass(/season-xmas/);
  await page.goto(GAME + '?theme=xmas');
  await expect(page.locator('body')).toHaveClass(/season-xmas/);
});

test('Christmas colours never hint the answer: all penalty answers look the same', async ({ page }) => {
  await onDate(page, '2026-12-20');
  await login(page);
  await page.click('.lvl[data-i="0"]'); await page.click('#bGo');
  for (let k = 0; k < 40 && !(await page.locator('#pen').count()); k++) {
    await page.locator('[data-nav="1"]').first().click();
    await page.waitForTimeout(50);
  }
  const colours = await page.locator('.popt').evaluateAll(bs => bs.map(b => getComputedStyle(b).borderTopColor));
  expect(new Set(colours).size).toBe(1);
  // the garland does not cover the question panel
  const g = await page.locator('.garland').boundingBox(), top = await page.locator('.ptop').boundingBox();
  expect(top.y).toBeGreaterThanOrEqual(g.y + g.height - 2);
});
