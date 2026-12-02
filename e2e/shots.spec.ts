import { expect, test, type Page } from '@playwright/test';
import { mockApi, world } from './fixtures';

// The five screens on fixtures that serve the contract (e2e/fixtures.ts): no browser container, robot or sign-in.

const frameLinks = (page: Page) => page.locator('a.fr');

test('shoot: frames are planned, shot two at a time and shown in place', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Shoot' })).toBeVisible();
  await page.getByLabel('Path', { exact: true }).fill('/map');
  await expect(page.locator('.runb[data-s="plan"] .fr')).toHaveCount(4);

  await page.getByRole('button', { name: 'Shoot 4 frames' }).click();
  // The run is read once a second: queued, running, then one shot per read.
  await expect(page.locator('.runb .stag')).toHaveText('Done', { timeout: 20_000 });
  await expect(page.locator('.runb').first().locator('a.fr')).toHaveCount(4);
  await expect(page.locator('.runb .took')).toContainText('4 frames in');
});

test('shoot: width presets, a typed width becomes a chip, a width out of range is refused', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  const widths = page.getByRole('group', { name: 'Width' });
  await expect(widths.getByRole('button', { name: /Phone/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(widths.getByRole('button', { name: /Tablet/ })).toHaveAttribute('aria-pressed', 'false');

  const other = page.getByLabel('Other width, 320 to 2560 px');
  await other.fill('3000');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('alert')).toHaveText('Width is 320 to 2560 px.');
  await expect(other).toHaveAttribute('aria-invalid', 'true');

  await other.fill('1100');
  await other.press('Enter');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(widths.getByRole('button', { name: '1100' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Shoot 6 frames' })).toBeVisible();

  await widths.getByRole('button', { name: /Tablet/ }).click();
  await widths.getByRole('button', { name: /Laptop/ }).click();
  await widths.getByRole('button', { name: /Wide/ }).click();
  await expect(page.getByText('Six widths at most.')).toBeVisible();
});

test('shoot: paths shot before fill the field in one press', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  const recent = page.getByRole('group', { name: 'Recent paths' });
  await expect(recent.getByRole('button')).toHaveText(['/map']);
  await recent.getByRole('button', { name: '/map' }).click();
  await expect(page.getByLabel('Path', { exact: true })).toHaveValue('/map');
  await expect(recent.getByRole('button')).toHaveCount(0);
  await expect(page.locator('.runb[data-s="plan"] .tgt')).toHaveText('shop /map');
});

test('shoot: the signed role is unavailable until the robot has a state for the product', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('radio', { name: 'Signed in' })).toBeDisabled();
  await expect(page.getByText('The robot account is not set up for shop yet.')).toBeVisible();

  await page.getByRole('combobox', { name: 'Product' }).click();
  await page.getByRole('option', { name: 'status' }).click();
  await expect(page.getByRole('radio', { name: 'Signed in' })).toBeEnabled();
});

test('shoot: the product list survives a scroll event that did not move it, and closes when the page moves', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 400 });
  await mockApi(page);
  await page.goto('/');
  const product = page.getByRole('combobox', { name: 'Product' });
  await expect(page.getByText('The robot account is not set up for shop yet.')).toBeVisible();

  await product.click();
  await expect(page.getByRole('option', { name: 'status' })).toBeVisible();
  // A scroll event queued before the list opened arrives after it: nothing moved, the list stays.
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
  await expect(page.getByRole('option', { name: 'status' })).toBeVisible();
  await expect(product).toHaveAttribute('aria-expanded', 'true');

  await page.evaluate(() => window.scrollBy(0, 120));
  await expect(page.getByRole('option', { name: 'status' })).toHaveCount(0);
  await expect(product).toHaveAttribute('aria-expanded', 'false');
});

