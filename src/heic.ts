// Photos the way an iPhone keeps them. A HEIC is a still of HEVC film, often cut
// into squares, and browsers that do not open one do play the film: Chrome and
// Firefox ask the system for it. So the squares are put one after the other into
// a film, it is played to a canvas, and no decoder has to come with the page.
// The boxes are those of ISO 14496-12, what is in them is said in ISO 23008-12.

import { boxesIn, lettersAt, placesOf, reader, wrong, type Box } from './boxes.ts';

export interface Still {
  /** Of the whole, before it is turned. */
  w: number;
  h: number;
  /** One square of it, and how many stand beside each other. */
  square: { w: number; h: number };
  across: number;
  count: number;
  film: Uint8Array<ArrayBuffer>;
  /** What is done to it before it is shown, in this order. */
  turns: Turn[];
  /** Its colours are Apple's wider ones. */
  wide: boolean;
}
export type Turn = { kind: 'cut'; x: number; y: number; w: number; h: number } | { kind: 'left'; times: number } | { kind: 'flip'; sideways: boolean };

const MOST_PIXELS = 100_000_000;
const SECOND = 1000;

/** Whether a file is one, by how it begins. */
export async function isHeic(file: Blob): Promise<boolean> {
  const view = new DataView(await file.slice(0, 64).arrayBuffer());
  if (view.byteLength < 16 || lettersAt(view, 4) !== 'ftyp') return false;
  const end = Math.min(view.getUint32(0), view.byteLength);
  for (let at = 8; at + 4 <= end; at += 4) if (/^he[iv][cxms]$/u.test(lettersAt(view, at))) return true;
  return false;
}

export function readHeic(file: Uint8Array): Still {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const meta = boxesIn(view, 0, view.byteLength).find(({ kind }) => kind === 'meta') ?? wrong();
  const within = boxesIn(view, meta.at + 4, meta.end);
  const box = (kind: string) => within.find((one) => one.kind === kind) ?? wrong();

  // Which picture it is about.
  const pitm = box('pitm');
  const main = reader(view, pitm.at + 4)(view.getUint8(pitm.at) ? 4 : 2);

  const kinds = new Map<number, string>();
  const iinf = box('iinf');
  for (const { kind, at, end } of boxesIn(view, iinf.at + (view.getUint8(iinf.at) ? 8 : 6), iinf.end)) {
    const version = view.getUint8(at);
    if (kind !== 'infe' || version < 2 || at + 12 > end) continue;
    const next = reader(view, at + 4);
    const id = next(version === 2 ? 2 : 4);
    next(2);
    kinds.set(id, lettersAt(view, at + (version === 2 ? 8 : 10)));
  }

  const places = placesOf(view, box('iloc'), within.find(({ kind }) => kind === 'idat'));
  const lies = (id: number): Uint8Array => {
    const parts = (places.get(id) ?? wrong()).map(({ at, size }) => (at + size > file.length ? wrong() : file.subarray(at, at + size)));
    if (parts.length === 1) return parts[0]!;
    return joined(parts);
  };

  // What is true of each picture. The names of the four letters point into one list.
  const [ipco, ...ipmas] = boxesIn(view, box('iprp').at, box('iprp').end);
  if (ipco?.kind !== 'ipco') wrong();
  const all = boxesIn(view, ipco!.at, ipco!.end);
  const truths = new Map<number, Box[]>();
  for (const { kind, at } of ipmas) {
    if (kind !== 'ipma') continue;
    const [version, large] = [view.getUint8(at), view.getUint8(at + 3) & 1];
    const next = reader(view, at + 4);
    for (let left = next(4); left > 0; left -= 1) {
      const id = next(version ? 4 : 2);
      const its: Box[] = [];
      for (let more = next(1); more > 0; more -= 1) {
        const one = all[(large ? next(2) & 0x7fff : next(1) & 0x7f) - 1];
        if (one) its.push(one);
      }
      truths.set(id, its);
    }
  }
  const truth = (id: number, kind: string) => truths.get(id)?.find((one) => one.kind === kind);
  const sizeOf = (id: number) => {
    const { at } = truth(id, 'ispe') ?? wrong();
    return { w: view.getUint32(at + 4), h: view.getUint32(at + 8) };
  };

  let { w, h } = sizeOf(main);
  let squares = [main];
  let across = 1;
  if (kinds.get(main) === 'grid') {
    squares = madeOf(view, box('iref'), main);
    const grid = lies(main);
    const next = reader(new DataView(grid.buffer, grid.byteOffset, grid.byteLength), 1);
    const bytes = next(1) & 1 ? 4 : 2;
    const down = next(1) + 1;
    across = next(1) + 1;
    [w, h] = [next(bytes), next(bytes)];
    if (squares.length !== down * across) wrong();
  }
  if (!squares.every((id) => kinds.get(id) === 'hvc1') || !(w * h > 0 && w * h <= MOST_PIXELS)) wrong();
  const [first] = squares as [number];
  const square = sizeOf(first);
  if (square.w * across < w || square.h * (squares.length / across) < h) wrong();

  const raw = ({ at, end }: Box) => file.subarray(at, end);
  const hvcC = truth(first, 'hvcC') ?? wrong();
  // The squares of one photo are all made the same way.
  if (squares.some((id) => { const its = truth(id, 'hvcC'); return !its || String(raw(its)) !== String(raw(hvcC)); })) wrong();
  const colours = [...(truths.get(main) ?? []), ...(truths.get(first) ?? [])].filter(({ kind }) => kind === 'colr');
  const nclx = colours.find(({ at }) => lettersAt(view, at) === 'nclx');
  const profile = colours.find(({ at }) => /prof|rICC/u.test(lettersAt(view, at)));
  return {
    w, h, square, across, count: squares.length,
    film: filmOf(square, raw(hvcC), nclx && raw(nclx), squares.map(lies)),
    turns: (truths.get(main) ?? []).flatMap((one) => turnOf(view, one) ?? []),
    wide: Boolean(profile && new TextDecoder('latin1').decode(raw(profile)).replaceAll('\0', '').includes('Display P3')),
  };
}

