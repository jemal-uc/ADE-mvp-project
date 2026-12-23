const esbuild = require('esbuild');
const path = require('path');

const production = process.argv.includes('--production');

Promise.all([
  esbuild.build({
    entryPoints: [path.join(__dirname, 'server.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['node:sqlite'],
    outfile: path.join(__dirname, '..', 'dist', 'standalone', 'server.js'),
    minify: production,
    sourcemap: !production,
    logLevel: 'info',
  }),
  esbuild.build({
    entryPoints: [path.join(__dirname, '..', 'server', 'src', 'runner', 'startRunner.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(__dirname, '..', 'dist', 'runner', 'startRunner.js'),
    minify: production,
    sourcemap: !production,
    logLevel: 'info',
  }),
]).catch((error) => {
  console.error(error);
  process.exit(1);
});
