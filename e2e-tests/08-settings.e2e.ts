import { expect, test } from './helpers/fixtures';

test('opens Settings before loading the selected tab', async ({ readyPage: page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open sidebar' }).click();

  const settingsButton = page.getByRole('button', { name: 'Settings', exact: true });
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

    const panel = page.getByRole('dialog', { name: 'Settings' });
    await expect(panel.getByRole('heading', { name: 'Settings' })).toBeVisible();
    expect(dataTabRequested).toBe(false);

    await panel.getByRole('button', { name: 'Data management Back up chats and settings or import API keys.' }).click();

    const dataPanel = page.getByRole('dialog', { name: 'Data management' });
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

for (const theme of ['light', 'dark-dracula']) {
  test(`keeps the connector API key label readable in ${theme}`, async ({ readyPage: page }) => {
    await page.addInitScript((value) => localStorage.setItem('bolt_theme', value), theme);
    await page.route('**/api/github-user', (route) => route.fulfill({ status: 401, json: {} }));
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
    await page.getByRole('button', { name: 'Open sidebar' }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('navigation').getByRole('button', { name: 'Connectors', exact: true }).click();
    await page.getByRole('switch', { name: 'Turn on GitHub' }).click();

    const dialog = page.getByRole('dialog', { name: 'Enable GitHub' });
    const label = dialog.locator('label', { hasText: 'GitHub API key' });
    await expect(label).toBeVisible();

    const contrast = await label.evaluate((element) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;

      const luminance = (color: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [red, green, blue] = Array.from(context.getImageData(0, 0, 1, 1).data).map((byte) => {
          const value = byte / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };

      const foreground = luminance(getComputedStyle(element).color);
      const background = luminance(getComputedStyle(element.closest('[role="dialog"]')!).backgroundColor);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });

    expect(contrast).toBeGreaterThanOrEqual(4.5);
  });
}

for (const dismissWith of ['close button', 'Cancel', 'Escape']) {
  test(`shows one notification when dismissing the API key dialog with ${dismissWith}`, async ({ readyPage: page }) => {
    await page.route('**/api/github-user', (route) => route.fulfill({ status: 401, json: {} }));
    await page.goto('/');
    await page.getByRole('button', { name: 'Open sidebar' }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('navigation').getByRole('button', { name: 'Connectors', exact: true }).click();

    const githubSwitch = page.getByRole('switch', { name: 'Turn on GitHub' });
    await githubSwitch.click();

    const dialog = page.getByRole('dialog', { name: 'Enable GitHub' });
    await expect(dialog.getByLabel('GitHub API key')).toHaveValue('');

    if (dismissWith === 'Escape') {
      await page.keyboard.press('Escape');
    } else if (dismissWith === 'Cancel') {
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    } else {
      await dialog.locator('button:has([class~="i-ph:x"])').click();
    }

    await expect(dialog).toBeHidden();
    await expect(githubSwitch).not.toBeChecked();
    await expect(page.getByText('GitHub remains off until a valid API key is entered.', { exact: true })).toHaveCount(
      1,
    );
  });
}
