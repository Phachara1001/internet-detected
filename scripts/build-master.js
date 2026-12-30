'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT, 'master-server');
const UI_DIST = path.join(ROOT, 'master-ui', 'dist');
const BUILD_TMP = path.join(ROOT, 'build-tmp');
const OUT_DIR = path.join(ROOT, 'dist');
const OUT_EXE = path.join(OUT_DIR, 'ContestMaster.exe');

const skipUi = process.argv.includes('--skip-ui');

function walkFiles(dir, baseDir = dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, baseDir, acc);
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      acc.push({ fullPath, relPath });
    }
  }
  return acc;
}

function run() {
  if (!skipUi) {
    console.log('[1/6] Building master-ui (Vue 3 + Vite)...');
    execFileSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['--prefix', 'master-ui', 'run', 'build'],
      { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' }
    );
  } else {
    console.log('[1/6] Skipping master-ui build (--skip-ui)');
  }

  if (!fs.existsSync(path.join(UI_DIST, 'index.html'))) {
    throw new Error(`UI build output missing: ${path.join(UI_DIST, 'index.html')}`);
  }

  fs.rmSync(BUILD_TMP, { recursive: true, force: true });
  fs.mkdirSync(BUILD_TMP, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('[2/6] Bundling master-server with esbuild...');
  const esbuild = require(path.join(SERVER_DIR, 'node_modules', 'esbuild'));
  const bundlePath = path.join(BUILD_TMP, 'master-bundle.cjs');
  esbuild.buildSync({
    entryPoints: [path.join(SERVER_DIR, 'src', 'index.js')],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: false,
    minify: false,
    logLevel: 'warning',
    external: ['better-sqlite3/build/Release/better_sqlite3.node'],
  });

  console.log('[3/6] Collecting native SQLite addon & embedded UI assets...');
  const sqliteAddon = path.join(
    SERVER_DIR,
    'node_modules',
    'better-sqlite3',
    'build',
    'Release',
    'better_sqlite3.node'
  );
  if (!fs.existsSync(sqliteAddon)) {
    throw new Error(`better_sqlite3.node not found at ${sqliteAddon}`);
  }

  const uiFiles = walkFiles(UI_DIST);
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(bundlePath));
  hash.update(fs.readFileSync(sqliteAddon));

  const assets = {
    'better_sqlite3.node': sqliteAddon,
  };
  const manifestFiles = [];
  for (const file of uiFiles) {
    const assetKey = `ui/${file.relPath}`;
    assets[assetKey] = file.fullPath;
    manifestFiles.push({ relPath: file.relPath, assetKey });
    hash.update(file.relPath);
    hash.update(fs.readFileSync(file.fullPath));
  }

  const buildId = hash.digest('hex').slice(0, 12);
  const manifestPath = path.join(BUILD_TMP, 'ui-manifest.json');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ buildId, files: manifestFiles }, null, 2),
    'utf8'
  );
  assets['ui-manifest.json'] = manifestPath;

  const seaBlobPath = path.join(BUILD_TMP, 'sea-prep.blob');
  const seaConfigPath = path.join(BUILD_TMP, 'sea-config.json');
  fs.writeFileSync(
    seaConfigPath,
    JSON.stringify(
      {
        main: bundlePath,
        output: seaBlobPath,
        disableExperimentalSEAWarning: true,
        useCodeCache: false,
        assets,
      },
      null,
      2
    ),
    'utf8'
  );

  console.log('[4/6] Generating Node 22 SEA preparation blob...');
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  console.log('[5/7] Creating ContestMaster.exe binary copy...');
  if (fs.existsSync(OUT_EXE)) {
    fs.unlinkSync(OUT_EXE);
  }
  fs.copyFileSync(process.execPath, OUT_EXE);

  const rceditExe = path.join(SERVER_DIR, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');
  const masterIcon = path.join(ROOT, 'assets', 'icons', 'master.ico');
  if (fs.existsSync(rceditExe) && fs.existsSync(masterIcon)) {
    console.log('[6/7] Embedding master.ico & version metadata with rcedit...');
    execFileSync(
      rceditExe,
      [
        OUT_EXE,
        '--set-icon',
        masterIcon,
        '--set-version-string',
        'ProductName',
        'LAN Coding Contest Monitor',
        '--set-version-string',
        'FileDescription',
        'LAN Coding Contest Master Server',
        '--set-file-version',
        '1.0.0.0',
        '--set-product-version',
        '1.0.0.0',
      ],
      { cwd: ROOT, stdio: 'inherit' }
    );
  } else {
    console.log('[6/7] Skipping icon embedding (rcedit or master.ico missing)');
  }

  console.log('[7/7] Injecting SEA blob with postject...');
  const postjectCli = path.join(SERVER_DIR, 'node_modules', 'postject', 'dist', 'cli.js');
  if (!fs.existsSync(postjectCli)) {
    throw new Error(`postject CLI not found at ${postjectCli}`);
  }
  execFileSync(
    process.execPath,
    [
      postjectCli,
      OUT_EXE,
      'NODE_SEA_BLOB',
      seaBlobPath,
      '--sentinel-fuse',
      'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
      '--overwrite',
    ],
    { cwd: ROOT, stdio: 'inherit' }
  );

  fs.rmSync(BUILD_TMP, { recursive: true, force: true });

  const sizeMb = (fs.statSync(OUT_EXE).size / (1024 * 1024)).toFixed(2);
  console.log(`\n[DONE] Built ${OUT_EXE} (${sizeMb} MB, buildId=${buildId})`);
}

try {
  run();
} catch (err) {
  console.error('\n[ERROR] build-master failed:', err.message || err);
  process.exit(1);
}
