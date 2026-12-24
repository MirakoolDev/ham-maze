// Renders design/opensea/banner.html at each size given (default 2500x1042, 1400x400, 1920x1080, 2800x800) with a local headless Chrome or Edge.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const bin = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find((b) => fs.existsSync(b));
if (!bin) throw new Error('No Chrome or Edge found');
const sizes = process.argv.slice(2).length ? process.argv.slice(2) : ['2500x1042', '1400x400', '1920x1080', '2800x800'];
for (const size of sizes) {
const [w, h] = size.split('x');
const out = path.join(here, size === '2500x1042' ? 'banner.png' : `banner-${size}.png`);
execFileSync(bin, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--force-device-scale-factor=1',
  `--window-size=${w},${h}`, '--virtual-time-budget=8000', `--screenshot=${out}`, pathToFileURL(path.join(here, 'banner.html')).href + `?w=${w}&h=${h}`], { stdio: 'inherit' });
console.log('wrote', out, fs.statSync(out).size, 'bytes');
}
