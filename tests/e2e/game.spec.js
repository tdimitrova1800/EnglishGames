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
