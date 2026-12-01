import { test, expect, textStream } from './helpers/fixtures';

test('sends a structured chat message and displays the streamed assistant reply', async ({ readyPage: page }) => {
  await page.addInitScript(() => {
    if (window === window.top) {
      localStorage.setItem('autoSelectTemplate', 'false');
    }
  });
  let requestBody: any;
  await page.route('**/api/chat', async (route) => {
    requestBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
      body: textStream('E2E assistant response'),
    });
  });
  await page.goto('/');
  const input = page.locator('textarea').first();
  await input.fill('Say hello from the test');
  await input.press('Enter');
  await expect(page.getByText('E2E assistant response', { exact: true })).toBeVisible({ timeout: 30000 });
  expect(
    requestBody.messages.some(
      (message: any) =>
        message.role === 'user' &&
        message.parts?.some((part: any) => part.type === 'text' && part.text.includes('Say hello from the test')),
    ),
  ).toBe(true);
});

test('lists and reopens a newly generated chat in a newer history database', async ({ readyPage: page }) => {
  const prompt = 'Make a simple landing page';
  const reply = 'The new landing page is ready.';
  await page.addInitScript(() => {
    localStorage.setItem('autoSelectTemplate', 'false');

    const request = indexedDB.open('boltHistory', 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      const chats = db.createObjectStore('chats', { keyPath: 'id' });
      chats.createIndex('id', 'id', { unique: true });
      chats.createIndex('urlId', 'urlId', { unique: true });
      db.createObjectStore('snapshots', { keyPath: 'chatId' });
    };
    request.onsuccess = () => request.result.close();
  });
  await page.route('**/api/chat', (route) =>
    route.fulfill({
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
      body: textStream(reply),
    }),
  );

  await page.goto('/');
  await page.getByRole('button', { name: prompt }).click();
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  const chatUrl = page.url();

  await page.mouse.move(1, 120);
  await page.getByRole('link', { name: 'Start new chat' }).click();
  await expect(page.getByRole('button', { name: prompt })).toBeEnabled();
  await page.getByRole('button', { name: 'Open sidebar' }).click();
  await page.getByRole('link', { name: prompt, exact: true }).click();

  await expect(page).toHaveURL(chatUrl);
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
  await expect(page.locator('p').filter({ hasText: prompt })).toBeVisible();
  await page.reload();
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
});

test('shows the saved transcript when opening and reloading a chat with a project snapshot', async ({
  readyPage: page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Agent' })).toBeVisible();

  await page.route(/\/chat\/[^/]+\.data(?:\?|$)/, (route) => route.abort());

  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('boltHistory', 2);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction(['chats', 'snapshots'], 'readwrite');
          transaction.objectStore('chats').put({
            id: '1',
            urlId: 'saved-project',
            description: 'Saved project',
            timestamp: new Date().toISOString(),
            messages: [
              { id: 'saved-prompt', role: 'user', content: 'Original saved prompt' },
              {
                id: 'saved-reply',
                role: 'assistant',
                content:
                  'Original saved reply\n<boltArtifact id="old-project" title="Old project">' +
                  '<boltAction type="file" filePath="obsolete.txt">old file</boltAction></boltArtifact>',
              },
              { id: 'later-prompt', role: 'user', parts: [{ type: 'text', text: 'Follow-up saved prompt' }] },
            ],
          });
          transaction.objectStore('chats').put({
            id: '2',
            timestamp: new Date().toISOString(),
            messages: [
              { id: 'older-prompt', role: 'user', content: 'Build my saved portfolio' },
              { id: 'older-reply', role: 'assistant', content: 'This older conversation was saved.' },
            ],
          });
          transaction.objectStore('snapshots').put({
            chatId: '1',
            snapshot: {
              chatIndex: 'saved-reply',
              files: { '/home/project/saved.txt': { type: 'file', content: 'snapshot file', isBinary: false } },
            },
          });
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
  );

  const { promise: workbenchCanLoad, resolve: releaseWorkbench } = Promise.withResolvers<void>();
  await page.route(/\/Workbench\.client(?:\.tsx|-[-\w]+\.js)(?:\?|$)/, async (route) => {
    await workbenchCanLoad;
    await route.continue();
  });

  try {
    await page.mouse.move(1, 120);
    await page.getByRole('link', { name: 'Saved project' }).click();
    await expect(page).toHaveURL(/\/chat\/saved-project$/);

    for (const text of ['Original saved prompt', 'Original saved reply', 'Follow-up saved prompt']) {
      await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
    }
  } finally {
    releaseWorkbench();
  }

  await expect(page.getByText('saved.txt', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('obsolete.txt', { exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('Original saved prompt', { exact: true })).toBeVisible();
  await expect(page.getByText('Original saved reply', { exact: true })).toBeVisible();
  await expect(page.getByText('Follow-up saved prompt', { exact: true })).toBeVisible();
  await expect(page.getByText('saved.txt', { exact: true }).first()).toBeVisible();

  await page.route('**/api/chat', (route) =>
    route.fulfill({
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
      body: textStream('Native agent response'),
    }),
  );
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await page.getByRole('menuitem', { name: /Agent Plans/ }).click();
  const composer = page.locator('textarea').first();
  await composer.fill('Explain this project');

  const outgoingRequest = page.waitForRequest((request) => request.url().endsWith('/api/chat'));
  await composer.press('Enter');
  const requestBody = (await outgoingRequest).postDataJSON();
  expect(requestBody).toMatchObject({ chatMode: 'build', agentMode: true });
  expect(requestBody.files).toEqual({});
  await expect(page.getByText('Native agent response', { exact: true })).toBeVisible();

  await page.mouse.move(1, 120);
  await page.getByRole('link', { name: 'Build my saved portfolio', exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/2$/);
  await expect(page.getByText('This older conversation was saved.', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Open workbench', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Files', exact: true })).toBeVisible();
});
