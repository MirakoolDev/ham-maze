// Dev:   node build.mjs --dev   -> serves www/ on http://localhost:5173 with rebuild on save
// Build: node build.mjs         -> dist/index.html (self-contained), dist/admin.html, dist/deploy.html, dist/leaderboard.html
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const dev = process.argv.includes('--dev');
const tpl = fs.readFileSync('src/index.html', 'utf8');
const loader = { '.jpg': 'dataurl', '.png': 'dataurl', '.otf': 'dataurl', '.mp3': 'dataurl' };
const fill = (html, css, js) => html.replace('<!--CSS-->', () => css).replace('<!--JS-->', () => js);

if (dev) {
  fs.mkdirSync('www', { recursive: true });
  const writeHtml = () => {
    const h = fill(fs.readFileSync('src/index.html', 'utf8'), '<link rel="stylesheet" href="/ui.css">', '<script src="/main.js"></script>');
    fs.writeFileSync('www/index.html', h);
    fs.writeFileSync('www/practice.html', h); // /practice.html locally (esbuild's server has no clean URLs)
  };
  const writeAdmin = () => fs.writeFileSync('www/admin.html', fill(fs.readFileSync('src/admin.html', 'utf8'), '', '<script src="admin.js"></script>'));
  const writeDeploy = () => fs.writeFileSync('www/deploy.html', fill(fs.readFileSync('src/deploy.html', 'utf8'), '', '<script src="deploy.js"></script>'));
  const writeLeaderboard = () => fs.writeFileSync('www/leaderboard.html', fill(fs.readFileSync('src/leaderboard.html', 'utf8'), '', '<script src="leaderboard.js"></script>'));
  fs.copyFileSync('assets/favicon.png', 'www/favicon.png');
  fs.copyFileSync('assets/favicon-180.png', 'www/favicon-180.png');
  fs.mkdirSync('www/brand', { recursive: true });
  for (const [from, to] of [['logo.png', 'logo.png'], ['bread-island.otf', 'bread-island.otf'], ['cabinet-grotesk.otf', 'cabinet-grotesk.otf'], ['concrete_albedo.jpg', 'concrete.jpg']]) fs.copyFileSync(`assets/${from}`, `www/brand/${to}`);
  fs.mkdirSync('www/models', { recursive: true });
  for (const f of ['runner.glb', 'runner-clips.json']) fs.copyFileSync(`assets/${f}`, `www/models/${f}`);
  writeHtml(); writeAdmin(); writeDeploy(); writeLeaderboard();
  const ctx = await esbuild.context({
    entryPoints: [{ in: 'src/boot.js', out: 'main' }, 'src/ui.css', 'src/admin.js', 'src/deploy.js', 'src/leaderboard.js'], bundle: true, outdir: 'www', format: 'iife', sourcemap: true, logLevel: 'info', loader,
    plugins: [{ name: 'html', setup(b) { b.onEnd(() => { writeHtml(); writeAdmin(); writeDeploy(); writeLeaderboard(); }); } }],
  });
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: 'www', port: 5173 });
  console.log(`dev server on http://localhost:${port}`);
} else {
  const r = await esbuild.build({
    entryPoints: ['src/boot.js'], bundle: true, minify: true, format: 'iife', write: false, legalComments: 'none', target: 'es2020', loader,
  });
  const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = fs.readFileSync('src/ui.css', 'utf8');
  fs.mkdirSync('dist', { recursive: true });
  fs.copyFileSync('assets/favicon.png', 'dist/favicon.png');
  fs.copyFileSync('assets/favicon-180.png', 'dist/favicon-180.png');
  const full = fill(tpl, `<style>\n${css}\n</style>`, `<script>\n${js}\n</script>`);
  fs.writeFileSync('dist/index.html', full); // self-hosting (your own site)
  fs.writeFileSync('dist/practice.html', full); // /practice: the same game; it reads the path and stays off-chain
  // the runner (third person) loads from /models beside the page
  fs.mkdirSync('dist/models', { recursive: true });
  for (const f of ['runner.glb', 'runner-clips.json']) fs.copyFileSync(`assets/${f}`, `dist/models/${f}`);
  // the polaroid cover the lobby shows while one is still developing (a small copy of the IPFS cover.png)
  fs.mkdirSync('dist/pfp', { recursive: true });
  fs.copyFileSync('assets/pfp-cover.jpg', 'dist/pfp/cover.jpg');
  // an https copy of the unrevealed metadata, for marketplaces whose IPFS fetch stalls (setPlaceholderURI can point here)
  const ph = JSON.parse(fs.readFileSync('assets/pfp-placeholder.json', 'utf8'));
  fs.writeFileSync('dist/pfp/placeholder.json', JSON.stringify({ ...ph, image: 'https://www.ham3d.fun/pfp/cover.png' }));
  fs.copyFileSync('assets/pfp-cover.png', 'dist/pfp/cover.png');
  // revealed metadata, served from the site while IPFS has no providers: <row>.json, images via the /pfp/img proxy
  fs.mkdirSync('dist/pfp/meta', { recursive: true });
  JSON.parse(fs.readFileSync('assets/pfp-meta.json', 'utf8')).forEach((m, row) => fs.writeFileSync(`dist/pfp/meta/${row}.json`,
    JSON.stringify({ ...m, image: m.image.replace(/^ipfs:\/\/[^/]+\//, 'https://www.ham3d.fun/pfp/img/') })));
  // small thumbnails of every polaroid (96 px webp, ~5 KB) for the lobby's polaroid list: <row as 4 digits>.webp
  fs.cpSync('assets/pfp-thumbs', 'dist/pfp/thumb', { recursive: true });
  // claude.ai artifact: the host supplies the document skeleton, so drop ours.
  const artifact = full
    .replace(/<!doctype html>\s*|<\/?html[^>]*>\s*|<\/?head>\s*|<\/?body>\s*/gi, '')
    .replace(/<meta charset[^>]*>\s*|<meta name="viewport"[^>]*>\s*/gi, '')
    .replace(/<title>[^<]*<\/title>/, (t) => `${t}\n<meta name="claude:viewport-fit-sides" content="cover">`);
  fs.writeFileSync('dist/artifact.html', artifact);
  // admin page: wallet sign-in + contract settings (served at /admin on Vercel)
  const ra = await esbuild.build({ entryPoints: ['src/admin.js'], bundle: true, minify: true, format: 'iife', write: false, legalComments: 'none', target: 'es2020' });
  const ajs = ra.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  fs.writeFileSync('dist/admin.html', fill(fs.readFileSync('src/admin.html', 'utf8'), '', `<script>\n${ajs}\n</script>`));
  // deploy sandbox: connect a wallet, sign and send the contract deploy transaction yourself (served at /deploy)
  const rd = await esbuild.build({ entryPoints: ['src/deploy.js'], bundle: true, minify: true, format: 'iife', write: false, legalComments: 'none', target: 'es2020' });
  const djs = rd.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  fs.writeFileSync('dist/deploy.html', fill(fs.readFileSync('src/deploy.html', 'utf8'), '', `<script>\n${djs}\n</script>`));
  // leaderboard: read-only, no wallet needed (served at /leaderboard)
  const rl = await esbuild.build({ entryPoints: ['src/leaderboard.js'], bundle: true, minify: true, format: 'iife', write: false, legalComments: 'none', target: 'es2020' });
  const ljs = rl.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  fs.writeFileSync('dist/leaderboard.html', fill(fs.readFileSync('src/leaderboard.html', 'utf8'), '', `<script>\n${ljs}\n</script>`));
  // the story page (/story) and the NFT preview (/nfts): written as claude.ai artifacts (no skeleton
  // of their own), so wrap each in a real document here. They share design/nft/ham-art.js, the same
  // art the contracts are generated from. "Play" points at the game on this same domain.
  fs.copyFileSync('design/nft/ham-art.js', 'dist/ham-art.js');
  // the game's own brand files, so the pages look like the game: logo, fonts, title-screen concrete
  fs.mkdirSync('dist/brand', { recursive: true });
  for (const [from, to] of [['logo.png', 'logo.png'], ['bread-island.otf', 'bread-island.otf'], ['cabinet-grotesk.otf', 'cabinet-grotesk.otf'], ['concrete_albedo.jpg', 'concrete.jpg']]) fs.copyFileSync(`assets/${from}`, `dist/brand/${to}`);
  // the trailer's web copy (720p, recorded with node design/trailer/record.mjs --light) and its still before play
  fs.copyFileSync('assets/trailer-720.mp4', 'dist/trailer.mp4');
  fs.copyFileSync('assets/trailer-poster.jpg', 'dist/trailer-poster.jpg');
  // the first HAM's screens on the story page (Basement and DappRadar, from before B3 was retired)
  for (const f of ['ham-v1-basement.jpg', 'ham-v1-dappradar.jpg']) fs.copyFileSync(`assets/${f}`, `dist/${f}`);
  const page = (src, out, desc) => {
    let body = fs.readFileSync(src, 'utf8')
      .replace(/<meta name="claude:viewport-fit-sides"[^>]*>\s*/, '')
      .replaceAll('https://ham-maze.vercel.app', '/')
      .replaceAll('src="ham-art.js"', 'src="/ham-art.js"');
    const title = (body.match(/<title>([^<]*)<\/title>/) || [])[1] || 'HAM';
    body = body.replace(/<title>[^<]*<\/title>\s*/, ''); // moves to the head
    fs.writeFileSync(out, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<link rel="icon" href="/favicon.png">
<link rel="apple-touch-icon" href="/favicon-180.png">
<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style>
</head>
<body>
${body}
</body>
</html>
`);
  };
  page('site/story.html', 'dist/story.html', 'HAM is a daily maze shooter. Every run becomes a Score NFT, the top three split the pot, and nothing launches a new coin.');
  page('site/backers.html', 'dist/backers.html', 'Everyone who holds a HAM Backer Pass, by pass number and ENS name.');
  // the light/dark switch, on every HAM page with both themes (the NFT gallery is dark only)
  const sw = fs.readFileSync('src/theme-switch.html', 'utf8');
  for (const f of ['dist/story.html', 'dist/backers.html', 'dist/leaderboard.html']) {
    const h = fs.readFileSync(f, 'utf8'); if (!h.includes('</head>')) throw new Error(`${f}: no </head> for the theme switch`);
    fs.writeFileSync(f, h.replace('</head>', `${sw}\n</head>`));
  }
  page('site/nfts.html', 'dist/nfts.html', 'The HAM NFTs: Scores drawn from the day\'s real maze, and Power-Up guns sold in sealed packs.');
  // Share cards: every public page gets the same 1200x630 image (assets/og.png, rendered from
  // design/og/og.html) plus its own title and description, so links unfurl on X, Discord and Telegram.
  const SITE = 'https://ham3d.fun';
  fs.copyFileSync('assets/og.png', 'dist/og.png');
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  for (const [file, route, desc] of [
    ['dist/index.html', '/', 'A daily maze shooter. Everyone gets the same maze; reach the monolith fastest and the top three split the pot. Every run is an NFT you keep.'],
    ['dist/practice.html', '/practice', 'Practice today\'s HAM maze: same maze, same sentries, no wallet and no pot. Learn the route, then play for it.'],
    ['dist/leaderboard.html', '/leaderboard', 'The HAM Table: every runner of the day\'s maze, ranked, the pot and where it goes, any day you pick.'],
    ['dist/story.html', '/story', 'HAM is a daily maze shooter. Every run becomes a Score NFT, the top three split the pot, and nothing launches a new coin.'],
    ['dist/backers.html', '/backers', 'Everyone who holds a HAM Backer Pass, by pass number and ENS name.'],
    ['dist/nfts.html', '/nfts', 'The HAM NFTs: Scores drawn from the day\'s real maze, and Power-Up guns sold in sealed packs.'],
  ]) {
    let html = fs.readFileSync(file, 'utf8');
    const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || 'HAM';
    html = html.replace(/<meta name="description"[^>]*>\s*/g, '');
    const tags = [
      `<meta name="description" content="${esc(desc)}">`,
      `<meta property="og:type" content="website">`,
      `<meta property="og:site_name" content="HAM">`,
      `<meta property="og:url" content="${SITE}${route}">`,
      `<meta property="og:title" content="${esc(title)}">`,
      `<meta property="og:description" content="${esc(desc)}">`,
      `<meta property="og:image" content="${SITE}/og.png">`,
      `<meta property="og:image:width" content="1200">`,
      `<meta property="og:image:height" content="630">`,
      `<meta property="og:image:alt" content="HAM: Everyone gets the same maze. A pink monolith rising out of a pink and blue concrete maze.">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${esc(title)}">`,
      `<meta name="twitter:description" content="${esc(desc)}">`,
      `<meta name="twitter:image" content="${SITE}/og.png">`,
    ].join('\n');
    fs.writeFileSync(file, html.replace(/<\/title>/, `</title>\n${tags}`));
  }
  for (const f of ['dist/index.html', 'dist/practice.html', 'dist/artifact.html', 'dist/admin.html', 'dist/deploy.html', 'dist/leaderboard.html', 'dist/story.html', 'dist/backers.html', 'dist/nfts.html']) console.log(`${f}  ${(fs.statSync(f).size / 1024).toFixed(0)} KB`);
}
