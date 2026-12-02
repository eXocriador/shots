import pixelmatch from 'pixelmatch';
import sharp from 'sharp';
import { LIMITS } from './types.js';

// Difference between two shots: pixelmatch on sharp's raw RGBA, threshold 0.1. Both pictures are first scaled to one
// width: a full page at 2560 is 3200 × 15000 px, two of them raw are ~400 MB, more than the service's memory limit. A page that
// grew or shrank is compared on the rows both have; the rows only one has count as changed.

const OPTIONS = { threshold: 0.1 } as const;
/** Differing pixels (and their antialiasing) in one flat colour on the dimmed shot. */
const FLAT: [number, number, number] = [255, 40, 90];

type Raw = { data: Buffer; width: number; height: number };

async function size(file: string): Promise<{ width: number; height: number }> {
  const { width, height } = await sharp(file).metadata();
  if (!width || !height) throw new Error('no size');
  return { width, height };
}

/** The picture scaled to `width` (never upscaled), as RGBA. */
async function raw(file: string, width: number): Promise<Raw> {
  const { data, info } = await sharp(file).resize({ width, withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Both pictures at one width and the rows they share (rows are row-major, so a prefix); null for another width. */
async function pair(previousFile: string, currentFile: string, width: number) {
  const [pa, pb] = await Promise.all([size(previousFile), size(currentFile)]);
  if (pa.width !== pb.width) return null;
  const w = Math.min(width, pa.width);
  const [a, b] = await Promise.all([raw(previousFile, w), raw(currentFile, w)]);
  if (a.width !== b.width) return null;
  return { a, b, width: a.width, rows: Math.min(a.height, b.height), previousHeight: a.height, currentHeight: b.height };
}

/** Share of differing pixels (0..1); null for another width or any file that cannot be read. */
export async function changedShare(previousFile: string, currentFile: string): Promise<number | null> {
  try {
    const p = await pair(previousFile, currentFile, LIMITS.diffWidth);
    if (!p) return null;
    const bytes = p.width * p.rows * 4;
    const count = pixelmatch(p.a.data.subarray(0, bytes), p.b.data.subarray(0, bytes), undefined, p.width, p.rows, OPTIONS);
    const tallest = Math.max(p.previousHeight, p.currentHeight);
    const extra = (tallest - p.rows) * p.width;
    return Math.min(1, (count + extra) / (p.width * tallest));
  } catch {
    return null;
  }
}

/**
 * The current shot dimmed with the differing pixels flat-coloured, at most `diffImageWidth` wide; rows the previous
 * shot did not have are flat too. null for another width or an unreadable file.
 */
export async function differencePng(previousFile: string, currentFile: string): Promise<Buffer | null> {
  try {
    const p = await pair(previousFile, currentFile, LIMITS.diffImageWidth);
    if (!p) return null;
    const bytes = p.width * p.rows * 4;
    const out = Buffer.alloc(p.width * p.currentHeight * 4);
    pixelmatch(p.a.data.subarray(0, bytes), p.b.data.subarray(0, bytes), out.subarray(0, bytes), p.width, p.rows, {
      ...OPTIONS,
      alpha: 0.25,
      diffColor: FLAT,
      aaColor: FLAT,
    });
    for (let i = bytes; i < out.length; i += 4) {
      out[i] = FLAT[0];
      out[i + 1] = FLAT[1];
      out[i + 2] = FLAT[2];
      out[i + 3] = 255;
    }
    return await sharp(out, { raw: { width: p.width, height: p.currentHeight, channels: 4 } }).png().toBuffer();
  } catch {
    return null;
  }
}
