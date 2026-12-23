import { describe, expect, test } from 'bun:test';

import { isHeic, narrow, readHeic, standing } from '../src/heic.ts';

const joined = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const two = (...numbers: number[]) => Uint8Array.from(numbers.flatMap((number) => [number >> 8, number]));
const four = (...numbers: number[]) => Uint8Array.from(numbers.flatMap((number) => [number >>> 24, number >>> 16, number >>> 8, number]));
const letters = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'));
const box = (kind: string, ...parts: Uint8Array[]) => joined(four(joined(...parts).length + 8), letters(kind), ...parts);
const START = box('ftyp', letters('heic'), four(0), letters('mif1heic'));

/** A photo of six squares, three beside each other, the way an iPhone writes one. */
function photo(...turns: Uint8Array[]): { file: Uint8Array; squares: Uint8Array[] } {
  const squares = Array.from({ length: 6 }, (_, index) => new Uint8Array(3 + index).fill(index + 1));
  const kinds = [...squares.map(() => 'hvc1'), 'grid'];
  const truths = [box('hvcC', letters('how it is made')), box('ispe', four(0, 512, 512)), box('ispe', four(0, 1400, 1000)), box('colr', letters('prof'), letters('D\0i\0s\0p\0l\0a\0y\0 \0P\x003\0')), ...turns];
  const main = [3, 4, ...turns.map((_, index) => 5 + index)];
  const metaFor = (from: number) => {
    let at = from;
    return box('meta', four(0),
      box('hdlr', four(0, 0), letters('pict'), four(0, 0, 0), Uint8Array.of(0)),
      box('pitm', four(0), two(7)),
      box('iinf', four(0), two(7), ...kinds.map((kind, index) => box('infe', four(0x02000000), two(index + 1, 0), letters(kind), Uint8Array.of(0)))),
      box('iref', four(0), box('dimg', two(7, 6, 1, 2, 3, 4, 5, 6))),
      box('iprp', box('ipco', ...truths), box('ipma', four(0, 7), ...squares.map((_, index) => joined(two(index + 1), Uint8Array.of(2, 0x81, 2))), two(7), Uint8Array.of(main.length, ...main))),
      box('idat', Uint8Array.of(0, 0, 1, 2), two(1400, 1000)),
      box('iloc', four(0x01000000), Uint8Array.of(0x44, 0), two(7), ...squares.map(({ length }, index) => { at += length; return joined(two(index + 1, 0, 0, 1), four(at - length, length)); }), two(7, 1, 0, 1), four(0, 8)),
    );
  };
  const from = START.length + metaFor(0).length + 8;
  return { file: joined(START, metaFor(from), box('mdat', ...squares)), squares };
}

describe('a photo from an iPhone', () => {
  test('is told by how it begins, not by its name', async () => {
    expect(await isHeic(new Blob([START]))).toBe(true);
    expect(await isHeic(new Blob([box('ftyp', letters('avif'), four(0), letters('mif1miaf'))]))).toBe(false);
    expect(await isHeic(new Blob(['no']))).toBe(false);
  });

  test('becomes a film of its squares', () => {
    const { file, squares } = photo();
    const { film, ...still } = readHeic(file);
    expect(still).toEqual({ w: 1400, h: 1000, square: { w: 512, h: 512 }, across: 3, count: 6, turns: [], wide: true });
    const text = Buffer.from(film).toString('latin1');
    expect(text).toContain('hvcChow it is made');
    // Where the film says its first square begins, it does.
    const at = Buffer.from(film).readUInt32BE(text.indexOf('stco') + 12);
    expect(film.subarray(at)).toEqual(joined(...squares));
    const sizes = text.indexOf('stsz') + 12;
    expect(squares.map((_, index) => Buffer.from(film).readUInt32BE(sizes + 4 + index * 4))).toEqual(squares.map(({ length }) => length));
  });

  test('stands the way it was held', () => {
    const point = ({ by: [a, b, c, d, e, f] }: ReturnType<typeof standing>, x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];
    const held = standing(readHeic(photo(box('irot', Uint8Array.of(3))).file));
    expect([held.w, held.h]).toEqual([1000, 1400]);
    // Turned to the left three times, what was on top is at the right.
    expect(point(held, 0, 0)).toEqual([1000, 0]);
    expect(point(held, 1400, 1000)).toEqual([0, 1400]);
    expect(point(standing(readHeic(photo(box('imir', Uint8Array.of(0))).file)), 10, 10)).toEqual([10, 990]);
    expect(point(standing(readHeic(photo(box('imir', Uint8Array.of(1))).file)), 10, 10)).toEqual([1390, 10]);
    const cut = standing(readHeic(photo(box('clap', four(1200, 1, 800, 1, 0, 1, 0, 1))).file));
    expect([cut.w, cut.h, ...point(cut, 100, 100)]).toEqual([1200, 800, 0, 0]);
  });

  test('that is broken is refused', () => {
    const { file } = photo();
    for (let length = 0; length < file.length; length += 1) expect(() => readHeic(file.slice(0, length))).toThrow();
  });

  test('keeps its greys, and its wide colours go where they belong', () => {
    const points = Uint8ClampedArray.of(0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255, 200, 100, 100, 9);
    narrow(points);
    expect([...points.slice(0, 12)]).toEqual([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
    expect([...points.slice(12)]).toEqual([215, 93, 97, 9]);
  });
});
