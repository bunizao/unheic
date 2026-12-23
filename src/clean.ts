// What a camera writes beside a picture or a film: where it was taken, when, with
// what. All of it goes, and not one point of the picture is made anew. Only which
// way up it stands and what its colours mean stay, for without them it looks wrong.

import { boxesIn, lettersAt, placesOf, reader, wrong, type Box, type Place } from './boxes.ts';

type Bytes = Uint8Array<ArrayBuffer>;

const lettersOf = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The same file without what was said about it. A kind that is not known comes back as it is; a broken one is refused. */
export async function clean(file: Blob): Promise<Blob> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const kind = kindOf(head);
  if (!kind) return file;
  if (kind === 'film' || kind === 'still') return withoutPlaces(file, kind === 'film' ? await inFilm(file) : await inStill(file));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const parts = { jpeg, png, webp, gif }[kind](bytes);
  // Nothing taken out and nothing put in.
  return parts.reduce((sum, { length }) => sum + length, 0) === bytes.length && parts.every(({ buffer }) => buffer === bytes.buffer) ? file : new Blob(parts, { type: file.type });
}

function kindOf(head: Uint8Array): 'jpeg' | 'png' | 'webp' | 'gif' | 'still' | 'film' | null {
  if (head[0] === 0xff && head[1] === 0xd8) return 'jpeg';
  if (lettersOf(head, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (lettersOf(head, 0, 4) === 'RIFF' && lettersOf(head, 8, 4) === 'WEBP') return 'webp';
  if (/^GIF8[79]a/u.test(lettersOf(head, 0, 6))) return 'gif';
  const box = lettersOf(head, 4, 4);
  if (box === 'ftyp') return /^(?:avi[fs]|he[iv][cxmsf]|mif1|msf1)$/u.test(lettersOf(head, 8, 4)) ? 'still' : 'film';
  return /^(?:moov|mdat|wide|free|skip)$/u.test(box) ? 'film' : null;
}

// --- Which way up ------------------------------------------------------------------

/** The one thing in EXIF that a picture is shown by, 1 to 8. */
function wayUp(tiff: Uint8Array): number {
  try {
    const view = viewOf(tiff);
    const small = view.getUint16(0) === 0x4949;
    const from = view.getUint32(4, small);
    for (let left = view.getUint16(from, small), at = from + 2; left > 0; left -= 1, at += 12) {
      if (view.getUint16(at, small) === 0x0112) { const way = view.getUint16(at + 8, small); return way >= 1 && way <= 8 ? way : 1; }
    }
  } catch { /* It says nothing that can be read. */ }
  return 1;
}
/** EXIF that says this and nothing else. */
const onlyWay = (way: number): Bytes => Uint8Array.of(0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, way, 0, 0, 0, 0, 0, 0);

// --- Pictures ----------------------------------------------------------------------

function jpeg(bytes: Bytes): Bytes[] {
  const parts: Bytes[] = [bytes.subarray(0, 2)];
  let way = 1;
  /** Where the EXIF goes: after the one part that has to come first. */
  let front = 1;
  for (let at = 2; ;) {
    if (bytes[at] !== 0xff) wrong();
    while (bytes[at + 1] === 0xff) at += 1;
    const mark = bytes[at + 1] ?? wrong();
    // What comes after the end is a second picture, or a film, with things of its own to tell.
    if (mark === 0xd9) { parts.push(bytes.subarray(at, at + 2)); break; }
    const end = at + 2 + ((bytes[at + 2] ?? wrong()) << 8 | (bytes[at + 3] ?? wrong()));
    if (end < at + 4 || end > bytes.length) wrong();
    const says = (name: string) => lettersOf(bytes, at + 4, name.length) === name;
    if (mark === 0xe1 && says('Exif\0')) way = way === 1 ? wayUp(bytes.subarray(at + 10, end)) : way;
    const app = mark >= 0xe0 && mark <= 0xef;
    if (app ? (mark === 0xe0 && says('JFIF\0')) || (mark === 0xe2 && says('ICC_PROFILE\0')) || (mark === 0xee && says('Adobe')) : mark !== 0xfe) {
      parts.push(bytes.subarray(at, end));
      if (mark === 0xe0) front = parts.length;
    }
    at = end;
    if (mark !== 0xda) continue;
    // The picture itself, up to the next mark. In it, 0xff is followed by nothing, or by one of eight that count along.
    while (at < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && !(bytes[at + 1]! >= 0xd0 && bytes[at + 1]! <= 0xd7))) at += 1;
    parts.push(bytes.subarray(end, at));
    // Cut off on its way here. Browsers show as much as there is.
    if (at + 1 >= bytes.length) break;
  }
  if (way > 1) parts.splice(front, 0, Uint8Array.of(0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0), onlyWay(way));
  return parts;
}

const PNG_KEEPS = /^(?:[A-Z]...|tRNS|gAMA|cHRM|sRGB|iCCP|cICP|mDCV|cLLI|sBIT|pHYs|bKGD|hIST|sPLT|acTL|fcTL|fdAT)$/u;
function png(bytes: Bytes): Bytes[] {
  const view = viewOf(bytes);
  const parts: Bytes[] = [bytes.subarray(0, 8)];
  for (let at = 8; at < bytes.length;) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) wrong();
    const kind = lettersOf(bytes, at + 4, 4);
    if (PNG_KEEPS.test(kind)) parts.push(bytes.subarray(at, end));
    if (kind === 'eXIf') {
      const way = wayUp(bytes.subarray(at + 8, end - 4));
      if (way > 1) parts.push(chunk('eXIf', onlyWay(way)));
    }
    if (kind === 'IEND') break;
    at = end;
  }
  return parts;
}
function chunk(kind: string, said: Uint8Array): Bytes {
  const whole = new Uint8Array(said.length + 12);
  const view = viewOf(whole);
  view.setUint32(0, said.length);
  whole.set(Uint8Array.from(kind, (letter) => letter.charCodeAt(0)), 4);
  whole.set(said, 8);
  let sum = -1;
  for (const byte of whole.subarray(4, -4)) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit += 1) sum = sum & 1 ? sum >>> 1 ^ 0xedb88320 : sum >>> 1;
  }
  view.setUint32(whole.length - 4, ~sum);
  return whole;
}

