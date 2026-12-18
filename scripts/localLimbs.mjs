import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const local = path => fileURLToPath(new URL('../.local-limbs/' + path, import.meta.url));
const python = local(process.platform === 'win32' ? 'env/Scripts/python.exe' : 'env/bin/python');
const script = fileURLToPath(new URL('./predict_limbs.py', import.meta.url));

function install(server) {
  if (!existsSync(python) || !existsSync(local('models/model-config.yaml'))) return;
  // One warm interpreter per server. Serialize requests so responses cannot cross charts.
  let child, active, timer;
  const waiting = [];
  function stop() {
    clearTimeout(timer);
    child?.kill();
    child = undefined;
    active?.res.writeHead(503).end();
    active = undefined;
    for (const job of waiting.splice(0)) job.res.writeHead(503).end();
  }
  function next() {
    if (active) return;
    clearTimeout(timer);
    while (waiting.length && waiting[0].res.destroyed) waiting.shift();
    active = waiting.shift();
    if (!active) {
      timer = setTimeout(stop, 300000);
      timer.unref();
      return;
    }
    if (!child) {
      const proc = child = spawn(python, ['-B', '-u', script], {
        stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
      });
      const fail = () => { if (child === proc) stop(); };
      proc.once('exit', fail);
      proc.once('error', fail);
      proc.stdin.on('error', fail);
      createInterface({ input: proc.stdout }).on('line', line => {
        if (child !== proc || !active) return;
        if (!/^"[LR]+"$/.test(line)) active.res.writeHead(503).end();
        else active.res.end(line);
        active = undefined;
        next();
      });
    }
    timer = setTimeout(stop, 45000);
    child.stdin.write(active.body + '\n');
  }
  server.httpServer?.once('close', stop);
  server.middlewares.use('/__local_limbs', async (req, res) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
        || req.method !== 'POST' || req.headers['content-type'] !== 'application/json'
        || req.headers['sec-fetch-site'] !== 'same-origin') {
      res.writeHead(403).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 3000000) return res.writeHead(413).end();
      }
      if (waiting.length >= 4) return res.writeHead(503).end();
      waiting.push({ body: JSON.stringify(JSON.parse(body)), res });
      next();
    } catch {
      res.writeHead(400).end();
    }
  });
}

export function localLimbs() {
  return {
    name: 'local-limbs',
    config() {
      return {
        define: { 'import.meta.env.PIU_LOCAL_LIMBS': JSON.stringify(existsSync(python)) },
        server: {
          watch: { ignored: ['**/.local-limbs/**'] },
          fs: { deny: [
            '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
            '**/.local-limbs/**', '**/.local-avatars/**', '**/.verification/**',
          ] },
        },
      };
    },
    configureServer: install,
    configurePreviewServer: install,
  };
}
