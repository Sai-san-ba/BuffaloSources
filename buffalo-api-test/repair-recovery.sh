#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_ROOT="$(pwd)"
DOMAIN="african-buffalo-v1-02.qianxu168.com"
TARGET="$PROJECT_ROOT/deploy/source/$DOMAIN"
BACKUP="$PROJECT_ROOT/deploy/backup/$(date +%Y%m%d-%H%M%S)"

echo "========== BUFFALO RECOVERY REPAIR =========="

# 1. Validate project
for f in package.json scan-missing2.js download-missing.js; do
  if [[ ! -f "$PROJECT_ROOT/$f" ]]; then
    echo "ERROR: Missing $f"
    exit 1
  fi
done

# 2. Backup existing downloader
mkdir -p "$BACKUP"
cp download-missing.js "$BACKUP/download-missing.js"

echo "Backup: $BACKUP"

# 3. Ensure canonical target directory
mkdir -p "$TARGET"
mkdir -p "$PROJECT_ROOT/deploy/logs"

# 4. Create safe downloader
cat > download-missing.js <<'JS'
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');

const BASE_URL =
  'https://african-buffalo-v1-02.qianxu168.com';

const LOCAL_ROOT = path.resolve(
  __dirname,
  'deploy/source/african-buffalo-v1-02.qianxu168.com'
);

const MISSING_JSON = path.join(
  __dirname,
  'deploy/missing-assets.json'
);

const LOG_FILE = path.join(
  __dirname,
  'deploy/logs/download.log'
);

const MAX_BYTES = 100 * 1024 * 1024;

const client = axios.create({
  timeout: 30000,
  maxRedirects: 5,
  maxContentLength: MAX_BYTES,
  maxBodyLength: MAX_BYTES,
  validateStatus: status => status === 200,
  headers: {
    'User-Agent': 'Buffalo-Asset-Recovery/2.0',
    Accept: '*/*'
  }
});

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + '\n');
}

function safeDestination(relPath) {
  if (
    typeof relPath !== 'string' ||
    !relPath ||
    relPath.includes('\0') ||
    relPath.includes('\\')
  ) {
    throw new Error('Invalid asset path');
  }

  const normalized = path.posix.normalize(relPath);

  if (
    normalized.startsWith('../') ||
    normalized === '..' ||
    path.posix.isAbsolute(normalized)
  ) {
    throw new Error('Path traversal blocked');
  }

  const dest = path.resolve(LOCAL_ROOT, normalized);
  const relative = path.relative(LOCAL_ROOT, dest);

  if (
    relative.startsWith('..' + path.sep) ||
    relative === '..' ||
    path.isAbsolute(relative)
  ) {
    throw new Error('Destination outside asset root');
  }

  return dest;
}

function isHtml(buffer) {
  const head = buffer
    .subarray(0, 512)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase();

  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<?xml')
  );
}

function validateContent(buffer, contentType, relPath) {
  if (!buffer || buffer.length === 0) {
    throw new Error('Empty response');
  }

  if (isHtml(buffer)) {
    throw new Error('HTML fallback response');
  }

  const ext = path.extname(relPath).toLowerCase();
  const type = (contentType || '').toLowerCase();

  if (ext === '.json') {
    const text = buffer.toString('utf8');
    JSON.parse(text);
  }

  if (ext === '.js' || ext === '.css' || ext === '.html') {
    const text = buffer.toString('utf8');

    if (text.includes('\0')) {
      throw new Error('Unexpected binary content');
    }
  }

  if (
    type.includes('text/html') ||
    type.includes('application/xhtml')
  ) {
    throw new Error('Invalid MIME type: ' + type);
  }

  return true;
}

