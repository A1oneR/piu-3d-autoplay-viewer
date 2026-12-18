import { existsSync, readdirSync, readFileSync } from 'node:fs';

export function builtinAvatarModules() {
  const directory = new URL('../assets/avatars/', import.meta.url);
  const models = existsSync(directory) ? readdirSync(directory).filter(file => file.endsWith('.vrm')) : [];
  const files = new Map(models.map(file => [`avatars/${file.replace(/\.vrm$/, '.js')}`, new URL(file, directory)]));
  // Serve packaged models as scripts so downloading a binary file is never part of selecting an avatar.
  const moduleSource = file => `export default "${readFileSync(file).toString('base64')}";\n`;
  // Local-only avatars are served on loopback and never emitted by generateBundle.
  const localFiles = new Map();
  for (const name of ['yan_mangxi_regular_v2', 'yan_mangxi_street_v2', 'kanade_kyrevoir', 'mizuki_sakura', 'mizuki_nana', 'exe_nte']) {
    const file = new URL(`../.local-avatars/${name}.vrm`, import.meta.url);
    if (existsSync(file)) localFiles.set(`avatars/${name}.js`, file);
  }
  const available = [...files.keys(), ...localFiles.keys()];
  function serveLocal(server) {
    server.middlewares.use((request, response, next) => {
      const privateFile = localFiles.get(request.url?.split('?')[0].slice(1));
      if (!privateFile) return next();
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)
        || request.headers['sec-fetch-site'] !== 'same-origin' || !existsSync(privateFile)) {
        response.writeHead(403).end();
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(moduleSource(privateFile));
    });
  }
  return {
    name: 'builtin-avatar-modules',
    config() {
      return { define: { 'import.meta.env.PIU_BUILTIN_AVATARS': JSON.stringify(available) } };
    },
    configurePreviewServer: serveLocal,
    configureServer(server) {
      serveLocal(server);
      server.middlewares.use((request, response, next) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') return next();
        const path = request.url?.split('?')[0].replace(/^\//, '');
        const file = files.get(path);
        if (!file) return next();
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        response.setHeader('Cache-Control', 'no-cache');
        response.end(request.method === 'HEAD' ? undefined : moduleSource(file));
      });
    },
    generateBundle() {
      for (const [fileName, file] of files) this.emitFile({ type: 'asset', fileName, source: moduleSource(file) });
    },
  };
}
