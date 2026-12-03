import { defineConfig } from 'vite';
import { readFile } from 'node:fs/promises';

export default defineConfig({
  plugins: [{
    name: 'split-lesson-answers',
    enforce: 'pre',
    async resolveId(source, importer) {
      const [path, query] = source.split('?');
      const canonical = /\/content\/lessons\/\d{2}\.json$/.test(path) && ['lesson', 'answers'].includes(query);
      const localized = /\/content\/en\/\d{2}\.json$/.test(path) && ['en-lesson', 'en-answers'].includes(query);
      if (!canonical && !localized) return;
      const file = await this.resolve(path, importer, { skipSelf: true });
      if (file) return '\0pymaster-content:' + query + ':' + file.id + '.js';
    },
    async load(id) {
      const prefix = '\0pymaster-content:';
      if (!id.startsWith(prefix)) return;
      const marker = id.indexOf(':', prefix.length);
      const query = id.slice(prefix.length, marker);
      const path = id.slice(marker + 1, -3);
      this.addWatchFile(path);
      const { solutions, ...lesson } = JSON.parse(await readFile(path, 'utf8'));
      if (query === 'en-lesson' || query === 'en-answers') {
        const explanations: Record<string, string> = {};
        for (const id of Object.keys(lesson.exercises)) {
          const { explanation, ...exercise } = lesson.exercises[id];
          explanations[id] = explanation;
          lesson.exercises[id] = exercise;
        }
        return 'export default ' + JSON.stringify(query === 'en-answers' ? explanations : lesson);
      }
      return 'export default ' + JSON.stringify(query === 'answers' ? solutions : lesson);
    },
  }],
  worker: { format: 'es' },
  build: { target: 'es2022' },
  server: { host: '127.0.0.1', port: 4175, strictPort: true, watch: { ignored: ['**/.npm-cache/**', '**/test-results/**'] } },
  preview: { host: '127.0.0.1', port: 4175, strictPort: true },
});