const WEBP_KEEPS = /^(?:VP8[ LX]|ICCP|ANIM|ANMF|ALPH)$/u;
function webp(bytes: Bytes): Bytes[] {
  const view = viewOf(bytes);
  const kept: Bytes[] = [];
  let way = 1;
  let about: Bytes | null = null;
  const whole = Math.min(bytes.length, view.getUint32(4, true) + 8);
  for (let at = 12; at + 8 <= whole;) {
    const size = view.getUint32(at + 4, true);
    const end = Math.min(at + 8 + size + (size & 1), bytes.length);
    if (at + 8 + size > bytes.length) wrong();
    const kind = lettersOf(bytes, at, 4);
    if (kind === 'VP8X') { if (!about) kept.push(about = bytes.slice(at, end)); }
    else if (WEBP_KEEPS.test(kind)) kept.push(bytes.subarray(at, end));
    if (kind === 'EXIF') { const from = lettersOf(bytes, at + 8, 6) === 'Exif\0\0' ? 14 : 8; way = wayUp(bytes.subarray(at + from, at + 8 + size)); }
    at = end;
  }
  // Two of the flags at the front say that there is EXIF and XMP.
  if (about) about[8] = about[8]! & ~0x0c | (way > 1 ? 8 : 0);
  if (about && way > 1) kept.push(Uint8Array.of(0x45, 0x58, 0x49, 0x46, 26, 0, 0, 0), onlyWay(way));
  const head = bytes.slice(0, 12);
  viewOf(head).setUint32(4, kept.reduce((sum, { length }) => sum + length, 4), true);
  return [head, ...kept];
}

