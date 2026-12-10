type Backdrop = { solidColor: string; overlay: number; background: string; gradient?: string };

export type HomeTextColors = Record<
  'clock' | 'date' | 'greeting' | 'search' | 'tabs' | 'cards',
  string
>;

const light: HomeTextColors = {
  clock: '#ffffff',
  date: '#ffffff',
  greeting: '#ffffff',
  search: '#ffffff',
  tabs: '#ffffff',
  cards: '#ffffff',
};

const dark: HomeTextColors = {
  clock: '#0f172a',
  date: '#334155',
  greeting: '#334155',
  search: '#1e293b',
  tabs: '#1e293b',
  cards: '#0f172a',
};

export function resolveHomeTextColors(settings: Backdrop): HomeTextColors {
  const luminance = estimatedBackgroundLuminance(settings);
  if (luminance <= 0.18) return light;
  if (luminance < 0.42)
    return {
      clock: '#000000',
      date: '#000000',
      greeting: '#000000',
      search: '#000000',
      tabs: '#000000',
      cards: '#000000',
    };
  return dark;
}

function estimatedBackgroundLuminance(settings: Backdrop) {
  if (settings.background !== 'gradient')
    return hexLuminance(settings.solidColor, settings.overlay);
  const colors = settings.gradient?.match(/#[0-9a-f]{6}/gi);
  if (!colors?.length) return 0;
  return (
    colors.reduce((sum, color) => sum + hexLuminance(color, settings.overlay), 0) / colors.length
  );
}

function hexLuminance(color: string, overlay: number) {
  const channels = [1, 3, 5].map(
    (index) => (Number.parseInt(color.slice(index, index + 2), 16) / 255) * (1 - overlay),
  );
  const linear = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
