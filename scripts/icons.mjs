// Renders the PNG icons from brand/logo.svg. Run "npm run icons" after changing the logo.
import sharp from 'sharp';
import { readFileSync } from 'node:fs';

const svg = readFileSync('brand/logo.svg', 'utf8');
const square = svg.replace(/ rx="\d+"/, '');
const render = (s, size, file) => sharp(Buffer.from(s), { density: 600 }).resize(size, size).png({ compressionLevel: 9 }).toFile(`brand/${file}`);
await render(svg, 192, 'icon-192.png');
await render(svg, 512, 'icon-512.png');
await render(square, 180, 'apple-touch-icon.png');
// Android crops maskable icons, so the drawing needs more space around it.
const padded = square.replace(/(<rect[^>]*>)([\s\S]*)<\/svg>/, '$1<g transform="translate(9.6 9.6) scale(.7)">$2</g></svg>');
await render(padded, 512, 'icon-maskable.png');
