import { expect, test } from '../fixtures';

test('Popup reads the current tab and saves its title and full URL to the new tab page', async ({
  newTab,
  context,
  background,
}) => {
  const url = 'https://paper.example.test/Api?tag=One#Intro';
  const title = 'Reference manual';
  const lookups: string[] = [];
  await context.route('https://paper.example.test/**', (route) => {
    if (route.request().resourceType() === 'fetch') lookups.push(route.request().url());
    return route.request().url().endsWith('/mark.svg')
      ? route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#369"/></svg>',
        })
      : route.fulfill({
          contentType: 'text/html',
          body: `<title>${title}</title><link rel="icon" href="/mark.svg">`,
        });
  });
  const current = await context.newPage();
  await current.goto(url);
  const popup = await context.newPage();
  // The action popup reads the active website tab even though its own document is open.
  await current.bringToFront();
  await popup.goto(new URL('popup.html', background.url()).href);
  await expect(popup.getByLabel('名称', { exact: true })).toHaveValue(title);
  await expect(popup.getByLabel('网址', { exact: true })).toHaveValue(url);
  await popup.getByRole('button', { name: '添加网站', exact: true }).click();
  await expect(popup.getByRole('status')).toContainText('已添加网站');
  const saved = newTab.getByRole('link', { name: title, exact: true });
  await expect(saved).toHaveAttribute('href', url);
  expect(lookups).toContain(new URL(url).origin + '/');
  expect(lookups.filter((request) => request.includes('tag='))).toEqual([]);
  await newTab.reload();
  await expect(saved).toHaveAttribute('href', url);
  await expect(saved.locator('img')).toBeVisible();
});
