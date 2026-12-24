// Renders design/opensea/banner.html to banner.png (2500x1042) with a local headless Chrome or Edge.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const bin = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find((b) => fs.existsSync(b));
if (!bin) throw new Error('No Chrome or Edge found');
const out = path.join(here, 'banner.png');
execFileSync(bin, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--force-device-scale-factor=1',
  '--window-size=2500,1042', '--virtual-time-budget=8000', `--screenshot=${out}`, pathToFileURL(path.join(here, 'banner.html')).href], { stdio: 'inherit' });
console.log('wrote', out, fs.statSync(out).size, 'bytes');
