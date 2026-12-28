// Build all app icons from one square source image.
// Usage: npm run icons        (reads build/icon.png)
//        node scripts/make-icons.mjs <path-to-png>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(root, "build", "icon.png");

let source;
if (!fs.existsSync(sourcePath)) {
  console.warn(`Icon source not found: ${sourcePath}. Generating a default icon.`);
  const size = 512;
  const png = new PNG({ width: size, height: size });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 0x25;
    png.data[i + 1] = 0x63;
    png.data[i + 2] = 0xeb;
    png.data[i + 3] = 255;
  }
  source = png;
} else {
  source = PNG.sync.read(fs.readFileSync(sourcePath));
}

function cropSquare(img) {
  const side = Math.min(img.width, img.height);
  if (img.width === img.height) return img;
  const out = new PNG({ width: side, height: side });
  const ox = Math.floor((img.width - side) / 2);
  const oy = Math.floor((img.height - side) / 2);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const si = ((y + oy) * img.width + (x + ox)) * 4;
      const di = (y * side + x) * 4;
      out.data[di] = img.data[si];
      out.data[di + 1] = img.data[si + 1];
      out.data[di + 2] = img.data[si + 2];
      out.data[di + 3] = img.data[si + 3];
    }
  }
  return out;
}

function resize(img, size) {
  const out = new PNG({ width: size, height: size });
  const sw = img.width;
  const sh = img.height;
  for (let y = 0; y < size; y++) {
    const y0 = Math.floor((y * sh) / size);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / size));
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor((x * sw) / size);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / size));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * sw + sx) * 4;
          const pa = img.data[i + 3] / 255;
          r += img.data[i] * pa;
          g += img.data[i + 1] * pa;
          b += img.data[i + 2] * pa;
          a += pa;
          n++;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        out.data[o] = Math.round(r / a);
        out.data[o + 1] = Math.round(g / a);
        out.data[o + 2] = Math.round(b / a);
      }
      out.data[o + 3] = Math.round((a / n) * 255);
    }
  }
  return out;
}

function circleMask(img) {
  const size = img.width;
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - r;
      const dy = y + 0.5 - r;
      const d = Math.sqrt(dx * dx + dy * dy);
      const i = (y * size + x) * 4;
      if (d > r) {
        img.data[i + 3] = 0;
      } else if (d > r - 0.7) {
        img.data[i + 3] = Math.round(img.data[i + 3] * (r - d) / 0.7);
      }
    }
  }
  return img;
}

function centeredOnWhite(inner, canvasSize, scale) {
  const out = new PNG({ width: canvasSize, height: canvasSize });
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 255;
    out.data[i + 1] = 255;
    out.data[i + 2] = 255;
    out.data[i + 3] = 255;
  }
  const innerSize = Math.round(canvasSize * scale);
  const placed = resize(inner, innerSize);
  const off = Math.floor((canvasSize - innerSize) / 2);
  for (let y = 0; y < innerSize; y++) {
    for (let x = 0; x < innerSize; x++) {
      const si = (y * innerSize + x) * 4;
      const di = ((y + off) * canvasSize + (x + off)) * 4;
      const pa = placed.data[si + 3] / 255;
      out.data[di] = Math.round(placed.data[si] * pa + out.data[di] * (1 - pa));
      out.data[di + 1] = Math.round(placed.data[si + 1] * pa + out.data[di + 1] * (1 - pa));
      out.data[di + 2] = Math.round(placed.data[si + 2] * pa + out.data[di + 2] * (1 - pa));
    }
  }
  return out;
}

function writePng(file, png) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, PNG.sync.write(png));
  console.log("wrote", path.relative(root, file));
}

function icoBmpEntry(png) {
  const size = png.width;
  const xor = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const srcRow = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const si = (srcRow * size + x) * 4;
      const di = (y * size + x) * 4;
      xor[di] = png.data[si + 2];
      xor[di + 1] = png.data[si + 1];
      xor[di + 2] = png.data[si];
      xor[di + 3] = png.data[si + 3];
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskRow * size);
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(xor.length + mask.length, 20);
  return Buffer.concat([header, xor, mask]);
}

function buildIco(square) {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const entries = sizes.map((size) => {
    const png = resize(square, size);
    return {
      size,
      data: size >= 256 ? PNG.sync.write(png) : icoBmpEntry(png),
    };
  });
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = 6 + 16 * entries.length;
  const dirs = [];
  for (const e of entries) {
    const d = Buffer.alloc(16);
    d[0] = e.size === 256 ? 0 : e.size;
    d[1] = e.size === 256 ? 0 : e.size;
    d.writeUInt16LE(1, 4);
    d.writeUInt16LE(32, 6);
    d.writeUInt32LE(e.data.length, 8);
    d.writeUInt32LE(offset, 12);
    dirs.push(d);
    offset += e.data.length;
  }
  return Buffer.concat([header, ...dirs, ...entries.map((e) => e.data)]);
}

const square = cropSquare(source);

// Windows desktop build resources
fs.mkdirSync(path.join(root, "desktop", "build"), { recursive: true });
writePng(path.join(root, "desktop", "build", "icon.png"), resize(square, 512));
fs.writeFileSync(path.join(root, "desktop", "build", "icon.ico"), buildIco(square));
console.log("wrote desktop/build/icon.ico");

// Web favicon
writePng(path.join(root, "public", "favicon.png"), resize(square, 64));

// Android launcher icons
const densityBase = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
for (const [density, size] of Object.entries(densityBase)) {
  const dir = path.join(root, "android", "app", "src", "main", "res", `mipmap-${density}`);
  writePng(path.join(dir, "ic_launcher.png"), resize(square, size));
  writePng(path.join(dir, "ic_launcher_round.png"), circleMask(resize(square, size)));
  const fgSize = Math.round((size * 108) / 48);
  writePng(
    path.join(dir, "ic_launcher_foreground.png"),
    centeredOnWhite(square, fgSize, 0.62)
  );
}

console.log("Done.");
