const fs = require('fs');
const path = require('path');
const axios = require('axios');

const BASE_URL = 'https://african-buffalo-v1-02.qianxu168.com';
const LOCAL_ROOT = path.join(__dirname, 'deploy/source/african-buffalo-v1-02.qianxu168.com');
const OUT_JSON = path.join(__dirname, 'deploy/missing-assets.json');
const OUT_TXT = path.join(__dirname, 'deploy/missing-urls.txt');

const B64_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_MAP = Object.fromEntries([...B64_KEYS].map((c, i) => [c, i]));

// Cocos Creator 3.x Compressed UUID (22 chars) -> Standard UUID (36 chars)
function decodeUuid(compressed) {
  const base = compressed.split('@')[0];
  if (base.length !== 22) return base;
  let hex = base[0] + base[1];
  for (let i = 2; i < 22; i += 2) {
    const lhs = B64_MAP[base[i]];
    const rhs = B64_MAP[base[i + 1]];
    hex += (lhs >> 2).toString(16);
    hex += (((lhs & 3) << 2) | (rhs >> 4)).toString(16);
    hex += (rhs & 0xf).toString(16);
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// Local မှာ ဖိုင်အစစ် ရှိ/မရှိ စစ်ဆေးခြင်း (HTML fallback 404 ဖိုင်အတုများကို ပယ်ထုတ်သည်)
function isValidLocalFile(relPath) {
  const fullPath = path.join(LOCAL_ROOT, relPath);
  if (!fs.existsSync(fullPath)) return false;
  const stat = fs.statSync(fullPath);
  if (stat.size === 0) return false;

  if (!relPath.endsWith('.html')) {
    const head = fs.readFileSync(fullPath, { encoding: 'utf8', flag: 'r' }).slice(0, 100).trim().toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
      return false; // Server 404 HTML page ဖြစ်နေလျှင် မရှိသေးဟု သတ်မှတ်မည်
    }
  }
  return true;
}

async function fetchTextOrLocal(relPath) {
  const fullPath = path.join(LOCAL_ROOT, relPath);
  if (isValidLocalFile(relPath)) {
    return fs.readFileSync(fullPath, 'utf8');
  }
  const res = await axios.get(`${BASE_URL}/${relPath}`, { responseType: 'text' });
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

async function main() {
  console.log('1. Manifest ဖိုင်များကို စစ်ဆေးနေပါသည်...');
  const requiredPaths = new Set([
    'index.html',
    'style.css',
    'src/import-map.json',
    'src/polyfills.bundle.js',
    'src/system.bundle.js'
  ]);

  const indexHtml = await fetchTextOrLocal('index.html');
  // application.js သို့မဟုတ် index.js ရှာခြင်း
  const appMatch = indexHtml.match(/System\.import\(['"]\.\/([^'"]+)['"]\)/);
  const appEntry = appMatch ? appMatch[1] : 'application.js';
  requiredPaths.add(appEntry);

  const appJs = await fetchTextOrLocal(appEntry);
  // settings.<hash>.json ရှာခြင်း
  const settingsMatch = appJs.match(/src\/settings\.[a-zA-Z0-9]+\.json|src\/settings\.json/);
  const settingsPath = settingsMatch ? settingsMatch[0] : 'src/settings.json';
  requiredPaths.add(settingsPath);

  // chunks/bundle.js နှင့် အခြား script များရှာခြင်း
  const chunkMatches = appJs.match(/src\/chunks\/[a-zA-Z0-9._-]+\.js/g) || [];
  chunkMatches.forEach((p) => requiredPaths.add(p));

  const settings = JSON.parse(await fetchTextOrLocal(settingsPath));
  (settings.jsList || []).forEach((js) => requiredPaths.add(js));
  (settings.scriptPackages || []).forEach((sp) => requiredPaths.add(sp));

  const bundleVers = settings.assets?.bundleVers || {};
  console.log('တွေ့ရှိသော Bundles:', bundleVers);

  // 2. Bundle တစ်ခုချင်းစီရဲ့ config.<ver>.json ထဲက import & native ဖိုင်အားလုံးကို တွက်ထုတ်ခြင်း
  for (const [bundleName, ver] of Object.entries(bundleVers)) {
    const configRel = `assets/${bundleName}/config.${ver}.json`;
    const indexRel = `assets/${bundleName}/index.${ver}.js`;
    requiredPaths.add(configRel);
    requiredPaths.add(indexRel);

    const config = JSON.parse(await fetchTextOrLocal(configRel));
    const uuids = config.uuids || [];
    const importBase = config.importBase || 'import';
    const nativeBase = config.nativeBase || 'native';

    // Version maps တည်ဆောက်ခြင်း
    const importVerMap = {};
    const impArr = config.versions?.import || [];
    for (let i = 0; i < impArr.length; i += 2) {
      importVerMap[impArr[i]] = impArr[i + 1];
    }

    const nativeVerMap = {};
    const natArr = config.versions?.native || [];
    for (let i = 0; i < natArr.length; i += 2) {
      nativeVerMap[natArr[i]] = natArr[i + 1];
    }

    // Packed JSONs စာရင်း
    const packedIndices = new Set();
    const packs = config.packs || {};
    for (const [packKey, indices] of Object.entries(packs)) {
      indices.forEach((idx) => packedIndices.add(idx));
      const hash = importVerMap[packKey] ? `.${importVerMap[packKey]}` : '';
      requiredPaths.add(`assets/${bundleName}/${importBase}/${packKey.slice(0, 2)}/${packKey}${hash}.json`);
    }

    // Individual Import JSONs (pack ထဲမပါသော ဖိုင်များ)
    for (const [idxStr, hash] of Object.entries(importVerMap)) {
      const idx = Number(idxStr);
      if (!Number.isNaN(idx) && !packedIndices.has(idx) && uuids[idx]) {
        const fullUuid = decodeUuid(uuids[idx]);
        requiredPaths.add(`assets/${bundleName}/${importBase}/${fullUuid.slice(0, 2)}/${fullUuid}.${hash}.json`);
      }
    }

    // Native Assets (ပုံများ၊ အသံများ၊ ဖောင့်များ) -> extension မသိသေးပါက candidate လမ်းကြောင်းမှတ်ထားမည်
    for (const [idxStr, hash] of Object.entries(nativeVerMap)) {
      const idx = Number(idxStr);
      if (uuids[idx]) {
        const fullUuid = decodeUuid(uuids[idx]);
        const prefix = `assets/${bundleName}/${nativeBase}/${fullUuid.slice(0, 2)}/${fullUuid}.${hash}`;
        // Local မှာ extension တစ်ခုခုနဲ့ ရှိပြီးသားလား အရင်စစ်မယ်
        const localDir = path.join(LOCAL_ROOT, `assets/${bundleName}/${nativeBase}/${fullUuid.slice(0, 2)}`);
        const existing = fs.existsSync(localDir)
          ? fs.readdirSync(localDir).find((f) => f.startsWith(`${fullUuid}.${hash}.`))
          : null;

        if (existing) {
          requiredPaths.add(`assets/${bundleName}/${nativeBase}/${fullUuid.slice(0, 2)}/${existing}`);
        } else {
          // Extension အတိအကျ သိရန် import JSON ထဲက type သို့မဟုတ် အသုံးများသော ext များကို စစ်ရန် မှတ်ထားမည်
          requiredPaths.add(`${prefix}.__EXT__`);
        }
      }
    }
  }

  // 3. Local မှာ မရှိသေးသော ဖိုင်များကိုသာ စစ်ထုတ်ခြင်း
  const missingList = [];
  for (const relPath of requiredPaths) {
    if (relPath.endsWith('.__EXT__')) {
      missingList.push({
        type: 'native_unresolved_ext',
        pathPattern: relPath,
        candidates: ['.png', '.jpg', '.webp', '.mp3', '.ogg', '.wav', '.ttf', '.bin'].map(
          (ext) => `${BASE_URL}/${relPath.replace('.__EXT__', ext)}`
        )
      });
    } else if (!isValidLocalFile(relPath)) {
      missingList.push({
        type: 'exact',
        path: relPath,
        url: `${BASE_URL}/${relPath}`
      });
    }
  }

  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(missingList, null, 2));

  const urlsOnly = missingList.flatMap((item) => (item.url ? [item.url] : item.candidates));
  fs.writeFileSync(OUT_TXT, urlsOnly.join('\n'));

  console.log(`\nစစ်ဆေးမှု ပြီးဆုံးပါပြီ!`);
  console.log(`- စုစုပေါင်း လိုအပ်သော Asset အရေအတွက်: ${requiredPaths.size}`);
  console.log(`- Local မှာ မရှိသေးဘဲ ကျန်နေသော အရေအတွက်: ${missingList.length}`);
  console.log(`- ထုတ်ပေးလိုက်သော ဖိုင်များ:\n  1. ${OUT_JSON}\n  2. ${OUT_TXT}`);
}

main().catch((err) => console.error('Error:', err.message));
