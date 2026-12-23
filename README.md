# Unheic

Opens HEIC photos in the browser, using the HEVC decoder the system already has. No WebAssembly, no server, no dependencies.

```sh
npm install unheic
```

```js
import { convertHeic, isHeic } from 'unheic';

if (await isHeic(file)) {
  const jpeg = await convertHeic(file, { maxEdge: 2400 });
}
```

## How it works

A HEIC photo is a still of HEVC video, usually cut into tiles. Only Safari opens one as a picture, but other browsers do play HEVC, with the decoder of the system or the graphics card.

So Unheic reads the file, writes the tiles into a small MP4 in memory with one tile a second, seeks through it in a hidden `<video>`, and draws each tile to its place on a canvas. In Safari it lets the browser open the photo.

The usual way is to ship [libheif](https://github.com/strukturag/libheif) as WebAssembly. That works everywhere, but adds a large download and an LGPL library with an HEVC decoder of its own.

## Where it works

| Browser | |
| --- | --- |
| Firefox 162, Linux with FFmpeg | Tested |
| Safari | Opens HEIC by itself |
| Chrome 159, macOS | Tested |
| Chrome and Edge, Windows and Android | Should work where HEVC video plays. Not tested yet |
| Any browser without HEVC | `openHeic` and `convertHeic` reject. Ask for a JPEG |

A 12-megapixel photo took half a second to a second in Chrome, and about a second in Firefox. Rotated, mirrored and cropped photos, 10-bit photos and Display P3 colors are handled. Colors come out as sRGB.

If your page has a Content Security Policy, it needs `media-src blob:`.

## API

- `isHeic(blob)`: whether a file is HEIC, judged by its content. On Windows a `.heic` file often has no type.
- `convertHeic(blob, { type, quality, maxEdge })`: a JPEG, WebP or PNG `Blob`. No metadata is carried over. A type the browser cannot write comes back as PNG, as with `canvas.toBlob`.
- `openHeic(blob)`: a canvas with the photo in full size.
- `canOpen()`: whether the browser says it plays HEVC. A quick hint, not a promise.

For a file picker, use `accept="image/*,.heic,.heif"`. In Safari leave it at `image/*`, or it turns other pictures into HEIC.

## Removing metadata

```js
import { clean } from 'unheic/clean';

const safe = await clean(file);
```

Removes location, time, device and the like from a photo or video without encoding it again. It works in browsers, and in Node, Bun, Deno and Workers.

| Kind | Removed | Kept |
| --- | --- | --- |
| JPEG, PNG, WebP, GIF | EXIF, XMP, IPTC, comments, times, pictures appended to the first | Orientation, color profile |
| HEIC, AVIF | EXIF, XMP, the video of a motion photo, and what a phone's maker adds | The pictures, at the same place in the file |
| MP4, MOV, M4A | Location, device, titles, times, metadata tracks such as GoPro's GPS, and boxes that only the camera's maker knows | Video and sound |

- Other kinds, such as WebM, MP3, SVG and PDF, come back unchanged.
- A damaged file makes it reject. Decide for yourself whether to refuse the file or encode it again.
- Copyright and author fields are removed as well.
- HDR gain maps stored as a second picture in a JPEG are removed. The photo is still there, in standard range.
- In Bun, pass a `Blob` in memory, not `Bun.file()`.

## Development

```sh
bun install
bun test
bun run demo
```

The package has no dependencies. For a development one: first look whether the platform or something already installed does it. Take the newest major version; if something holds it back, say what in `.github/dependabot.yml`. Say in the pull request what the package is for.

## License

MIT. Unheic contains no HEVC decoder.
