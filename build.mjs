// Bundles the renderer (src/ -> dist/). Electron loads dist/index.html.
import { build } from 'esbuild';
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
await build({ entryPoints: ['src/app.js'], bundle: true, outfile: 'dist/app.js', format: 'iife', target: 'chrome120', sourcemap: false, minify: false, logLevel: 'warning' });
copyFileSync('src/styles.css', 'dist/styles.css');
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
writeFileSync('dist/index.html', readFileSync('src/index.html', 'utf8').replaceAll('__VERSION__', version));
console.log('built dist/ (version ' + version + ')');
