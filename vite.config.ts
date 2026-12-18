import { defineConfig } from 'vite';
import { builtinAvatarModules } from './scripts/builtinAvatarModules.mjs';
import { localLimbs } from './scripts/localLimbs.mjs';

export default defineConfig({
  base: './',
  plugins: [builtinAvatarModules(), localLimbs()],
  worker: { format: 'es' },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three-core', test: /three[\\/]src[\\/]/, priority: 20 },
            { name: 'three-renderer', test: /three[\\/]build[\\/]three\.(module|core)\.js/, priority: 15 },
            { name: 'vrm', test: /@pixiv[\\/]/, priority: 10 },
          ],
        },
      },
    },
    chunkSizeWarningLimit: 850,
  },
});
