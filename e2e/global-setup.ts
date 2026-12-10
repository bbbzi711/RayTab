import { readFile } from 'node:fs/promises';
import { extensionPath } from './browser';

export default async function globalSetup() {
  const manifest = JSON.parse(await readFile(`${extensionPath}/manifest.json`, 'utf8'));
  if (manifest.manifest_version !== 3 || !manifest.chrome_url_overrides?.newtab)
    throw new Error('Run pnpm run build to produce the Chrome MV3 new tab extension.');
}
