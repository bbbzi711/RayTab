import { RAY_DATABASE_NAME } from '../src/storage/connection';
import type { RayState, SiteIconConfig } from '../src/storage/model';
import { test, expect } from './fixtures';

declare global {
  interface Window {
    tileRenders: { letter: boolean; scale?: string; visible: boolean }[];
  }
}

test('saved icons keep their silhouettes and use the correct fit on their first visible render', async ({
  newTab: page,
}) => {
  // Seed the isolated profile, including two broken resources the editor would reject.
  await page.evaluate(async (database) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(database);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const context = canvas.getContext('2d')!;
    context.fillRect(0, 0, 512, 512);
    context.clearRect(511, 511, 1, 1);
    const png = await new Promise<Blob>((resolve) =>
      canvas.toBlob((blob) => resolve(blob!), 'image/png'),
    );
    const smallImages: [string, Blob][] = [];
    for (const side of [16, 32, 48]) {
      canvas.width = canvas.height = side;
      context.fillRect(0, 0, side, side);
      if (side === 48) context.clearRect(0, 0, 8, 8);
      smallImages.push([
        `Small${side}`,
        await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png')),
      ]);
    }
    const tx = db.transaction(['state', 'resources'], 'readwrite');
    const states = tx.objectStore('state');
    const resources = tx.objectStore('resources');
    const request = states.get('current');
    request.onsuccess = () => {
      const state = request.result as RayState;
      function site(name: string, icon: SiteIconConfig, shape?: string) {
        state.data.sites.push({
          id: name,
          groupId: state.local.activeGroup,
          folderId: null,
          order: state.data.sites.length,
          title: name,
          url: `https://icons.example.test/${name}`,
          changeId: name,
          createdAt: 0,
          updatedAt: 0,
          icon,
          iconBackground: { mode: 'auto' },
        });
        if (shape !== undefined)
          resources.put(
            new Blob(
              [`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">${shape}</svg>`],
              { type: 'image/svg+xml' },
            ),
            name,
          );
      }
      site('Tile', { source: 'auto', resourceId: 'Tile' }, '<rect width="64" height="64"/>');
      site('Circle', { source: 'auto', resourceId: 'Circle' }, '<circle cx="32" cy="32" r="32"/>');
      site(
        'Upload',
        { source: 'resource', resourceId: 'Upload' },
        '<rect width="64" height="64" rx="3"/>',
      );
      site(
        'Crop',
        { source: 'auto', fit: 'original', resourceId: 'Crop' },
        '<rect width="64" height="64"/>',
      );
      site('Corner', { source: 'auto', resourceId: 'Corner' });
      resources.put(png, 'Corner');
      for (const [name, small] of smallImages) {
        site(name, { source: 'auto', resourceId: name });
        resources.put(small, name);
      }
      site('Vector24', { source: 'auto', resourceId: 'Vector24' });
      resources.put(
        new Blob(
          [
            '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="8"/></svg>',
          ],
          { type: 'image/svg+xml' },
        ),
        'Vector24',
      );
      site('WhiteMark', { source: 'auto', resourceId: 'WhiteMark' });
      resources.put(
        new Blob(
          [
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="20" fill="#ffffff"/></svg>',
          ],
          { type: 'image/svg+xml' },
        ),
        'WhiteMark',
      );
      site('Missing', { source: 'auto', resourceId: 'Missing' });
      site('Broken', { source: 'resource', resourceId: 'Broken' });
      resources.put(new Blob(['broken'], { type: 'image/png' }), 'Broken');
      states.put(state, 'current');
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, RAY_DATABASE_NAME);

  await page.addInitScript(() => {
    window.tileRenders = [];
    new MutationObserver(() => {
      const frame = document.querySelector('a[aria-label="Tile"] .site-icon-frame');
      if (!frame) return;
      const artwork = frame.querySelector<HTMLElement>('.icon-artwork');
      window.tileRenders.push({
        letter: !!frame.querySelector('.icon-frame__letter'),
        scale: artwork?.style.getPropertyValue('--artwork-scale'),
        visible: getComputedStyle(frame).visibility === 'visible',
      });
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  const frame = (name: string) =>
    page.getByRole('link', { name, exact: true }).getByTestId('site-icon');
  for (const warm of [false, true]) {
    await page.reload();
    for (const name of ['Tile', 'Crop']) {
      await expect(frame(name).locator('.icon-artwork')).toHaveAttribute(
        'data-artwork-tile',
        'true',
      );
      await expect(frame(name)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    for (const name of ['Circle', 'Upload', 'Corner']) {
      await expect(frame(name).locator('img')).toBeVisible();
      await expect(frame(name).locator('.icon-artwork')).not.toHaveAttribute(
        'data-artwork-tile',
        'true',
      );
      await expect(frame(name)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    for (const side of [16, 32, 48]) {
      const artwork = frame(`Small${side}`).locator('.icon-artwork');
      const small = artwork.locator('img');
      await expect(small).toBeVisible();
      if (side === 48) await expect(artwork).not.toHaveAttribute('data-artwork-tile', 'true');
      else await expect(artwork).toHaveAttribute('data-artwork-tile', 'true');
      expect((await small.boundingBox())!.width).toBeGreaterThan(side);
      await expect(small).toHaveCSS('image-rendering', 'auto');
    }
    const vector = frame('Vector24').locator('img');
    await expect(vector).toBeVisible();
    expect((await vector.boundingBox())!.width).toBeGreaterThan(24);
    await expect(vector).toHaveCSS('image-rendering', 'auto');
    await expect(frame('WhiteMark').locator('.icon-artwork')).toHaveAttribute(
      'data-artwork-surface',
      'dark',
    );
    await expect(frame('WhiteMark')).toHaveCSS('background-color', 'rgba(24, 24, 27, 0.92)');
    for (const name of ['Broken', 'Missing'])
      await expect(frame(name).locator('.icon-frame__letter')).toHaveText(name[0]);
    const renders = await page.evaluate(() => window.tileRenders);
    expect(renders.some((render) => render.letter)).toBe(false);
    const visible = renders.filter((render) => render.visible);
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.every((render) => render.scale === '1.02')).toBe(true);
    if (warm) expect(renders.find((render) => render.scale !== undefined)?.scale).toBe('1.02');
  }
});
