import { expect, test } from './helpers/fixtures';

test('opens the control panel before loading the selected tab', async ({ readyPage: page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open sidebar' }).click();

  const settingsButton = page.getByRole('button', { name: 'Preferences', exact: true });
  await expect(settingsButton).toBeVisible();

  const { promise: tabCanLoad, resolve: releaseTab } = Promise.withResolvers<void>();
  let dataTabRequested = false;

  // The overview must already be available when the sidebar button becomes usable.
  await page.route(/\/ControlPanel(?:\.tsx|-[-\w]+\.js)(?:\?|$)/, async (route) => {
    await tabCanLoad;
    await route.continue();
  });

  await page.route(/\/DataTab(?:\.tsx|-[-\w]+\.js)(?:\?|$)/, async (route) => {
    dataTabRequested = true;
    await tabCanLoad;
    await route.continue();
  });

  try {
    await settingsButton.click();

    const panel = page.getByRole('dialog', { name: 'Control Panel' });
    await expect(panel.getByRole('heading', { name: 'Control Panel' })).toBeVisible();
    expect(dataTabRequested).toBe(false);

    await panel.getByRole('button', { name: 'Data Management Manage your data and storage' }).click();

    const dataPanel = page.getByRole('dialog', { name: 'Data Management' });
    await expect(dataPanel.getByRole('status')).toHaveText('Loading…');
    await expect.poll(() => dataTabRequested).toBe(true);

    releaseTab();
    await expect(dataPanel.getByRole('heading', { name: 'Chats', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dataPanel).toBeHidden();

    await page.getByRole('button', { name: 'Open sidebar' }).click();
    await settingsButton.click();
    await expect(panel).toBeVisible();
  } finally {
    releaseTab();
  }
});
