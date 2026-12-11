import { deflateSync, crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractLargestIcoPng } from '@/lib/images';

function png(side: number) {
  const chunk = (tag: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(tag), data]);
    const header = Buffer.alloc(4),
      crc = Buffer.alloc(4);
    header.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([header, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side);
  header.writeUInt32BE(side, 4);
  header[8] = 8;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc(side * (side + 1)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function ico(frames: [number, Buffer][]) {
  const directory = Buffer.alloc(6 + 16 * frames.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  frames.forEach(([side, bytes], i) => {
    const entry = 6 + i * 16;
    directory[entry] = directory[entry + 1] = side % 256;
    directory.writeUInt32LE(bytes.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += bytes.length;
  });
  return Buffer.concat([directory, ...frames.map(([, bytes]) => bytes)]);
}
const blob = (bytes: Buffer) => new Blob([new Uint8Array(bytes)], { type: 'image/x-icon' });

describe('embedded ICO PNGs', () => {
  it('returns the actual largest PNG bytes independent of frame order, including a 256px frame', async () => {
    const largest = png(256);
    const file = blob(
      ico([
        [16, png(16)],
        [256, largest],
        [48, png(48)],
      ]),
    );
    const frame = await extractLargestIcoPng(file);
    expect(frame.type).toBe('image/png');
    expect(Buffer.from(await frame.arrayBuffer())).toEqual(largest);
  });

  it('retains original bytes for DIB-only icons and malformed containers', async () => {
    const badOffset = ico([[16, png(16)]]);
    badOffset.writeUInt32LE(0xffffffff, 18);
    for (const bytes of [
      Buffer.alloc(3),
      png(48),
      ico([[32, Buffer.alloc(40)]]),
      badOffset,
      ico([[32, png(16)]]),
      ico([[32, png(32).subarray(0, 28)]]),
      ico([[32, png(32).subarray(0, -12)]]),
    ]) {
      const file = blob(bytes);
      expect(await extractLargestIcoPng(file)).toBe(file);
    }
  });
});