const GIF_KEEPS = /^(?:NETSCAPE2\.0|ANIMEXTS1\.0|ICCRGBG1012)$/u;
function gif(bytes: Bytes): Bytes[] {
  const table = (flags: number) => (flags & 0x80 ? 3 << (flags & 7) + 1 : 0);
  let at = 13 + table(bytes[10] ?? wrong());
  const parts: Bytes[] = [bytes.subarray(0, at)];
  const past = (from: number) => { while (bytes[from]) from += bytes[from]! + 1; return from + 1; };
  while (at < bytes.length) {
    const kind = bytes[at];
    if (kind === 0x3b) { parts.push(bytes.subarray(at, at + 1)); break; }
    if (kind !== 0x21 && kind !== 0x2c) wrong();
    const end = kind === 0x2c ? past(at + 11 + table(bytes[at + 9] ?? wrong())) : past(at + 2);
    const says = bytes[at + 1];
    if (kind === 0x2c || (says === 0xff ? GIF_KEEPS.test(lettersOf(bytes, at + 3, 11)) : says !== 0xfe)) parts.push(bytes.subarray(at, end));
    at = end;
  }
  return parts;
}

// --- Boxes -------------------------------------------------------------------------
// Everything in them says where in the file the picture lies, so nothing may move:
// what goes is written over with nothing.

interface Over extends Place { by?: Bytes }

function withoutPlaces(file: Blob, over: Over[]): Blob {
  if (!over.length) return file;
  const parts: BlobPart[] = [];
  let at = 0;
  for (const { at: from, size, by } of over.filter(({ size }) => size > 0).sort((one, other) => one.at - other.at)) {
    if (from + size <= at) continue;
    if (from < at || from + size > file.size) wrong();
    parts.push(file.slice(at, from), by ?? new Uint8Array(size));
    at = from + size;
  }
  return new Blob([...parts, file.slice(at)], { type: file.type });
}

/** The boxes of a file, without reading what is in them. */
async function outermost(file: Blob): Promise<Box[]> {
  const boxes: Box[] = [];
  for (let at = 0; at + 8 <= file.size;) {
    const view = new DataView(await file.slice(at, at + 16).arrayBuffer());
    const long = view.getUint32(0);
    const head = long === 1 ? 16 : 8;
    const size = long === 1 ? Number(view.getBigUint64(8)) : long || file.size - at;
    if (size < head) wrong();
    boxes.push({ kind: lettersAt(view, 4), from: at, at: at + head, end: Math.min(at + size, file.size) });
    at += size;
  }
  return boxes;
}

const FREE = Uint8Array.of(0x66, 0x72, 0x65, 0x65);
/** A box that is there and holds nothing. */
const emptied = ({ from, at, end }: Box): Over[] => [{ at: from + 4, size: 4, by: FREE }, { at, size: end - at }];
const MOST = 256 * 1024 * 1024;

/** What a picture or a film is shown by. Anything else beside it was put there by a camera or an app. */
const SHOWN = /^(?:ftyp|styp|etyp|mini|meta|mdat|moov|moof|mfra|sidx|ssix|prft|emsg|pdin)$/u;
/** What is not shown. At the end of the file nothing comes after it that would move, so there it is cut off. */
function beside(all: Box[]): Over[] {
  const last = all.map(({ kind }) => SHOWN.test(kind)).lastIndexOf(true);
  if (last < 0) wrong();
  const tail = all[last + 1];
  return [
    ...all.slice(0, last).filter(({ kind }) => !SHOWN.test(kind)).flatMap((box) => emptied(box)),
    ...(tail ? [{ at: tail.from, size: all.at(-1)!.end - tail.from, by: new Uint8Array(0) }] : []),
  ];
}

/** HEIC and AVIF: what is no picture has a name of its own among the parts. */
async function inStill(file: Blob): Promise<Over[]> {
  const all = await outermost(file);
  const meta = all.find(({ kind }) => kind === 'meta');
  // A few seconds of film behind the photo, on Android phones, know where they were taken as well.
  const over = beside(all);
  // A picture that moves is described like a film.
  over.push(...await inMoov(file, all));
  if (!meta) return over;
  if (meta.end - meta.at > MOST) wrong();
  const view = new DataView(await file.slice(meta.at, meta.end).arrayBuffer());
  const within = boxesIn(view, 4, view.byteLength);
  const iloc = within.find(({ kind }) => kind === 'iloc');
  const iinf = within.find(({ kind }) => kind === 'iinf');
  if (!iloc || !iinf) return over;
  const idat = within.find(({ kind }) => kind === 'idat');
  const places = placesOf(view, iloc, idat && { ...idat, at: idat.at + meta.at });
  for (const { kind, at } of boxesIn(view, iinf.at + (view.getUint8(iinf.at) ? 8 : 6), iinf.end)) {
    const version = view.getUint8(at);
    if (kind !== 'infe' || version < 2) continue;
    const id = reader(view, at + 4)(version === 2 ? 2 : 4);
    if (/^(?:Exif|mime|uri )$/u.test(lettersAt(view, at + (version === 2 ? 8 : 10)))) over.push(...places.get(id) ?? []);
  }
  return over;
}

