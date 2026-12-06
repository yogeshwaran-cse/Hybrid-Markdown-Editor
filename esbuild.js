const esbuild = require('esbuild');
const fs = require('fs');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

if (!watch) {
  fs.rmSync('dist', { recursive: true, force: true });
}

let activeBuilds = 0;
let initialBuildsRemaining = watch ? 2 : 0;
let buildInProgress = false;

/** @type {import('esbuild').Plugin} */
const problemMatcherPlugin = {
  name: 'problem-matcher',
  setup(build) {
    build.onStart(() => {
      if (!buildInProgress) {
        buildInProgress = true;
        console.log('[watch] build started');
      }
      activeBuilds++;
    });
    build.onEnd((result) => {
      for (const { text, location } of result.errors) {
        console.error(`✘ [ERROR] ${text}`);
        if (location) {
          console.error(`    ${location.file}:${location.line}:${location.column}:`);
        }
      }
      activeBuilds = Math.max(0, activeBuilds - 1);
      if (initialBuildsRemaining > 0) {
        initialBuildsRemaining--;
      }
      if (activeBuilds === 0 && initialBuildsRemaining === 0 && buildInProgress) {
        buildInProgress = false;
        console.log('[watch] build finished');
      }
    });
  },
};

async function main() {
  const extensionCtx = await esbuild.context({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    format: 'cjs',
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: 'node',
    outfile: 'dist/extension.js',
    external: ['vscode'],
    logLevel: 'silent',
    plugins: [problemMatcherPlugin],
  });

  const webviewCtx = await esbuild.context({
    entryPoints: ['webview/index.ts'],
    bundle: true,
    format: 'iife',
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: 'browser',
    target: ['es2022'],
    outfile: 'dist/webview.js',
    assetNames: 'fonts/[name]-[hash]',
    loader: {
      '.woff2': 'file',
      '.woff': 'file',
      '.ttf': 'file',
    },
    logLevel: 'silent',
    plugins: [problemMatcherPlugin],
  });

  if (watch) {
    await Promise.all([extensionCtx.watch(), webviewCtx.watch()]);
  } else {
    await Promise.all([extensionCtx.rebuild(), webviewCtx.rebuild()]);
    await Promise.all([extensionCtx.dispose(), webviewCtx.dispose()]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
