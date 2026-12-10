export const DEFAULT_WALLPAPER_URL =
  'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=1920&q=80';

export const gradientPresets = [
  'radial-gradient(ellipse at 20% 18%,rgba(99,102,241,.38),transparent 58%),radial-gradient(ellipse at 82% 82%,rgba(236,72,153,.24),transparent 56%),linear-gradient(155deg,#0b1020 0%,#14172b 52%,#1d152a 100%)',
  'linear-gradient(135deg, #0f172a 0%, #1e1b4b 48%, #4338ca 100%)',
  'linear-gradient(135deg, #0c4a6e 0%, #0369a1 48%, #38bdf8 100%)',
  'linear-gradient(135deg, #3b0764 0%, #9d174d 50%, #fb923c 100%)',
] as const;

export const featuredPhotos = [
  DEFAULT_WALLPAPER_URL,
  'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1920&q=75',
  'https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1920&q=75',
  'https://images.unsplash.com/photo-1511884642898-4c92249e20b6?auto=format&fit=crop&w=1920&q=75',
  'https://images.unsplash.com/photo-1519681393784-d120267933ba?auto=format&fit=crop&w=1920&q=75',
  'https://images.unsplash.com/photo-1541701494587-cb58502866ab?auto=format&fit=crop&w=1920&q=75',
] as const;

export const bingDailyUrl =
  'https://bing.biturl.top/?resolution=1920&format=image&index=0&mkt=zh-CN';

export function nextFeaturedPhoto(current: string = DEFAULT_WALLPAPER_URL) {
  const available = featuredPhotos.filter((url) => url !== current);
  return available[Math.floor(Math.random() * available.length)] ?? featuredPhotos[0];
}