/** MP4 and MOV. */
async function inFilm(file: Blob): Promise<Over[]> {
  const all = await outermost(file);
  return [...beside(all), ...all.filter(({ kind }) => kind === 'meta').flatMap((box) => emptied(box)), ...await inMoov(file, all)];
}

/** What a film says of itself and of its tracks. */
const TOLD = /^(?:mvhd|trak|mvex|iods|cmov|rmra|pssh|ctab|clip)$/u;
async function inMoov(file: Blob, all: Box[]): Promise<Over[]> {
  const over: Over[] = [];
  for (const box of all) {
    if (box.kind !== 'moov') continue;
    if (box.end - box.at > MOST) wrong();
    const view = new DataView(await file.slice(box.at, box.end).arrayBuffer());
    const there = (places: Over[]) => over.push(...places.map((place) => ({ ...place, at: place.at + box.at })));
    /** When it was made and last changed. */
    const time = ({ at }: Box) => there([{ at: at + 4, size: view.getUint8(at) ? 16 : 8 }]);
    for (const one of boxesIn(view, 0, view.byteLength)) {
      // Cameras in cars have boxes of their own here, such as one that lists where they drove.
      if (!TOLD.test(one.kind)) there(emptied(one));
      if (one.kind === 'mvhd') time(one);
      if (one.kind !== 'trak') continue;
      const its = boxesIn(view, one.at, one.end);
      const mdia = its.find(({ kind }) => kind === 'mdia');
      const inside = mdia ? boxesIn(view, mdia.at, mdia.end) : [];
      const hdlr = inside.find(({ kind }) => kind === 'hdlr');
      // Some cameras write where they are along with the film, many times a second.
      if (hdlr && lettersAt(view, hdlr.at + 8) === 'meta') {
        const samples = samplesOf(view, inside);
        over.push(...samples);
        there(emptied(one));
        continue;
      }
      for (const box of its) {
        if (/^(?:udta|meta|uuid)$/u.test(box.kind)) there(emptied(box));
        if (box.kind === 'tkhd') time(box);
      }
      for (const box of inside) if (box.kind === 'mdhd') time(box);
    }
  }
  return over;
}

/** Where in the file everything of one track lies. */
function samplesOf(view: DataView, inside: Box[]): Place[] {
  const within = (boxes: Box[], kind: string) => { const box = boxes.find((one) => one.kind === kind); return box ? boxesIn(view, box.at, box.end) : []; };
  const table = within(within(inside, 'minf'), 'stbl');
  const box = (...kinds: string[]) => table.find(({ kind }) => kinds.includes(kind)) ?? wrong();
  const [stsz, stsc, stco] = [box('stsz'), box('stsc'), box('stco', 'co64')];
  const all = view.getUint32(stsz.at + 4);
  const sizeAt = (index: number) => all || view.getUint32(stsz.at + 12 + index * 4);
  const count = view.getUint32(stsz.at + 8);
  const wide = stco.kind === 'co64' ? 8 : 4;
  const places: Place[] = [];
  let sample = 0;
  let run = 0;
  for (let index = 0; index < view.getUint32(stco.at + 4) && sample < count; index += 1) {
    // Each line of the list holds from one chunk until the next line's.
    while (run + 1 < view.getUint32(stsc.at + 4) && view.getUint32(stsc.at + 8 + (run + 1) * 12) <= index + 1) run += 1;
    let size = 0;
    for (let left = view.getUint32(stsc.at + 12 + run * 12); left > 0 && sample < count; left -= 1) { size += sizeAt(sample); sample += 1; }
    const at = stco.at + 8 + index * wide;
    places.push({ at: wide === 8 ? Number(view.getBigUint64(at)) : view.getUint32(at), size });
  }
  return places;
}