test('gallery: one strip per page with its newest shots, a product from the rail, earlier shots on demand', async ({ page }) => {
  await mockApi(page);
  await page.goto('/gallery');
  await expect(page.getByRole('heading', { name: 'Gallery' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  // Six pages shot three times each: every page lies once, as its newest four variants.
  await expect(page.locator('.strip')).toHaveCount(6);
  await expect(frameLinks(page)).toHaveCount(24);
  await expect(page.locator('.strip').first().locator('a.fr').first()).toHaveAttribute('href', /\/shot\/shot-0-/);

  // The stand's shots are older than the first 60.
  await page.getByRole('button', { name: 'Show earlier' }).click();
  await expect(page.locator('.strip')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Show earlier' })).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Products' }).getByRole('link', { name: 'docs' }).click();
  await expect(page).toHaveURL(/product=docs/);
  await expect(page.locator('.strip')).toHaveCount(1);
  await expect(frameLinks(page)).toHaveCount(4);
});

test('gallery: the source filter asks the server and names the stand set', async ({ page }) => {
  const w = await mockApi(page);
  await page.goto('/gallery');
  await page.getByRole('radio', { name: 'Stand' }).click();
  await expect(page).toHaveURL(/source=stand/);
  await expect(frameLinks(page)).toHaveCount(4);
  await expect(page.locator('.strip')).toHaveCount(1);
  await expect(page.locator('.strip .edge')).toContainText('stand showcase');
  expect(w.calls.some((c) => c.startsWith('GET /api/shots?') && c.includes('source=stand'))).toBe(true);

  await page.getByRole('radio', { name: 'Live' }).click();
  await expect(page).toHaveURL(/source=live/);
  await expect(page.locator('.strip')).toHaveCount(6);
});

test('gallery: a changed shot carries a mark, "Changed" keeps the pages whose newest shots differ', async ({ page }) => {
  await mockApi(page);
  await page.goto('/gallery');
  // Three shots differ from their previous one; a fourth is below the threshold.
  await expect(page.locator('a.fr .chgm')).toHaveCount(3);
  await expect(page.getByRole('link', { name: '1440 light, shop /map, changed' })).toBeVisible();

  const only = page.getByRole('button', { name: 'Changed' });
  await only.click();
  await expect(page).toHaveURL(/changed=1/);
  await expect(only).toHaveAttribute('aria-pressed', 'true');
  // The page stays whole: its unchanged variants lie beside the changed ones.
  await expect(page.locator('.strip')).toHaveCount(2);
  await expect(frameLinks(page)).toHaveCount(8);

  await page.getByRole('navigation', { name: 'Products' }).getByRole('link', { name: 'wiki' }).click();
  await expect(page.getByText('No page here differs from its shot before.')).toBeVisible();
  await page.getByRole('button', { name: 'Show all pages' }).click();
  await expect(page).not.toHaveURL(/changed=1/);
  await expect(frameLinks(page)).toHaveCount(4);
});

test('viewer: one shot at full width, the previous beside it on demand, a pin that stays', async ({ page }) => {
  const w = await mockApi(page);
  await page.goto('/gallery');
  await frameLinks(page).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('shop');
  await expect(page.locator('.pane')).toHaveCount(1);
  await expect(page.getByText('2 console errors')).toBeVisible();
  // The audit of this shot beside the picture, its findings on demand.
  const audit = page.getByRole('region', { name: 'Audit' });
  await expect(audit).toContainText('3 serious or critical');
  await expect(audit).toContainText('2 of 8 not immutable');
  await page.getByText('Findings').click();
  await expect(audit.getByText('image-alt')).toBeVisible();

  await page.getByRole('radio', { name: 'Side by side' }).click();
  await expect(page.getByRole('heading', { name: 'Previous' })).toBeVisible();
  await expect(page.locator('.pane')).toHaveCount(2);
  // The choice is kept for the next shot.
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Side by side' })).toBeChecked();

  await page.getByRole('button', { name: 'Pin' }).click();
  await expect(page.getByRole('button', { name: 'Pinned' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => w.calls.some((c) => /^POST \/api\/shots\/.+\/pin$/.test(c))).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Pinned' })).toBeVisible();
});

test('viewer: the page in its other variants, its history by menu and by arrow keys', async ({ page }) => {
  await mockApi(page);
  await page.goto('/shot/shot-0-0');
  const variants = page.getByRole('navigation', { name: 'Variants' }).getByRole('link');
  await expect(variants).toHaveText([/1440\s*light/, /390\s*light/, /1440\s*dark/, /390\s*dark/]);
  await expect(variants.first()).toHaveAttribute('aria-current', 'true');
  // Variants of the same run, not the newest of another.
  await variants.nth(2).click();
  await expect(page).toHaveURL(/\/shot\/shot-0-2$/);
  await expect(variants.nth(2)).toHaveAttribute('aria-current', 'true');

  await page.goto('/shot/shot-0-0');
  await expect(page.getByRole('button', { name: 'History' })).toContainText('3 of 3');
  await expect(page.getByRole('button', { name: 'Newer shot' })).toBeDisabled();
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/\/shot\/shot-6-0$/);
  await expect(page.getByRole('button', { name: 'History' })).toContainText('2 of 3');
  await expect(variants.nth(1)).toHaveAttribute('href', '/shot/shot-6-1');
  await page.getByRole('button', { name: 'Older shot' }).click();
  await expect(page).toHaveURL(/\/shot\/shot-12-0$/);
  await expect(page.getByRole('button', { name: 'Older shot' })).toBeDisabled();

  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(3);
  await page.getByRole('menuitemradio').first().click();
  await expect(page).toHaveURL(/\/shot\/shot-0-0$/);
});

test('viewer: Slider lays the previous shot over the new one, Difference draws the diff image', async ({ page }) => {
  const w = await mockApi(page);
  await page.goto('/shot/shot-0-0');
  await expect(page.locator('.vbar .tags')).toContainText('3.4% changed');

  await page.getByRole('radio', { name: 'Slider' }).click();
  const split = page.getByRole('slider', { name: 'Split between the previous and the new shot' });
  await expect(page.getByRole('img', { name: 'The previous shot' })).toHaveAttribute('src', '/api/shots/shot-6-0/file');
  await split.focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.split')).toHaveAttribute('style', /--x:\s*0%/);

  await page.getByRole('radio', { name: 'Difference' }).click();
  const diff = page.getByRole('img', { name: 'Difference from the previous shot' });
  await expect(diff).toBeVisible();
  await expect(diff).toHaveAttribute('src', '/api/shots/shot-0-0/diff');
  await expect(page.locator('.pane[data-k="diff"] a.big[data-loaded]')).toHaveCount(1);
  expect(w.calls).toContain('GET /api/shots/shot-0-0/diff');

  await page.getByRole('radio', { name: 'Single' }).click();
  await expect(diff).toHaveCount(0);

  // The same picture as before: no share to show.
  await page.goto('/shot/shot-0-2');
  await expect(page.locator('.vbar .tags')).toContainText('unchanged');

  // The first shot of a variant has nothing to compare with: no mode at all.
  await page.goto('/shot/shot-17-0');
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.locator('.vbar .tags')).not.toContainText('changed');
});

test('viewer: Shoot again runs the whole page and opens its new shot', async ({ page }) => {
  const w = await mockApi(page);
  await page.goto('/shot/shot-0-2');
  await page.getByRole('button', { name: 'Shoot again' }).click();
  await expect(page.getByRole('button', { name: 'Shooting' })).toBeDisabled();
  await expect(page).toHaveURL(/\/shot\/new-\d+$/, { timeout: 30_000 });
  await expect(page.getByRole('navigation', { name: 'Variants' }).getByRole('link', { name: /1440\s*dark/ })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: 'History' })).toContainText('4 of 4');
  const asked = w.runs[0]!.request;
  expect([asked.product, asked.path, [...(asked.themes ?? [])].sort(), [...(asked.widths ?? [])].sort()]).toEqual(['shop', '/map', ['dark', 'light'], [1440, 390]]);
});