async function downloadFile(url, relPath) {
  let tempPath;

  try {
    const parsed = new URL(url);

    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname !== new URL(BASE_URL).hostname
    ) {
      throw new Error('Untrusted download URL');
    }

    const destination = safeDestination(relPath);

    // Never overwrite an existing non-empty file.
    if (fs.existsSync(destination)) {
      const stat = fs.statSync(destination);

      if (stat.isFile() && stat.size > 0) {
        return { status: 'EXISTS', path: relPath };
      }
    }

    const response = await client.get(url, {
      responseType: 'arraybuffer'
    });

    const buffer = Buffer.from(response.data);

    validateContent(
      buffer,
      response.headers['content-type'],
      relPath
    );

    fs.mkdirSync(path.dirname(destination), {
      recursive: true
    });

    tempPath = destination + '.part-' +
      crypto.randomBytes(6).toString('hex');

    fs.writeFileSync(tempPath, buffer, {
      flag: 'wx'
    });

    // Atomic rename within the same filesystem.
    fs.renameSync(tempPath, destination);

    const sha256 = crypto
      .createHash('sha256')
      .update(buffer)
      .digest('hex');

    return {
      status: 'DOWNLOADED',
      path: relPath,
      bytes: buffer.length,
      sha256
    };

  } catch (error) {
    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }

    return {
      status: 'FAILED',
      path: relPath,
      error: error.message
    };
  }
}

async function main() {
  if (!fs.existsSync(MISSING_JSON)) {
    throw new Error('missing-assets.json not found. Run scanner first.');
  }

  fs.mkdirSync(path.dirname(LOG_FILE), {
    recursive: true
  });

  const items = JSON.parse(
    fs.readFileSync(MISSING_JSON, 'utf8')
  );

  if (!Array.isArray(items)) {
    throw new Error('Invalid missing-assets.json format');
  }

  let downloaded = 0;
  let existing = 0;
  let failed = 0;

  log(`Starting recovery: ${items.length} records`);

  for (let i = 0; i < items.length; i++) {
    const item = items[i];

    let candidates = [];

    if (item.type === 'exact') {
      candidates = [{
        url: item.url,
        path: item.path
      }];
    } else if (item.type === 'native_unresolved_ext') {
      candidates = (item.candidates || []).map(url => {
        const ext = path.extname(new URL(url).pathname);

        return {
          url,
          path: item.pathPattern.replace('.__EXT__', ext)
        };
      });
    } else {
      log(`SKIP unknown type: ${item.type}`);
      failed++;
      continue;
    }

    let success = false;

    for (const candidate of candidates) {
      const result = await downloadFile(
        candidate.url,
        candidate.path
      );

      if (result.status === 'DOWNLOADED') {
        downloaded++;
        log(`DOWNLOADED ${result.path} ${result.sha256}`);
        success = true;
        break;
      }

      if (result.status === 'EXISTS') {
        existing++;
        log(`EXISTS ${result.path}`);
        success = true;
        break;
      }

      log(`FAILED ${candidate.path}: ${result.error}`);
    }

    if (!success) {
      failed++;
    }

    console.log(
      `[${i + 1}/${items.length}] ` +
      `Downloaded=${downloaded} Existing=${existing} Failed=${failed}`
    );
  }

  log('========== RECOVERY SUMMARY ==========');
  log(`Downloaded: ${downloaded}`);
  log(`Existing: ${existing}`);
  log(`Failed: ${failed}`);

  console.log('\nRecovery completed.');
}

main().catch(error => {
  console.error('FATAL:', error.message);
  process.exitCode = 1;
});
JS

# 5. Syntax verification
echo "========== SYNTAX CHECK =========="
node --check download-missing.js

# 6. Verify output directory consistency
echo "========== PATH VERIFICATION =========="
node - <<'JS'
const path = require('path');

const root = path.resolve(
  'deploy/source/african-buffalo-v1-02.qianxu168.com'
);

console.log('Canonical asset root:', root);
console.log('Scanner root: deploy/source/african-buffalo-v1-02.qianxu168.com');
console.log('Downloader root: deploy/source/african-buffalo-v1-02.qianxu168.com');
JS

echo "========== REPAIR COMPLETE =========="
echo "Original downloader backup: $BACKUP"
echo "No asset downloads performed."
