'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRequire } = require('module');

let cachedRuntime = null;

function getSeaModule() {
  try {
    // node:sea is built into Node.js 22+
    return require('node:sea');
  } catch {
    return null;
  }
}

function writeFileIfChanged(targetPath, rawBuffer) {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  try {
    const stat = fs.statSync(targetPath);
    if (stat.size === rawBuffer.byteLength) {
      return;
    }
  } catch {
    // File does not exist yet
  }
  fs.writeFileSync(targetPath, Buffer.from(rawBuffer));
}

function initSeaRuntime() {
  if (cachedRuntime) return cachedRuntime;

  const sea = getSeaModule();
  if (!sea || typeof sea.isSea !== 'function' || !sea.isSea()) {
    cachedRuntime = {
      isSea: false,
      nativeBinding: null,
      staticUiDir: null,
    };
    return cachedRuntime;
  }

  let buildId = 'default';
  let uiManifest = null;
  try {
    const manifestJson = sea.getAsset('ui-manifest.json', 'utf8');
    uiManifest = JSON.parse(manifestJson);
    if (uiManifest && uiManifest.buildId) {
      buildId = String(uiManifest.buildId);
    }
  } catch {
    uiManifest = null;
  }

  const candidates = [];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'ContestMaster', `runtime-${buildId}`));
  }
  candidates.push(path.join(os.tmpdir(), 'ContestMaster', `runtime-${buildId}`));
  candidates.push(path.join(path.dirname(process.execPath), '.runtime', `runtime-${buildId}`));

  let cacheRoot = null;
  let lastMkdirErr = null;
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      cacheRoot = dir;
      break;
    } catch (err) {
      lastMkdirErr = err;
    }
  }
  if (!cacheRoot) {
    throw new Error(`Failed to create runtime cache directory: ${lastMkdirErr?.message || 'unknown error'}`);
  }

  // Extract & load native better_sqlite3.node addon
  let nativeBinding = null;
  try {
    const addonRaw = sea.getRawAsset('better_sqlite3.node');
    const addonPath = path.join(cacheRoot, 'better_sqlite3.node');
    writeFileIfChanged(addonPath, addonRaw);
    const dynamicRequire = createRequire(process.execPath);
    nativeBinding = dynamicRequire(addonPath);
  } catch (err) {
    throw new Error(`Failed to extract native SQLite addon from executable: ${err.message}`);
  }

  // Extract embedded master-ui/dist files
  let staticUiDir = null;
  if (uiManifest && Array.isArray(uiManifest.files) && uiManifest.files.length > 0) {
    staticUiDir = path.join(cacheRoot, 'ui');
    for (const entry of uiManifest.files) {
      const assetRaw = sea.getRawAsset(entry.assetKey);
      const destPath = path.join(staticUiDir, entry.relPath);
      writeFileIfChanged(destPath, assetRaw);
    }
  }

  cachedRuntime = {
    isSea: true,
    nativeBinding,
    staticUiDir,
    cacheRoot,
  };
  return cachedRuntime;
}

module.exports = {
  initSeaRuntime,
};
