// Run with pnpm exec electron build-assets/icon/export.cjs on any desktop platform.
// Use bundled Chromium for SVG filters and PNG encoding. No system image tools required.
const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');

const png = new Map();
const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const output = join(__dirname, 'png');
const userData = join(__dirname, '../../out/icon-export');
mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);
app.disableHardwareAcceleration();

function ico() {
  const images = sizes.filter(size => size <= 256);
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((size, index) => {
    const entry = 6 + 16 * index;
    header[entry] = header[entry + 1] = size % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.get(size).length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.get(size).length;
  });
  return Buffer.concat([header, ...images.map(size => png.get(size))]);
}

function chunk(name, data) {
  const header = Buffer.alloc(8);
  header.write(name, 'ascii');
  header.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([header, data]);
}

function icns() {
  const icons = { icp4: 16, ic11: 32, icp5: 32, ic12: 64, icp6: 64, ic07: 128,
    ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };
  return chunk('icns', Buffer.concat(Object.entries(icons).map(([name, size]) => chunk(name, png.get(size)))));
}

async function render(svg, dimensions) {
  const image = new Image();
  image.src = svg;
  await image.decode();
  return dimensions.map(size => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, size, size);
    if (!ctx.getImageData(size / 2, size / 2, 1, 1).data[3]) throw new Error('Empty icon');
    return canvas.toDataURL('image/png').split(',')[1];
  });
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await win.loadURL('about:blank');
  const uri = 'data:image/svg+xml;base64,' + readFileSync(join(__dirname, 'icon.svg')).toString('base64');
  const images = await win.webContents.executeJavaScript(
    '(' + render.toString() + ')(' + JSON.stringify(uri) + ',' + JSON.stringify(sizes) + ')'
  );
  mkdirSync(output, { recursive: true });
  sizes.forEach((size, i) => {
    png.set(size, Buffer.from(images[i], 'base64'));
    if (size !== 24 && size !== 48) writeFileSync(join(output, size + '.png'), png.get(size));
  });
  writeFileSync(join(__dirname, 'Tabula.ico'), ico());
  writeFileSync(join(__dirname, 'Tabula.icns'), icns());
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
