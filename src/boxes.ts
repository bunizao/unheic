// What HEIC, AVIF, MP4 and MOV are all made of: boxes in boxes, ISO 14496-12.

/** A box: its four letters, where it begins, and where what it holds begins and ends. */
export interface Box { kind: string; from: number; at: number; end: number }
export interface Place { at: number; size: number }

export const lettersAt = (view: DataView, at: number) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
export const wrong = (): never => { throw new Error('Unheic cannot read this file'); };

export function boxesIn(view: DataView, from: number, to: number): Box[] {
  const boxes: Box[] = [];
  for (let at = from; at + 8 <= to;) {
    const long = view.getUint32(at);
    const head = long === 1 ? 16 : 8;
    const size = long === 1 ? Number(view.getBigUint64(at + 8)) : long || to - at;
    if (size < head || at + size > to) wrong();
    boxes.push({ kind: lettersAt(view, at + 4), from: at, at: at + head, end: at + size });
    at += size;
  }
  return boxes;
}

/** Numbers one after the other, as wide as the box says they are. */
export function reader(view: DataView, at: number) {
  const next = (bytes: number): number => {
    let sum = 0;
    for (let index = 0; index < bytes; index += 1) sum = sum * 256 + view.getUint8(at + index);
    at += bytes;
    return sum;
  };
  return next;
}

export function placesOf(view: DataView, { at }: Box, idat: Box | undefined): Map<number, Place[]> {
  const version = view.getUint8(at);
  const next = reader(view, at + 4);
  const [sizes, bases] = [next(1), next(1)];
  const places = new Map<number, Place[]>();
  for (let left = next(version < 2 ? 2 : 4); left > 0; left -= 1) {
    const id = next(version < 2 ? 2 : 4);
    const inside = version ? next(2) & 15 : 0;
    next(2);
    const base = next(bases >> 4) + (inside === 1 ? idat?.at ?? wrong() : 0);
    const parts: Place[] = [];
    for (let more = next(2); more > 0; more -= 1) {
      if (version) next(bases & 15);
      const from = base + next(sizes >> 4);
      parts.push({ at: from, size: next(sizes & 15) });
    }
    if (inside < 2) places.set(id, parts);
  }
  return places;
}
