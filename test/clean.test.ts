import { describe, expect, test } from 'bun:test';

import { clean } from '../src/clean.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const joined = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts)) as Bytes;
const letters = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'));
const two = (...numbers: number[]) => Uint8Array.from(numbers.flatMap((number) => [number >> 8, number]));
const four = (...numbers: number[]) => Uint8Array.from(numbers.flatMap((number) => [number >>> 24, number >>> 16, number >>> 8, number]));
const box = (kind: string, ...parts: Uint8Array[]) => joined(four(joined(...parts).length + 8), letters(kind), ...parts);
const cleaned = async (...parts: Uint8Array[]) => new Uint8Array(await (await clean(new Blob([joined(...parts)], { type: 'image/x' }))).arrayBuffer());
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

/** On its side, and taken at SECRET. */
const EXIF = joined(letters('MM\0*'), four(8), two(2, 0x010f, 2), four(7, 38), two(0x0112, 3), four(1), two(6, 0), four(0), letters('SECRET\0'));
const plain = await new Bun.Image(await new Bun.Image(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')).resize(30, 20, { fit: 'fill' }).png().bytes()).png().bytes();
const as = async (kind: 'jpeg' | 'png' | 'webp') => new Uint8Array(await new Bun.Image(plain)[kind]().bytes()) as Bytes;

describe('what a camera wrote', () => {
  test('goes out of a JPEG, and it still stands upright', async () => {
    const photo = await as('jpeg');
    const part = (mark: number, said: Uint8Array) => joined(Uint8Array.of(0xff, mark), two(said.length + 2), said);
    const profile = part(0xe2, letters('ICC_PROFILE\0\x01\x01colours'));
    const told = [part(0xe1, joined(letters('Exif\0\0'), EXIF)), part(0xe1, letters('http://ns.adobe.com/xap/1.0/\0SECRET')), part(0xed, letters('Photoshop SECRET')), part(0xfe, letters('SECRET')), profile];
    // A second picture behind the first, as phones write it for bright screens.
    const bare = await cleaned(photo.subarray(0, 2), ...told, photo.subarray(2), photo, letters('SECRET'));
    expect(text(bare)).not.toContain('SECRET');
    expect(text(bare)).toContain('colours');
    expect(bare.length).toBe(photo.length + profile.length + 36);
    const { width, height } = await new Bun.Image(bare).metadata();
    expect([width, height].sort()).toEqual([20, 30]);
    expect(await cleaned(bare)).toEqual(bare);
    expect(await cleaned(photo)).toEqual(photo);
  });

  test('goes out of PNG, WebP and GIF', async () => {
    const png = await as('png');
    const chunk = (kind: string, said: Uint8Array) => joined(four(said.length), letters(kind), said, four(Bun.hash.crc32(joined(letters(kind), said))));
    const bare = await cleaned(png.subarray(0, 33), chunk('tEXt', letters('Comment\0SECRET')), chunk('eXIf', EXIF), png.subarray(33), letters('SECRET'));
    expect(text(bare)).not.toContain('SECRET');
    // What it wrote itself has the right sum.
    expect(text(bare)).toContain(text(chunk('eXIf', joined(letters('MM\0*'), four(8), two(1, 0x0112, 3), four(1), two(6, 0), four(0)))));
    expect((await new Bun.Image(bare).metadata()).format).toBe('png');

    const small = (number: number) => Uint8Array.from([number, number >> 8, number >> 16, number >>> 24]);
    const piece = (kind: string, said: Uint8Array) => joined(letters(kind), small(said.length), said, new Uint8Array(said.length % 2));
    const webp = await as('webp');
    const inside = joined(letters('WEBP'), piece('VP8X', Uint8Array.of(0x0c, 0, 0, 0, 29, 0, 0, 19, 0, 0)), webp.subarray(12), piece('EXIF', EXIF), piece('XMP ', letters('SECRET')));
    const web = await cleaned(letters('RIFF'), small(inside.length), inside);
    expect(text(web)).not.toContain('SECRET');
    expect(web[20]).toBe(8);
    expect(Buffer.from(web).readUInt32LE(4)).toBe(web.length - 8);
    expect(await cleaned(webp)).toEqual(webp);

    const gif = joined(letters('GIF89a'), Uint8Array.of(1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255));
    const again = joined(Uint8Array.of(0x21, 0xff, 11), letters('NETSCAPE2.0'), Uint8Array.of(3, 1, 0, 0, 0));
    const frame = Uint8Array.of(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b);
    expect(await cleaned(gif, again, Uint8Array.of(0x21, 0xfe, 6), letters('SECRET\0'), Uint8Array.of(0x21, 0xff, 11), letters('XMP DataXMP'), Uint8Array.of(6), letters('SECRET\0'), frame)).toEqual(joined(gif, again, frame));
  });

  test('is written over in HEIC and AVIF, where nothing may move', async () => {
    const start = box('ftyp', letters('avif'), four(0), letters('mif1'));
    const info = (id: number, kind: string) => box('infe', four(0x02000000), two(id, 0), letters(kind), Uint8Array.of(0));
    const metaAt = (at: number) => box('meta', four(0), box('iinf', four(0), two(2), info(1, 'av01'), info(2, 'Exif')), box('iloc', four(0), Uint8Array.of(0x44, 0), two(2), two(1, 0, 1), four(at, 7), two(2, 0, 1), four(at + 7, 6)));
    const at = start.length + metaAt(0).length + 8;
    const whole = joined(start, metaAt(at), box('mdat', letters('picture'), letters('SECRET')));
    expect(text(await cleaned(whole))).toBe(text(whole).replace('SECRET', '\0'.repeat(6)));
  });

  test('goes with the film behind a photo that moves', async () => {
    const start = box('ftyp', letters('heic'), four(0), letters('mif1'));
    const picture = box('mdat', letters('picture'));
    const film = box('mpvd', box('ftyp', letters('mp42'), four(0)), box('moov', box('udta', letters('+48.8+2.3/'))));
    expect(await cleaned(start, picture, film)).toEqual(joined(start, picture));
    expect(await cleaned(start, picture, film, box('sefd', letters('SECRET')))).toEqual(joined(start, picture));
    // With something shown behind it, nothing may move.
    const between = await cleaned(start, film, picture);
    expect(between).toHaveLength(start.length + film.length + picture.length);
    expect(text(between)).not.toMatch(/48\.8|mpvd/u);
    expect(text(between)).toEndWith(text(picture));
  });

  test('goes out of what a camera adds to a film for itself', async () => {
    const start = box('ftyp', letters('mp42'), four(0));
    const moov = box('moov', box('mvhd', four(0, 0, 0, 1000)), box('gps ', letters('SECRET')));
    const bare = await cleaned(start, box('free', letters('GPS SECRET')), moov, box('mdat', letters('film')), box('skip', letters('SECRET')));
    expect(text(bare)).not.toContain('SECRET');
    expect(text(bare)).toEndWith('mdatfilm');
  });

  test('is written over in a film, and so is a track that says where it went', async () => {
    const start = box('ftyp', letters('qt  '), four(0));
    const track = (kind: string, from: number, sizes: number[]) => box('trak',
      box('tkhd', four(1, 7, 7, 1)),
      box('mdia', box('mdhd', four(0, 7, 7, 1000)), box('hdlr', four(0, 0), letters(kind)), box('minf', box('stbl',
        box('stsc', four(0, 1, 1, sizes.length, 1)), box('stsz', four(0, 0, sizes.length, ...sizes)), box('stco', four(0, 1, from))))));
    const moovAt = (at: number) => box('moov', box('mvhd', four(0, 7, 7, 1000)), track('vide', at, [4]), track('meta', at + 4, [3, 3]), box('udta', letters('+48.8+2.3/')));
    const at = start.length + moovAt(0).length + 8;
    const whole = joined(start, moovAt(at), box('mdat', letters('filmSECRET')));
    const bare = await cleaned(whole);
    expect(bare).toHaveLength(whole.length);
    expect(text(bare)).not.toMatch(/SECRET|48\.8|udta/u);
    expect(text(bare)).toContain('film');
    expect(text(bare).match(/trak/gu)).toHaveLength(1);
    expect(text(bare)).not.toContain(text(four(7)));
  });

  test('leaves alone what it does not know, and refuses what is broken', async () => {
    const paper = new Blob(['%PDF-1.7 SECRET']);
    expect(await clean(paper)).toBe(paper);
    const photo = await as('jpeg');
    // Cut off in the middle of the picture, which browsers still show.
    expect(await cleaned(photo.subarray(0, -9))).toHaveLength(photo.length - 9);
    expect(clean(new Blob([photo.subarray(0, 40)]))).rejects.toThrow();
  });
});
