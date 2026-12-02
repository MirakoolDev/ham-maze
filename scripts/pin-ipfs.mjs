// Puts the PFP's two IPFS folders on 4EVERLAND and checks them.
// The folder CIDs are computed locally first (design/pfp/out/ipfs/cids.json) with the settings 4EVERLAND uses
// (CIDv1, raw leaves, 256 KiB chunks), so the metadata can point at the images before anything is uploaded.
//   node scripts/pin-ipfs.mjs upload   uploads every file into the bucket as images/<file> and metadata/<file>
//                                      (finished files are skipped, so it can be stopped and run again)
//   node scripts/pin-ipfs.mjs check    asks gateways for a few files under each folder CID
// After the upload, snapshot the two folders in the 4EVERLAND console (Bucket > select folder > Snapshot >
// Publish); each snapshot CID must equal the one in cids.json.
// Reads EVERLAND_ACCESS_KEY / EVERLAND_SECRET_KEY / EVERLAND_BUCKET from .env.local and prints no keys.
import fs from 'node:fs';
import path from 'node:path';
import { S3Client, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

const DIR = 'design/pfp/out/ipfs';
const cids = JSON.parse(fs.readFileSync(path.join(DIR, 'cids.json'), 'utf8'));
const env = Object.fromEntries(
  (fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8') : '').split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]),
);
const cmd = process.argv[2] || 'check';

async function upload() {
  const missing = ['EVERLAND_ACCESS_KEY', 'EVERLAND_SECRET_KEY', 'EVERLAND_BUCKET'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`missing in .env.local: ${missing.join(', ')}`);
  const s3 = new S3Client({ endpoint: 'https://endpoint.4everland.co', region: 'us-west-2', forcePathStyle: true,
    credentials: { accessKeyId: env.EVERLAND_ACCESS_KEY, secretAccessKey: env.EVERLAND_SECRET_KEY } });
  const Bucket = env.EVERLAND_BUCKET;
  for (const Key of ['car-test/metadata.car', 'car-test/metadata-ct.car', 'car-test/900.json', 'car-test/0900.png']) {
    await s3.send(new DeleteObjectCommand({ Bucket, Key })).catch(() => {});   // leftovers from the CAR test
  }
  const type = (n) => (n.endsWith('.png') ? 'image/png' : 'application/json');
  const jobs = [];
  for (const folder of ['metadata', 'images']) {
    for (const n of fs.readdirSync(path.join(DIR, folder)).sort()) jobs.push([folder, n]);
  }
  let done = 0, skipped = 0, i = 0;
  const worker = async () => {
    while (i < jobs.length) {
      const [folder, n] = jobs[i++];
      const Key = `${folder}/${n}`;
      const file = path.join(DIR, folder, n);
      const size = fs.statSync(file).size;
      const have = await s3.send(new HeadObjectCommand({ Bucket, Key })).catch(() => null);
      if (have && have.ContentLength === size) { skipped++; continue; }
      for (let tries = 0; ; tries++) {
        try {
          await s3.send(new PutObjectCommand({ Bucket, Key, Body: fs.readFileSync(file), ContentType: type(n) }));
          break;
        } catch (e) { if (tries >= 4) throw e; await new Promise((r) => setTimeout(r, 2000 * (tries + 1))); }
      }
      if (++done % 50 === 0) console.log(`  uploaded ${done} (skipped ${skipped}) of ${jobs.length}`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  console.log(`upload finished: ${done} uploaded, ${skipped} already there, ${jobs.length} files in all`);
  console.log(`Now snapshot both folders in the 4EVERLAND console. Expected CIDs:\n  images    ${cids.images}\n  metadata  ${cids.metadata}`);
}

async function check() {
  const probes = [
    ['placeholder', `${cids.metadata}/placeholder.json`], ['metadata 900', `${cids.metadata}/900.json`],
    ['cover', `${cids.images}/cover.png`], ['image 0900', `${cids.images}/0900.png`],
  ];
  for (const gw of ['https://ipfs.4everland.io/ipfs/', 'https://dweb.link/ipfs/']) {
    for (const [label, p] of probes) {
      const r = await fetch(gw + p, { method: 'HEAD', signal: AbortSignal.timeout(30000) }).catch((e) => ({ status: e.name }));
      console.log(`${r.status === 200 ? '✓' : '·'} ${new URL(gw).host.padEnd(18)} ${label} (${r.status})`);
    }
  }
  console.log(`\nDeploy page values:\n  placeholder  ${cids.placeholderURI}\n  metadata     ${cids.baseURI}`);
}

if (cmd === 'upload') await upload();
else await check();