test('viewer: on a phone the compare switch has no pair, nothing scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await page.goto('/shot/shot-0-0');
  await expect(page.getByRole('radio')).toHaveText(['Single', 'Slider', 'Difference']);
  await page.getByRole('radio', { name: 'Difference' }).click();
  await expect(page.getByRole('img', { name: 'Difference from the previous shot' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('viewer: delete asks first, then returns to the gallery', async ({ page }) => {
  const w = await mockApi(page);
  const before = w.shots.length;
  await page.goto('/gallery');
  await frameLinks(page).first().click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete shot' }).click();
  await expect(page.getByRole('heading', { name: 'Gallery' })).toBeVisible();
  expect(w.shots.length).toBe(before - 1);
});

test('sets: the list, a set as strips by page, a re-shoot that develops in place', async ({ page }) => {
  const w = await mockApi(page);
  await page.goto('/sets');
  await expect(page.getByRole('heading', { name: 'Sets' })).toBeVisible();
  await expect(page.locator('.srow')).toHaveCount(2);
  await expect(page.locator('.srow', { hasText: 'shop-showcase' })).toContainText('2 pages');
  await expect(page.locator('.srow', { hasText: 'landing' })).toContainText('Not shot yet');

  await page.getByRole('link', { name: 'shop-showcase' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('shop-showcase');
  const strips = page.locator('.strip');
  await expect(strips).toHaveCount(2);
  await expect(strips.nth(0).locator('a.fr')).toHaveCount(4);
  // A page of the set that was never shot lies as empty frames.
  await expect(strips.nth(1).locator('.fr[data-s="missing"]')).toHaveCount(4);

  await page.getByRole('button', { name: 'Re-shoot' }).click();
  await expect(page.locator('.vbar .print')).toContainText('of 8');
  await expect(page.getByRole('button', { name: 'Shooting' })).toBeDisabled();
  await expect(strips.nth(1).locator('a.fr')).toHaveCount(4, { timeout: 30_000 });
  await expect(page.locator('.vbar .print')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Re-shoot' })).toBeEnabled();
  expect(w.calls).toContain('POST /api/sets/set-1/shoot');
  expect(w.shots.filter((s) => s.set === 'shop-showcase' && s.path === '/timeline')).toHaveLength(4);
});

test('sets: the editor saves pages in order, a bad or taken name is refused', async ({ page }) => {
  const w = await mockApi(page);
  await page.goto('/sets');
  await page.getByRole('link', { name: 'New set' }).click();
  await expect(page.getByRole('heading', { name: 'New set' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save set' })).toBeDisabled();

  await page.getByLabel('Name').fill('Bad Name');
  await expect(page.getByRole('alert')).toHaveText('A name is lowercase letters, digits and hyphens, 41 characters at most.');
  await page.getByLabel('Name').fill('shop-showcase');
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByLabel('Path', { exact: true }).fill('/map');
  await page.getByRole('button', { name: 'Add page' }).click();
  await page.getByRole('combobox', { name: 'Product' }).click();
  await page.getByRole('option', { name: 'docs' }).click();
  await page.getByLabel('Path', { exact: true }).fill('/week');
  await page.getByLabel('Path', { exact: true }).press('Enter');
  const pages = page.getByRole('list', { name: 'Pages' }).getByRole('listitem');
  await expect(pages).toHaveCount(2);
  await expect(page.locator('.runb[data-s="plan"]')).toHaveCount(2);
  await expect(page.locator('.lighttable .print')).toHaveText('8 frames a run');

  // A path is typed in place; one that repeats another row holds the save.
  await page.getByLabel('Name').fill('weekly');
  await page.getByLabel('Path of docs').fill('/day');
  await expect(page.getByRole('button', { name: 'Save set' })).toBeEnabled();
  await page.getByLabel('Path of docs').fill('week');
  await expect(page.getByLabel('Path of docs')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Save set' })).toBeDisabled();
  await page.getByLabel('Path of docs').fill('/week');
  await page.getByLabel('Name').fill('shop-showcase');

  await page.getByRole('button', { name: 'Move docs /week up' }).click();
  await expect(pages.first()).toContainText('docs');
  await expect(pages.first().getByRole('textbox')).toHaveValue('/week');

  await page.getByRole('button', { name: 'Save set' }).click();
  await expect(page.getByRole('alert')).toHaveText('Another set has this name.');
  await page.getByLabel('Name').fill('weekly');
  await page.getByRole('button', { name: 'Save set' }).click();
  await expect(page).toHaveURL(/\/sets\/set-new-\d+$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('weekly');
  expect(w.sets.find((s) => s.name === 'weekly')?.pages).toEqual([
    { product: 'docs', path: '/week' },
    { product: 'shop', path: '/map' },
  ]);
});

test('sets: an edit keeps what the set had, delete asks first', async ({ page }) => {
  const w = await mockApi(page);
  await page.goto('/sets/set-2');
  await page.getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByLabel('Name')).toHaveValue('landing');
  const widths = page.getByRole('group', { name: 'Width' });
  await expect(widths.getByRole('button', { name: /Desktop/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(widths.getByRole('button', { name: /Phone/ })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('switch', { name: 'Full page' })).toBeChecked();

  await widths.getByRole('button', { name: /Phone/ }).click();
  await page.getByRole('button', { name: 'Save set' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('landing');
  await expect(page.locator('.vbar .tags')).toContainText('390');
  expect(w.sets.find((s) => s.id === 'set-2')?.widths).toEqual([1440, 390]);

  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('dialog')).toContainText('Its shots stay in the gallery.');
  await page.getByRole('button', { name: 'Delete set' }).click();
  await expect(page.getByRole('heading', { name: 'Sets' })).toBeVisible();
  await expect(page.locator('.srow')).toHaveCount(1);
  expect(w.sets.map((s) => s.id)).toEqual(['set-1']);
});

test('queue: a failure says why in one line and can be shot again', async ({ page }) => {
  await mockApi(page);
  await page.goto('/queue');
  await expect(page.getByRole('heading', { name: 'Finished' })).toBeVisible();
  const row = page.locator('.qrow', { hasText: '/timeline' });
  await expect(row).toContainText('The page did not finish loading in 45 s.');
  await expect(row).toContainText('TIMEOUT');

  await row.getByRole('button', { name: 'Shoot again' }).click();
  await expect(page.getByRole('heading', { name: 'Now' })).toBeVisible();
  await expect(page.locator('.qrow', { hasText: '/timeline' })).toHaveCount(2);
});

test('member: the read-only gallery of live shots, no control it cannot use', async ({ page }) => {
  const w = world();
  w.level = 'member';
  await mockApi(page, w);
  await page.goto('/');
  await expect(page).toHaveURL(/\/gallery$/);
  await expect(page.getByRole('heading', { name: 'Gallery' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link')).toHaveText(['Gallery']);
  await expect(page.getByRole('radio', { name: 'Stand' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Changed' })).toBeVisible();
  // Six live pages; the stand's is not for a member.
  await page.getByRole('button', { name: 'Show earlier' }).click();
  await expect(page.locator('.strip')).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Show earlier' })).toHaveCount(0);

  for (const path of ['/sets', '/sets/set-1', '/queue']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/gallery$/);
  }

  await frameLinks(page).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('shop');
  await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pin/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Shoot again' })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Difference' }).click();
  await expect(page.getByRole('img', { name: 'Difference from the previous shot' })).toBeVisible();
  // The app asked the server for nothing a member is refused.
  expect(w.refused).toEqual([]);
});

test('empty and failed states', async ({ page }) => {
  const w = world();
  w.shots = [];
  w.runs = [];
  w.sets = [];
  await mockApi(page, w);
  await page.goto('/gallery');
  await expect(page.getByText('Shots you take appear here.')).toBeVisible();
  await page.goto('/queue');
  await expect(page.getByText('Runs you start appear here.')).toBeVisible();
  await page.goto('/shot/none');
  await expect(page.getByRole('alert')).toHaveText(/This shot no longer exists\./);
  await page.goto('/sets');
  await expect(page.getByText('Save the pages you shoot together as a set.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'New set' })).toBeVisible();
  await page.goto('/sets/none');
  await expect(page.getByRole('alert')).toHaveText(/This set no longer exists\./);
});

for (const theme of ['light', 'dark'] as const)
  test(`390 px, ${theme}: no screen scrolls sideways`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((t) => localStorage.setItem('shots.theme', t), theme);
    await mockApi(page);
    for (const path of ['/', '/gallery', '/shot/shot-0-2', '/queue', '/sets', '/sets/set-1', '/sets/set-1/edit']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      // The audited shot shows its audit in both themes.
      if (path.startsWith('/shot/')) await expect(page.getByRole('region', { name: 'Audit' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} overflows`).toBeLessThanOrEqual(0);
    }
  });
