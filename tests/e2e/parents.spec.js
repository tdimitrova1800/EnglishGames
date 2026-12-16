// The note for parents: linked from the game login and the start page, says what is and is not kept.
import { test, expect } from '@playwright/test';

import { GAME, setup, noErrors } from './helpers.js';

test.beforeEach(async ({ page }) => setup(page));
test.afterEach(async ({ page }) => noErrors(page));

test('parents can open the note from the game login and read what is kept', async ({ page }) => {
  await page.goto(GAME);
  await page.click('#parentsLink');
  await expect(page.locator('h1')).toContainText('РОДИТЕЛИТЕ');
  await expect(page.getByText('Какво пазим')).toBeVisible();
  await expect(page.getByText('Какво НЕ пазим')).toBeVisible();
  await expect(page.getByText('12 месеца')).toBeVisible();
  await page.goto('/');
  await expect(page.locator('a[href="parents/"]')).toBeVisible();
});
