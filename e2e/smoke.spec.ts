import { expect, test, type Page } from '@playwright/test';

// Token sign-in on a running build: the form's states, the app, account with devices and people, sign-out.
// ADMIN_TOKEN is the stand's token (e2e/run.sh). SHOTS_DIR, when set, receives the sign-in screen in both themes at
// 390 and 1440 for a design look.

const TOKEN = process.env.ADMIN_TOKEN ?? '';

async function me(page: Page) {
  return (await (await page.request.get('/api/account/me')).json()) as { user: { email: string; level: string } | null; auth: { mode: string } };
}

async function signIn(page: Page, token = TOKEN) {
  await page.goto('/');
  await page.getByLabel('Admin token').fill(token);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('the right token: Shoot as owner → account with devices and people → sign-out', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Shoot' })).toBeVisible();
  expect(await me(page)).toMatchObject({ user: { level: 'owner' }, auth: { mode: 'token' } });
  await page.getByRole('banner').getByRole('link', { name: 'Account' }).click();
  await expect(page.getByRole('heading', { name: 'My devices' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();

  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page.getByLabel('Admin token')).toBeVisible();
  expect((await me(page)).user).toBeNull();
});

test('a wrong token says so and stays on the form', async ({ page }) => {
  await signIn(page, 'w'.repeat(40));
  await expect(page.getByText('That token is not right.')).toBeVisible();
  await expect(page.getByLabel('Admin token')).toBeVisible();
  expect((await me(page)).user).toBeNull();
});

test('the API answers 401 without a session', async ({ page }) => {
  for (const path of ['/api/shots', '/api/runs', '/api/products', '/api/sets']) expect((await page.request.get(path)).status()).toBe(401);
  expect((await page.request.get('/api/admin/people')).status()).toBe(401);
});

test('sign-in screen for a design look', async ({ page }) => {
  const dir = process.env.SHOTS_DIR;
  test.skip(!dir, 'SHOTS_DIR not set'); // skip-ok: screenshots for the README and a design look, taken on demand
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      await page.addInitScript((t) => localStorage.setItem('shots.theme', t), theme);
      await page.goto('/');
      await expect(page.getByLabel('Admin token')).toBeVisible();
      await page.screenshot({ path: `${dir}/sign-in-${theme}-${width}.png` });
      await page.getByLabel('Admin token').fill('w'.repeat(40));
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByText('That token is not right.')).toBeVisible();
      await page.screenshot({ path: `${dir}/sign-in-wrong-${theme}-${width}.png` });
    }
  }
});