/** The squares a photo is made of, line by line. */
function madeOf(view: DataView, iref: Box, main: number): number[] {
  const bytes = view.getUint8(iref.at) ? 4 : 2;
  for (const { kind, at } of boxesIn(view, iref.at + 4, iref.end)) {
    const next = reader(view, at);
    if (kind === 'dimg' && next(bytes) === main) return Array.from({ length: next(2) }, () => next(bytes));
  }
  return wrong();
}

function turnOf(view: DataView, { kind, at }: Box): Turn | null {
  if (kind === 'irot') return { kind: 'left', times: view.getUint8(at) & 3 };
  if (kind === 'imir') return { kind: 'flip', sideways: Boolean(view.getUint8(at) & 1) };
  if (kind !== 'clap') return null;
  const part = (index: number) => view.getInt32(at + index * 8) / view.getInt32(at + index * 8 + 4);
  // From the middle, as the file says it. What it was cut from is known when it is turned.
  return { kind: 'cut', x: part(2), y: part(3), w: Math.round(part(0)), h: Math.round(part(1)) };
}

// --- The film ----------------------------------------------------------------------

const joined = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const whole = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
};
const four = (...numbers: number[]) => Uint8Array.from(numbers.flatMap((number) => [number >>> 24, number >>> 16, number >>> 8, number]));
const two = (...numbers: number[]) => Uint8Array.from(numbers.flatMap((number) => [number >>> 8, number]));
const letters = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const box = (kind: string, ...parts: Uint8Array[]) => {
  const inside = joined(parts);
  return joined([four(inside.length + 8), letters(kind), inside]);
};
const UPRIGHT = four(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

/** An MP4 that shows each square for a second. */
function filmOf({ w, h }: { w: number; h: number }, hvcC: Uint8Array, colr: Uint8Array | undefined, squares: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const long = squares.length * SECOND;
  const kind = box('ftyp', letters('isom'), four(0), letters('isomiso2mp41'));
  const picture = box('hvc1', two(0, 0, 0, 1), four(0, 0, 0, 0), two(w, h), four(0x480000, 0x480000, 0), two(1), new Uint8Array(32), two(24, 0xffff), box('hvcC', hvcC), ...(colr ? [box('colr', colr)] : []));
  const about = (from: number) => box('moov',
    box('mvhd', four(0, 0, 0, SECOND, long, 0x10000), two(0x100, 0), four(0, 0), UPRIGHT, four(0, 0, 0, 0, 0, 0, 2)),
    box('trak',
      box('tkhd', four(3, 0, 0, 1, 0, long, 0, 0, 0, 0), UPRIGHT, four(w * 0x10000, h * 0x10000)),
      box('mdia',
        box('mdhd', four(0, 0, 0, SECOND, long), two(0x55c4, 0)),
        box('hdlr', four(0, 0), letters('vide'), four(0, 0, 0), Uint8Array.of(0)),
        box('minf',
          box('vmhd', four(1, 0, 0)),
          box('dinf', box('dref', four(0, 1), box('url ', four(1)))),
          box('stbl',
            box('stsd', four(0, 1), picture),
            box('stts', four(0, 1, squares.length, SECOND)),
            box('stsc', four(0, 1, 1, squares.length, 1)),
            box('stsz', four(0, 0, squares.length, ...squares.map(({ length }) => length))),
            box('stco', four(0, 1, from)))))));
  const size = kind.length + about(0).length + 8;
  return joined([kind, about(size), box('mdat', ...squares)]);
}

// --- Shown -------------------------------------------------------------------------

/** How it stands once everything was done to it, for a canvas. */
export function standing(still: Pick<Still, 'w' | 'h' | 'turns'>): { w: number; h: number; by: [number, number, number, number, number, number] } {
  let { w, h } = still;
  let by: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  const then = (a: number, b: number, c: number, d: number, e: number, f: number) => {
    const [p, q, r, s, t, u] = by;
    by = [a * p + c * q, b * p + d * q, a * r + c * s, b * r + d * s, a * t + c * u + e, b * t + d * u + f];
  };
  for (const turn of still.turns) {
    if (turn.kind === 'cut') {
      then(1, 0, 0, 1, -Math.round(turn.x + (w - turn.w) / 2), -Math.round(turn.y + (h - turn.h) / 2));
      [w, h] = [turn.w, turn.h];
    } else if (turn.kind === 'flip') {
      if (turn.sideways) then(-1, 0, 0, 1, w, 0);
      else then(1, 0, 0, -1, 0, h);
    } else {
      for (let times = turn.times; times > 0; times -= 1) {
        then(0, -1, 1, 0, 0, w);
        [w, h] = [h, w];
      }
    }
  }
  return { w, h, by };
}

/** Light, not what the numbers say of it, is what can be reckoned with. */
const LIGHT = Float32Array.from({ length: 256 }, (_, value) => (value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
const STEPS = 4095;
const SAID = Uint8ClampedArray.from({ length: STEPS + 1 }, (_, step) => 255 * (step / STEPS <= 0.0031308 ? step / STEPS * 12.92 : 1.055 * (step / STEPS) ** (1 / 2.4) - 0.055));
const said = (light: number) => SAID[Math.max(0, Math.min(STEPS, Math.round(light * STEPS)))]!;

/** Display P3 as sRGB. The film cannot say that its colours are wider, and not every browser can put them in place. */
export function narrow(points: Uint8ClampedArray): void {
  for (let at = 0; at < points.length; at += 4) {
    const [r, g, b] = [LIGHT[points[at]!]!, LIGHT[points[at + 1]!]!, LIGHT[points[at + 2]!]!];
    points[at] = said(1.2249 * r - 0.2249 * g);
    points[at + 1] = said(-0.042 * r + 1.042 * g);
    points[at + 2] = said(-0.0197 * r - 0.0786 * g + 1.0983 * b);
  }
}

async function throughFilm(file: Blob): Promise<HTMLCanvasElement> {
  const still = readHeic(new Uint8Array(await file.arrayBuffer()));
  const { square, across, count, wide } = still;
  const { w, h, by } = standing(still);
  const whole = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const to = whole.getContext('2d')!;
  to.setTransform(...by);
  const part = Object.assign(document.createElement('canvas'), { width: square.w, height: square.h });
  const on = part.getContext('2d', { willReadFrequently: wide })!;

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const until = (event: string) => new Promise<void>((resolve, reject) => {
    video.addEventListener(event, () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new Error('This system cannot decode HEVC')), { once: true });
    window.setTimeout(() => reject(new Error('Decoding took too long')), 8000);
  });
  video.src = URL.createObjectURL(new Blob([still.film], { type: 'video/mp4' }));
  try {
    await until('loadeddata');
    for (let index = 0; index < count; index += 1) {
      const there = until('seeked');
      video.currentTime = index + 0.5;
      await there;
      on.drawImage(video, 0, 0, square.w, square.h);
      if (wide) {
        const points = on.getImageData(0, 0, square.w, square.h);
        narrow(points.data);
        on.putImageData(points, 0, 0);
      }
      to.drawImage(part, (index % across) * square.w, Math.floor(index / across) * square.h);
    }
  } finally {
    URL.revokeObjectURL(video.src);
    video.removeAttribute('src');
    video.load();
  }
  return whole;
}

/** Whether this browser says it can play the film inside a HEIC. Only opening one tells for sure. */
export const canOpen = (): boolean => document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') !== '';

/** The photo on a canvas, upright and in its full size. Fails where the system cannot decode HEVC. */
export async function openHeic(file: Blob): Promise<HTMLCanvasElement> {
  // Safari opens one by itself.
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return throughFilm(file);
  const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

export interface ConvertOptions {
  /** `image/jpeg` unless said otherwise. Not every browser can write WebP. */
  type?: 'image/jpeg' | 'image/webp' | 'image/png';
  /** From 0 to 1. 0.86 unless said otherwise. */
  quality?: number;
  /** The longer edge will be no longer than this, in pixels. */
  maxEdge?: number;
}

/** The photo as a file every browser opens. Nothing the camera wrote is in it. */
export async function convertHeic(file: Blob, { type = 'image/jpeg', quality = 0.86, maxEdge = Infinity }: ConvertOptions = {}): Promise<Blob> {
  let canvas = await openHeic(file);
  const scale = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  if (scale < 1) {
    const small = Object.assign(document.createElement('canvas'), { width: Math.round(canvas.width * scale), height: Math.round(canvas.height * scale) });
    const pen = small.getContext('2d')!;
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(canvas, 0, 0, small.width, small.height);
    canvas = small;
  }
  return new Promise((resolve, reject) => { canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be written'))), type, quality); });
}
