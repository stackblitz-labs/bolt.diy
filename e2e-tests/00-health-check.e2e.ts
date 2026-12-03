import { test, expect } from './helpers/fixtures';

/**
 * E2E Test Suite 0: Health Check
 * Quick smoke tests to verify app is working before running full suite
 */

test.describe('Health Check', () => {
  test('renders the landing shell before JavaScript runs', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });

    try {
      const page = await context.newPage();
      await page.goto(process.env.E2E_BASE_URL || 'http://localhost:5173');
      await expect(page.getByRole('heading', { name: 'Build web apps with AI' })).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Describe what to build or change.' })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Make a Pomodoro timer' })).toBeDisabled();
    } finally {
      await context.close();
    }
  });

  test('app loads successfully', async ({ readyPage: page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Bolt/i);
  });

  test('opens first-run setup for a fresh browser', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('dialog', { name: 'Set up Bolt' })).toBeVisible();
  });

  test('no console errors on load', async ({ readyPage: page }) => {
    const errors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });

    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
    await page.waitForSelector('textarea', { timeout: 10000 });

    // Filter out known benign errors
    // Keep auth/storage errors visible - they may indicate real issues
    const criticalErrors = errors.filter(
      (err) => !err.includes('favicon') && !err.includes('No baseUrl found in request context'),
    );

    expect(criticalErrors.length).toBe(0);
  });

  test('main UI elements are present', async ({ readyPage: page }) => {
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
    await page.waitForSelector('textarea', { timeout: 10000 });

    // Check for key elements
    await expect(page.locator('textarea')).toBeVisible();
    await expect(page.locator('button[title*="Model"], [class*="ModelSelector"]').first()).toBeVisible();
  });
});
