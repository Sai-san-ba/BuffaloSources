const fs = require('fs');
const path = require('path');
const axios = require('axios');

const BASE_URL = 'https://african-buffalo-v1-02.qianxu168.com';
const LOCAL_ROOT = path.join(__dirname, 'deploy/source/african-buffalo-v1-02.qianxu168.com');
const OUT_JSON = path.join(__dirname, 'deploy/missing-assets.json');
const OUT_TXT = path.join(__dirname, 'deploy/missing-urls.txt');

const B64_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_MAP = Object.fromEntries([...B64_KEYS].map((c, i) => [c, i]));
const IMG_EXTS = ['.png', '.jpg', '.jpeg', '.bmp', '.webp', '.pvr', '.pkm', '.astc'];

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

function isValidLocalFile(relPath) {
  const fullPath = path.join(LOCAL_ROOT, relPath);
  if (!fs.existsSync(fullPath)) return false;
  const stat = fs.statSync(fullPath);
  if (stat.size === 0) return false;

  if (!relPath.endsWith('.html')) {
    const head = fs.readFileSync(fullPath, 'utf8').slice(0, 120).trim().toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
      return false; // Server 404 HTML fallback ဖိုင်အတုဖြစ်လျှင် မရှိသေးဟု သတ်မှတ်မည်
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
  const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  if (text.trim().toLowerCase().startsWith('<!doctype html')) {
    throw new Error(`404 HTML returned for ${relPath}`);
  }
  return text;
}

// Import JSON အတွင်းသားကို ဖတ်ပြီး native file extension (.png, .jpg, .mp3 စသည်) အစစ်ကို ရှာခြင်း
function detectNativeExtFromJson(jsonData) {
  try {
    const types = jsonData[1] || [];
    const instances = jsonData[5] || [];
    for (const inst of instances) {
      if (!Array.isArray(inst)) continue;
      const typeDef = types[inst[0]];
      const className = Array.isArray(typeDef) ? typeDef[0] : typeDef;

      if (className === 'cc.AudioClip') {
        const ext = inst.find((v) => typeof v === 'string' && v.startsWith('.'));
        if (ext) return ext; // ဥပမာ ".mp3"
      }
      if (className === 'cc.ImageAsset') {
        // Cocos 3.x ImageAsset format string: "0" -> .png, "1" -> .jpg
        const fmt = inst.find((v) => typeof v === 'string' && /^[0-7]$/.test(v));
        if (fmt !== undefined) return IMG_EXTS[Number(fmt)] || '.png';
        return '.png';
      }
      if (className === 'cc.TTFFont') return '.ttf';
    }
  } catch (_) {}
  return null;
}

async function main() {
  console.log('1. Core Engine နှင့် Settings ဖိုင်များကို စစ်ဆေးနေပါသည်...');
  const requiredPaths = new Set([
    'index.html',
    'style.css',
    'index.js',
    'application.js',
    'src/import-map.json',
    'src/polyfills.bundle.js',
    'src/system.bundle.js',
    'src/settings.json'
  ]);

  // import-map.json ထဲက engine module များ (ဥပမာ cc.js) ထည့်ခြင်း
  const importMap = JSON.parse(await fetchTextOrLocal('src/import-map.json'));
  if (importMap.imports) {
    Object.values(importMap.imports).forEach((imp) => {
      const clean = imp.replace(/^\.\//, '');
      requiredPaths.add(clean.startsWith('src/') ? clean : `src/${clean}`);
    });
  }

  const settings = JSON.parse(await fetchTextOrLocal('src/settings.json'));
  (settings.plugins?.jsList || []).forEach((js) => requiredPaths.add(js));
  (settings.scripting?.scriptPackages || []).forEach((sp) => {
    requiredPaths.add(sp.replace(/^\.\.\//, ''));
  });

  const bundleVers = settings.assets?.bundleVers || {};
  const bundles = settings.assets?.projectBundles || Object.keys(bundleVers);
  console.log('တွေ့ရှိသော Bundles:', bundles);

  // 2. Bundle တစ်ခုချင်းစီရဲ့ config.json ကို စစ်ဆေးခြင်း
  for (const bundleName of bundles) {
    const ver = bundleVers[bundleName];
    const configRel = ver ? `assets/${bundleName}/config.${ver}.json` : `assets/${bundleName}/config.json`;
    const indexRel = ver ? `assets/${bundleName}/index.${ver}.js` : `assets/${bundleName}/index.js`;
    requiredPaths.add(configRel);
    requiredPaths.add(indexRel);

    let config;
    try {
      config = JSON.parse(await fetchTextOrLocal(configRel));
    } catch (e) {
      console.log(`⚠️ ${configRel} ကို ဖတ်မရပါ: ${e.message}`);
      continue;
    }

    const uuids = config.uuids || [];
    const importBase = config.importBase || 'import';
    const nativeBase = config.nativeBase || 'native';

    const importVerMap = {};
    const impArr = config.versions?.import || [];
    for (let i = 0; i < impArr.length; i += 2) importVerMap[impArr[i]] = impArr[i + 1];

    const nativeVerMap = {};
    const natArr = config.versions?.native || [];
    for (let i = 0; i < natArr.length; i += 2) nativeVerMap[natArr[i]] = natArr[i + 1];

    // Packed JSON များ စစ်ဆေးခြင်း
    const packedIndices = new Set();
    const packs = config.packs || {};
    for (const [packKey, indices] of Object.entries(packs)) {
      indices.forEach((idx) => packedIndices.add(idx));
      const hash = importVerMap[packKey] ? `.${importVerMap[packKey]}` : '';
      requiredPaths.add(`assets/${bundleName}/${importBase}/${packKey.slice(0, 2)}/${packKey}${hash}.json`);
    }

    // တစ်ဖိုင်ချင်းစီရှိသော Import JSON များနှင့် Native Asset များ စစ်ဆေးခြင်း
    for (let idx = 0; idx < uuids.length; idx++) {
      const rawUuid = uuids[idx];
      if (!rawUuid || rawUuid.includes('@')) continue; // Sub-asset (@f9941, @6c48a) များကို ကျော်မည်

      const fullUuid = decodeUuid(rawUuid);
      const prefix2 = fullUuid.slice(0, 2);

      // Pack ထဲမပါလျှင် တစ်ဖိုင်ချင်း import JSON လမ်းကြောင်းထည့်မည်
      if (!packedIndices.has(idx)) {
        const iHash = importVerMap[idx] ? `.${importVerMap[idx]}` : '';
        const impPath = `assets/${bundleName}/${importBase}/${prefix2}/${fullUuid}${iHash}.json`;
        requiredPaths.add(impPath);

        // Local မှာ import JSON ရှိပြီးသားဆိုလျှင် အထဲက native extension (.png/.mp3) ကိုပါ တစ်ခါတည်း စစ်မည်
        if (isValidLocalFile(impPath)) {
          try {
            const impJson = JSON.parse(fs.readFileSync(path.join(LOCAL_ROOT, impPath), 'utf8'));
            const ext = detectNativeExtFromJson(impJson);
            if (ext) {
              const nHash = nativeVerMap[idx] ? `.${nativeVerMap[idx]}` : '';
              requiredPaths.add(`assets/${bundleName}/${nativeBase}/${prefix2}/${fullUuid}${nHash}${ext}`);
            }
          } catch (_) {}
        }
      }

      // config.versions.native ထဲမှာ တိုက်ရိုက်ပါနေလျှင်လည်း ထည့်စစ်မည်
      if (nativeVerMap[idx]) {
        const nHash = `.${nativeVerMap[idx]}`;
        const localDir = path.join(LOCAL_ROOT, `assets/${bundleName}/${nativeBase}/${prefix2}`);
        const existing = fs.existsSync(localDir)
          ? fs.readdirSync(localDir).find((f) => f.startsWith(`${fullUuid}${nHash}.`))
          : null;
        if (existing) {
          requiredPaths.add(`assets/${bundleName}/${nativeBase}/${prefix2}/${existing}`);
        } else {
          requiredPaths.add(`assets/${bundleName}/${nativeBase}/${prefix2}/${fullUuid}${nHash}.__EXT__`);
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
        candidates: ['.png', '.jpg', '.mp3', '.ogg', '.ttf'].map(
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
