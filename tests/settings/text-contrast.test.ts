import { describe, expect, it } from 'vitest';
import { resolveHomeTextColors } from '../../src/features/appearance/text-colors';
import { defaultSettings, type SpaceSettings } from '../../src/storage/model';

// Contrast is a reading requirement; the theme may choose any color that meets it.
function luminance(channels: number[]) {
  const linear = channels
    .map((value) => value / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
function assertReadable(colors: ReturnType<typeof resolveHomeTextColors>, background: number[]) {
  for (const role of ['clock', 'date', 'greeting', 'search', 'tabs', 'cards'] as const) {
    expect(colors[role]).toMatch(/^#[\da-f]{6}$/i);
    const foreground = [1, 3, 5].map((offset) =>
      Number.parseInt(colors[role].slice(offset, offset + 2), 16),
    );
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    expect((values[0] + 0.05) / (values[1] + 0.05), role).toBeGreaterThanOrEqual(4.5);
  }
}

describe('home text readability', () => {
  const scenes: { name: string; settings: Partial<SpaceSettings>; backdrop: number[] }[] = [
    { name: 'the default image', settings: {}, backdrop: [16, 24, 41] },
    {
      name: 'a white background',
      settings: { background: 'color', solidColor: '#ffffff', overlay: 0 },
      backdrop: [255, 255, 255],
    },
    {
      name: 'a dark gradient',
      settings: {
        background: 'gradient',
        gradient: 'linear-gradient(#102020, #203030)',
        overlay: 0,
      },
      backdrop: [32, 48, 48],
    },
    {
      name: 'white with a dark overlay',
      settings: { background: 'color', solidColor: '#ffffff', overlay: 0.8 },
      backdrop: [51, 51, 51],
    },
  ];
  it.each(scenes)(
    'keeps every home text role at 4.5:1 contrast over $name',
    ({ settings, backdrop }) => {
      assertReadable(resolveHomeTextColors({ ...defaultSettings, ...settings }), backdrop);
    },
  );
});
