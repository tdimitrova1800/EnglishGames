// Teacher panel in demo mode: create a student, the student logs in with the code,
// a new code replaces the old one, delete needs two taps.
import { test, expect } from '@playwright/test';

import { setup, noErrors, login, playLevel } from './helpers.js';

test.beforeEach(async ({ page }) => setup(page));
test.afterEach(async ({ page }) => noErrors(page));

async function teacherLogin(page) {
  await page.goto('/teacher/');
  await page.fill('#email', 'teacher@demo.local');
  await page.fill('#pw', 'demo-pass');
  await page.click('#bIn');
  await expect(page.locator('#bAdd')).toBeVisible();
}

test('a student cannot open the teacher panel', async ({ page }) => {
  await page.goto('/teacher/');
  await page.fill('#email', 'teacher@demo.local');
  await page.fill('#pw', 'wrong');
  await page.click('#bIn');
  await expect(page.locator('#err')).toContainText('Грешен');
});

test('create a student, log in with the code, reset the code, delete', async ({ page }) => {
  await teacherLogin(page);
  await page.fill('#nick', 'Niki');
  await page.click('#bAdd');
  await expect(page.locator('#newCode')).toBeVisible();
  const code = await page.locator('#cCode').textContent();
  expect(code).toMatch(/^[a-z]+-\d{4}$/);

  // same nick again is refused
  await page.fill('#nick', 'niki');
  await page.click('#bAdd');
  await expect(page.locator('#addErr')).toContainText('зает');

  // student logs in with the code
  await page.click('#bOut');
  await page.goto('/games/hero-flight/');
  await page.fill('#nick', 'Niki'); await page.fill('#code', code); await page.click('#bIn');
  await expect(page.locator('.lvl')).toHaveCount(10);
  await page.click('#bOut');

  // teacher gives a new code: the old one stops working
  await teacherLogin(page);
  const card = page.locator('.student', { hasText: 'Niki' });
  await card.locator('[data-reset]').click();
  const code2 = await page.locator('#cCode').textContent();
  expect(code2).not.toBe(code);
  await page.click('#bOut');
  await page.goto('/games/hero-flight/');
  await page.fill('#nick', 'Niki'); await page.fill('#code', code); await page.click('#bIn');
  await expect(page.locator('#err')).toContainText('Грешен');

  // delete needs a second tap
  await teacherLogin(page);
  const del = page.locator('.student', { hasText: 'Niki' }).locator('[data-del]');
  await del.click();
  await expect(del).toContainText('Натисни пак');
  await del.click();
  await expect(page.locator('.student', { hasText: 'Niki' })).toHaveCount(0);
});

test('teacher sees results and the most missed questions', async ({ page }) => {
  await login(page);
  await page.click('.lvl[data-i="0"]'); await page.click('#bGo');
  await playLevel(page, { wrongFirstGate: true });
  await expect(page.locator('#savedOk')).toBeVisible();
  await page.click('#bMap'); await page.click('#bOut');
  await teacherLogin(page);
  const card = page.locator('.student', { hasText: 'Demo' });
  await expect(card.locator('.st').first()).toContainText('★');
  await expect(card.locator('ol li')).toHaveCount(1);
});

test('teacher changes her password: old one stops working, new one works', async ({ page }) => {
  await teacherLogin(page);
  await page.click('#bPw');
  await page.fill('#pwOld', 'wrong-password');
  await page.fill('#pwNew', 'a-new-long-password');
  await page.fill('#pwNew2', 'a-new-long-password');
  await page.click('#pwSave');
  await expect(page.locator('#pwErr')).toContainText('грешна');
  await page.fill('#pwOld', 'demo-pass');
  await page.fill('#pwNew2', 'something-else-123');
  await page.click('#pwSave');
  await expect(page.locator('#pwErr')).toContainText('не съвпадат');
  await page.fill('#pwNew', 'short');
  await page.click('#pwSave');
  await expect(page.locator('#pwErr')).toContainText('12 знака');
  await page.fill('#pwNew', 'a-new-long-password');
  await page.fill('#pwNew2', 'a-new-long-password');
  await page.click('#pwSave');
  await expect(page.locator('#pwDone')).toBeVisible();
  await page.click('#pwOk');
  await page.click('#bOut');
  await page.fill('#email', 'teacher@demo.local'); await page.fill('#pw', 'demo-pass'); await page.click('#bIn');
  await expect(page.locator('#err')).toContainText('Грешен');
  await page.fill('#pw', 'a-new-long-password'); await page.click('#bIn');
  await expect(page.locator('#bAdd')).toBeVisible();
});

test('Unit 3 is imported once as the first material', async ({ page }) => {
  await teacherLogin(page);
  await expect(page.locator('#materials li')).toHaveCount(1);
  await expect(page.locator('#materials li')).toContainText('Unit 3');
  await expect(page.locator('#materials li')).toContainText('116 въпроса');
  await page.reload();
  await expect(page.locator('#materials li')).toHaveCount(1);   // not imported twice
});
