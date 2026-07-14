import { chromium } from 'playwright';
import http from 'node:http';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, 'dist');
const proof = path.join(root, 'proof');
const tmp = path.join(root, '.proof-video');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webm': 'video/webm' };

function serve() {
  const server = http.createServer((req, res) => {
    const prefix = '/sub/path/';
    if (!req.url.startsWith(prefix)) {
      res.writeHead(302, { Location: prefix });
      res.end();
      return;
    }
    let rel = decodeURIComponent(req.url.slice(prefix.length).split('?')[0]);
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    const file = path.normalize(path.join(dist, rel));
    if (!file.startsWith(dist) || !existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(8080, () => resolve(server)));
}

async function pageShot(browser, name, query = '') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('requestfailed', (req) => errors.push(`${req.failure()?.errorText || 'failed'} ${req.url()}`));
  await page.goto(`http://localhost:8080/sub/path/${query}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(proof, name) });
  await page.close();
  if (errors.length) throw new Error(`${name}: ${errors.join('\n')}`);
}

async function record(browser, name, query, drive) {
  const dir = path.join(tmp, name);
  await mkdir(dir, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, recordVideo: { dir, size: { width: 1280, height: 720 } } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('requestfailed', (req) => errors.push(`${req.failure()?.errorText || 'failed'} ${req.url()}`));
  await page.goto(`http://localhost:8080/sub/path/${query}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await drive(page);
  await page.waitForTimeout(3500);
  await context.close();
  if (errors.length) throw new Error(`${name}: ${errors.join('\n')}`);
  const files = await readdir(dir);
  const webm = files.find((f) => f.endsWith('.webm'));
  await copyFile(path.join(dir, webm), path.join(proof, name));
}

mkdirSync(proof, { recursive: true });
await rm(tmp, { recursive: true, force: true });
const server = await serve();
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

try {
  await pageShot(browser, 'title.png');
  await pageShot(browser, 'gameplay.png', '?proof=gameplay');
  await pageShot(browser, 'game-over.png', '?proof=gameover');
  await record(browser, 'sonar.webm', '?proof=gameplay', async (page) => {
    await page.keyboard.press('Space');
    await page.waitForTimeout(250);
    await page.keyboard.press('ArrowLeft');
  });
  await record(browser, 'hunt.webm', '?proof=gameplay', async (page) => {
    await page.evaluate(() => {
      const g = window.__fathom;
      const p = g.predators.find((x) => x.kind === 'lantern');
      p.x = g.player.x + 110; p.y = g.player.y; p.mode = 'chase'; p.fix = { ...g.spawn }; p.alert = 0.5;
      g.player.g = 1;
    });
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(1000);
    await page.keyboard.press('Shift');
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.down('ArrowUp');
  });
} finally {
  await browser.close();
  server.close();
  await rm(tmp, { recursive: true, force: true });
}
