import { readFileSync } from 'fs';
import { join } from 'path';

const ASSETS = join(__dirname, '../../assets');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOUR_TYPES_WITH_ALPHA = [4, 6];

function readPng(path: string): {
  width: number;
  height: number;
  hasAlpha: boolean;
  bytes: number;
} {
  const data = readFileSync(path);
  if (!data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${path} is not a PNG file`);
  }
  return {
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
    hasAlpha: COLOUR_TYPES_WITH_ALPHA.includes(data.readUInt8(25)),
    bytes: data.length,
  };
}

describe('Scholarmancy brand assets', () => {
  it('the app icon is a 1024 square brand mark, not a tiny placeholder', () => {
    const icon = readPng(join(ASSETS, 'icon.png'));
    expect([icon.width, icon.height]).toEqual([1024, 1024]);
    expect(icon.bytes).toBeGreaterThan(100_000);
  });

  it('the favicon is a 48 square glyph, not the Expo chevron', () => {
    const favicon = readPng(join(ASSETS, 'favicon.png'));
    expect([favicon.width, favicon.height]).toEqual([48, 48]);
    expect(favicon.bytes).toBeGreaterThan(2_000);
  });

  it('the Android adaptive background is an opaque 512 navy square', () => {
    const background = readPng(join(ASSETS, 'android-icon-background.png'));
    expect([background.width, background.height]).toEqual([512, 512]);
    expect(background.hasAlpha).toBe(false);
  });

  it('the Android adaptive foreground is a 512 square with transparency', () => {
    const foreground = readPng(join(ASSETS, 'android-icon-foreground.png'));
    expect([foreground.width, foreground.height]).toEqual([512, 512]);
    expect(foreground.hasAlpha).toBe(true);
  });

  it('the splash image is 1024 x 1536', () => {
    const splash = readPng(join(ASSETS, 'splash-icon.png'));
    expect([splash.width, splash.height]).toEqual([1024, 1536]);
  });
});
