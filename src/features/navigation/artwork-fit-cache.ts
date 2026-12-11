import { z } from '@/lib/zod';

const fitSchema = z.object({
  scale: z.number().positive().max(4),
  x: z.number().min(-2).max(2),
  y: z.number().min(-2).max(2),
  tile: z.boolean().optional(),
  darkSurface: z.boolean().optional(),
});
export type ArtworkFit = z.infer<typeof fitSchema>;

const STORAGE_KEY = 'raytab-artwork-fit-v4';
const MAX_ENTRIES = 400;
const cacheSchema = z
  .array(z.tuple([z.string().startsWith('saved/').max(128), fitSchema]))
  .max(MAX_ENTRIES);

function readFits(): Map<string, ArtworkFit> {
  try {
    return new Map(cacheSchema.parse(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')));
  } catch {
    return new Map();
  }
}
const fits = readFits();

export function cachedFit(identity: string) {
  return fits.get(identity);
}

export function rememberFit(identity: string, fit: ArtworkFit) {
  const previous = fits.get(identity);
  if (
    previous &&
    previous.scale === fit.scale &&
    previous.x === fit.x &&
    previous.y === fit.y &&
    previous.tile === fit.tile &&
    previous.darkSurface === fit.darkSurface
  )
    return;
  fits.delete(identity);
  fits.set(identity, fit);
  if (fits.size > MAX_ENTRIES) fits.delete(fits.keys().next().value!);
  if (!identity.startsWith('saved/')) return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([...fits].filter(([key]) => key.startsWith('saved/'))),
    );
  } catch {
    // Storage can be unavailable or full. The in-memory cache still serves this tab.
  }
}
