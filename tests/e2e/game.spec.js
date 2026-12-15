// Plays Hero Flight like a student would, in demo mode (no real database),
// on tablet, phone and desktop sizes. Fails on any JavaScript error.
import { test, expect } from '@playwright/test';

import { GAME, setup, noErrors, login, playLevel } from './helpers.js';

test.beforeEach(async ({ page }) => setup(page));
test.afterEach(async ({ page }) => noErrors(page));

test('wrong code is refused, right code opens the map with all 10 levels', async ({ page }) => {
  await login(page, 'Demo', 'tiger-0000');
  await expect(page.locator('#err')).toContainText('Грешен ник или код');
  await page.fill('#code', 'tiger-1234');
  await page.click('#bIn');
  await expect(page.locator('.lvl')).toHaveCount(10);
  await expect(page.locator('#homeBtn')).toBeHidden();
  await expect(page.getByText('Демо режим')).toHaveCount(0); // shown only on the login screen
});

test('every level can be opened without finishing the previous one', async ({ page }) => {
  await login(page);
  await page.click('.lvl[data-i="9"]');
  await expect(page.locator('#bGo')).toBeVisible();
  await expect(page.locator('h2')).toContainText('Glitch HQ');
});

test('the first villain is not a clown', async ({ page }) => {
  await login(page);
  await expect(page.locator('.lvl[data-i="0"] .vil')).not.toHaveText('🤡');
});

test('a full level: stars are saved and survive a reload', async ({ page }) => {
  await login(page);
  await page.click('.lvl[data-i="0"]');
  await page.click('#bGo');
  await playLevel(page);
  await expect(page.locator('#savedOk')).toBeVisible();
  await expect(page.locator('#resStars')).toHaveText('★★★');
  await page.reload();
  await expect(page.locator('.lvl[data-i="0"] .st')).toHaveText('★★★');
  // leaderboard shows the player
  await page.click('#bBoard');
  await expect(page.locator('tr.me')).toContainText('Demo');
});

test('home button: first tap asks, second tap leaves the level', async ({ page }) => {
  await login(page);
  await page.click('.lvl[data-i="1"]');
  await page.click('#bGo');
  await expect(page.locator('#homeBtn')).toBeVisible();
  await page.click('#homeBtn');
  await expect(page.locator('#homeBtn')).toContainText('натисни пак');
  await page.click('#homeBtn');
  await expect(page.locator('.lvl')).toHaveCount(10);
});

test('shop: coins from a level buy an item, which stays equipped', async ({ page }) => {
  await login(page);
  await page.click('.lvl[data-i="0"]');
  await page.click('#bGo');
  await playLevel(page);
  await page.click('#bMap');
  await page.click('#bShop');
  await page.click('[data-buy="trail_fire"]');
  await expect(page.locator('[data-eq="trail_fire"]')).toContainText('ИЗБРАН');
  await page.reload();
  await page.click('#bShop');
  await expect(page.locator('[data-eq="trail_fire"]')).toContainText('ИЗБРАН');
});

test('skip and back: move between questions and answer again', async ({ page }) => {
  await login(page);
  await page.click('.lvl[data-i="0"]'); await page.click('#bGo');
  await expect(page.locator('#stepNo')).toHaveText(/^1\//);
  await page.click('[data-nav="1"]');                       // skip the matching task
  await expect(page.locator('#stepNo')).toHaveText(/^2\//);
  await expect(page.locator('#cv')).toBeVisible();          // now flying
  await page.click('#qpanel [data-nav="-1"]');               // back to the matching task
  await expect(page.locator('#stepNo')).toHaveText(/^1\//);
  await expect(page.locator('.mt').first()).toBeVisible();
  // skip everything to the end: the game reminds about the skipped questions
  for (let k = 0; k < 40 && !(await page.locator('#skipped').count()); k++) {
    await page.locator('[data-nav="1"]').first().click();
    await page.waitForTimeout(50);
  }
  await expect(page.locator('#skipped')).toContainText('пропуснати');
  await page.click('#bOpen');
  await expect(page.locator('#stepNo')).toHaveText(/^1\//);
});

test('translation: questions and answers show Bulgarian under English', async ({ page }) => {
  await login(page);
  await page.click('.lvl[data-i="0"]');
  await page.click('[data-tr]');                            // turn translation on in the intro
  await expect(page.locator('.tr').first()).toBeVisible();
  await page.click('#bGo');
  await expect(page.locator('.mt .tr').first()).toBeVisible();   // match pairs are translated
  await page.click('[data-nav="1"]');
  await expect(page.locator('#qt .tr')).toBeVisible();     // flight question is translated
  await page.click('#qpanel [data-tr]');                     // and it can be switched off
  await expect(page.locator('#qt .tr')).toHaveCount(0);
});

test('penalties: goal on top, hero and ball under it, answers at the bottom', async ({ page }) => {
  await login(page);
  await page.click('.lvl[data-i="0"]'); await page.click('#bGo');
  for (let k = 0; k < 40 && !(await page.locator('#pen').count()); k++) {
    await page.locator('[data-nav="1"]').first().click();
    await page.waitForTimeout(50);
  }
  const goal = await page.locator('#goalbox').boundingBox();
  const hero = await page.locator('#shooter').boundingBox();
  const opt = await page.locator('.popt').first().boundingBox();
  expect(hero.y).toBeGreaterThan(goal.y + goal.height - 5);
  expect(opt.y).toBeGreaterThan(hero.y + hero.height - 5);
  expect(opt.y + opt.height).toBeLessThanOrEqual(page.viewportSize().height);
  await expect(page.locator('.popt .spk').first()).toBeVisible();  // every answer can be read aloud
  await page.locator('.popt[data-ok="1"]').first().click();
  await expect(page.locator('#penBig')).toHaveText('GOAL!');
});
