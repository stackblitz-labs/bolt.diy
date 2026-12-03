import { test, expect, textStream } from './helpers/fixtures';

test.describe('Code Generation', () => {
  test('highlights streamed code after the response finishes', async ({ readyPage: page }) => {
    const code = 'function add(a, b) {\n  return a + b;\n}';
    await page.addInitScript(() => {
      localStorage.setItem('autoSelectTemplate', 'false');
    });
    await page.route('**/api/chat', (route) =>
      route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
        body: textStream(`Here is the function:\n\n\`\`\`javascript\n${code}\n\`\`\``),
      }),
    );

    await page.goto('/');
    const input = page.getByRole('textbox', { name: 'Describe what to build or change.' });
    await input.fill('Write an addition function');
    await input.press('Enter');

    const codeBlock = page.locator('pre code');
    await expect(codeBlock).toContainText('return a + b;');
    await expect(codeBlock).toContainText('function add(a, b)');
    await expect(codeBlock.locator('.line span').first()).toBeVisible();
  });
});
