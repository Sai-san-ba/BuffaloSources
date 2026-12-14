const fs = require('fs');
const path = require('path');
const axios = require('axios');

const LOCAL_ROOT = path.join(__dirname, 'deploy/source/://qianxu168.com');
const MISSING_JSON = path.join(__dirname, 'deploy/missing-assets.json');

async function downloadFile(url, relPath) {
  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 15000,
      validateStatus: (status) => status === 200
    });

    const buf = Buffer.from(res.data);
    if (buf.length === 0) return false;

    // HTML မဟုတ်တဲ့ ဖိုင်တွေမှာ Server 404 HTML page ပြန်လာရင် ပယ်ထုတ်မယ်
    if (!relPath.endsWith('.html')) {
      const head = buf.slice(0, 120).toString('utf8').trim().toLowerCase();
      if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
        return false;
      }
    }

    const destPath = path.join(LOCAL_ROOT, relPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buf);
    return true;
  } catch (_) {
    return false;
  }
}

async function main() {
  if (!fs.existsSync(MISSING_JSON)) {
    console.log('missing-assets.json ကို မတွေ့ပါ။ node scan-missing.js ကို အရင် run ပါ။');
    return;
  }

  const missingList = JSON.parse(fs.readFileSync(MISSING_JSON, 'utf8'));
  console.log(`စုစုပေါင်း စစ်ဆေးဆွဲချမည့် အရေအတွက်: ${missingList.length}\n`);

  let successCount = 0;
  let failCount = 0;

  for (let i = 0; i < missingList.length; i++) {
    const item = missingList[i];

    if (item.type === 'exact') {
      const ok = await downloadFile(item.url, item.path);
      if (ok) {
        successCount++;
        console.log(`[${i + 1}/${missingList.length}] ✅ Downloaded: ${item.path}`);
      } else {
        failCount++;
        console.log(`[${i + 1}/${missingList.length}] ❌ Not found / HTML: ${item.path}`);
      }
    } else if (item.type === 'native_unresolved_ext') {
      let found = false;
      for (const candidateUrl of item.candidates) {
        const ext = path.extname(new URL(candidateUrl).pathname);
        const relPath = item.pathPattern.replace('.__EXT__', ext);
        const ok = await downloadFile(candidateUrl, relPath);
        if (ok) {
          successCount++;
          found = true;
          console.log(`[${i + 1}/${missingList.length}] ✅ Downloaded: ${relPath}`);
          break;
        }
      }
      if (!found) {
        failCount++;
        console.log(`[${i + 1}/${missingList.length}] ❌ Failed all exts: ${item.pathPattern}`);
      }
    }
  }

  console.log(`\nပြီးဆုံးပါပြီ! အောင်မြင်: ${successCount} ဖိုင် | မရရှိ: ${failCount} ဖိုင်`);
}

main();
