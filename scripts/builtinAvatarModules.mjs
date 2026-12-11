import { existsSync, readdirSync, readFileSync } from 'node:fs';

export function builtinAvatarModules() {
  const directory = new URL('../assets/avatars/', import.meta.url);
  const models = existsSync(directory) ? readdirSync(directory).filter(file => file.endsWith('.vrm')) : [];
  const files = new Map(models.map(file => [`avatars/${file.replace(/\.vrm$/, '.js')}`, new URL(file, directory)]));
  // Serve packaged models as scripts so downloading a binary file is never part of selecting an avatar.
  const moduleSource = file => `export default "${readFileSync(file).toString('base64')}";\n`;
  return {
    name: 'builtin-avatar-modules',
    config() {
      return { define: { 'import.meta.env.PIU_BUILTIN_AVATARS': JSON.stringify([...files.keys()]) } };
    },
    configureServer(server) {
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
