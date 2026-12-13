import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const { LOCALAPPDATA, ProgramFiles } = process.env;
const chrome = [ProgramFiles, process.env['ProgramFiles(x86)'], LOCALAPPDATA]
  .filter(Boolean).map(dir => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'))
  .find(path => existsSync(path));
if (!chrome || !LOCALAPPDATA) throw new Error('Windows Chrome is required. For other browsers use npm run dev.');

// Use a stable origin and profile. A running desktop Chrome would otherwise
// take over the URL and ignore the new GPU selection flag.
const host = '127.0.0.1';
const port = 5189;
const url = `http://${host}:${port}/`;
const running = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) })
  .then(response => response.text()).catch(() => '');
if (!running.includes('<title>PIU 3D Autoplay Viewer</title>')) {
  const server = await createServer({ server: { host, port, strictPort: true, open: false } });
  await server.listen();
  server.printUrls();
}
const browser = spawn(chrome, [
  `--user-data-dir=${join(LOCALAPPDATA, 'PIU-3D-Autoplay', 'Chrome')}`,
  '--force-high-performance-gpu', '--no-first-run', '--no-default-browser-check',
  `--app=${url}`,
], { detached: true, stdio: 'ignore' });
browser.unref();
