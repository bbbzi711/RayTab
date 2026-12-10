import { test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { launchExtensionContext } from './browser';

declare global {
  interface Window {
    reportCsp(detail: string): Promise<void>;
  }
}

async function watchPage(context: BrowserContext, page: Page, errors: string[]) {
  page.on('pageerror', (error) => errors.push(error.message));
  // Chrome also reports CSP failures during startup before document listeners attach.
  const session = await context.newCDPSession(page);
  session.on('Audits.issueAdded', ({ issue }) => {
    const csp = issue.details.contentSecurityPolicyIssueDetails;
    if (csp) errors.push(`${csp.violatedDirective}: ${csp.contentSecurityPolicyViolationType}`);
  });
  await session.send('Audits.enable');
}

export const test = base.extend<{ background: Worker; newTab: Page }>({
  context: async ({ headless, viewport, locale }, use, testInfo) => {
    const context = await launchExtensionContext({ headless, viewport, locale });
    const errors: string[] = [];
    const watching: Promise<void>[] = [];
    const watch = (page: Page) => {
      watching.push(
        watchPage(context, page, errors).catch((error) => {
          if (!page.isClosed()) errors.push(String(error));
        }),
      );
    };
    context.pages().forEach(watch);
    context.on('page', watch);
    context.on('console', (message) => {
      if (
        /Content Security Policy/i.test(message.text()) ||
        (message.worker() && message.type() === 'error')
      )
        errors.push(message.text());
    });
    await context.exposeBinding('reportCsp', (_, detail: string) => errors.push(detail));
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (event) => {
        if (location.protocol === 'chrome-extension:')
          void window.reportCsp(`${event.violatedDirective}: ${event.blockedURI}`);
      });
    });
    await context.route(/^https?:/, (route) => {
      const url = new URL(route.request().url());
      errors.push(`Unexpected external request to ${url.origin}`);
      return route.abort();
    });
    await context.route(/^https:\/\/[^/]+\.example\.test\//, (route) => route.abort());
    await context.route('https://images.unsplash.com/**', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#345"/></svg>',
      }),
    );
    await context.tracing.start({ screenshots: true, snapshots: true });
    try {
      await use(context);
      await Promise.all(watching);
      base.expect(errors, 'CSP violations and uncaught errors').toEqual([]);
    } finally {
      try {
        if (errors.length || testInfo.status !== testInfo.expectedStatus) {
          const path = testInfo.outputPath('trace.zip');
          await context.tracing.stop({ path });
          await testInfo.attach('trace', { path, contentType: 'application/zip' });
        }
      } finally {
        await context.close();
      }
    }
  },
  background: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(worker);
  },
  newTab: async ({ page, background }, use) => {
    await page.goto(new URL('newtab.html', background.url()).href);
    await base.expect(page.getByRole('button', { name: '添加网站', exact: true })).toBeVisible();
    await use(page);
  },
});
export const expect = test.expect;
