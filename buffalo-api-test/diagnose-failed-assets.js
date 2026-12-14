const fs = require('fs');
const path = require('path');
const axios = require('axios');

const BASE =
  'https://african-buffalo-v1-02.qianxu168.com';

const FILE = 'deploy/missing-assets.json';

const ROOT =
  'deploy/source/african-buffalo-v1-02.qianxu168.com';

const LOG = 'deploy/logs/download.log';

async function main() {
  const items = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const log = fs.readFileSync(LOG, 'utf8');

  const failedPaths = new Set(
    log.split('\n')
      .filter(x => x.includes('FAILED'))
      .map(x => {
        const m = x.match(/FAILED (.+?): HTML fallback response/);
        return m ? m[1] : null;
      })
      .filter(Boolean)
  );

  const failed = items.filter(x => failedPaths.has(x.path));

  console.log('Failed records matched:', failed.length);

  console.log('\n========== FAILED UUID RECORDS ==========');
  console.log(JSON.stringify(failed.slice(0, 10), null, 2));

  const examples = [
    {
      label: 'FAILED',
      url: BASE +
        '/assets/main/import/34/34dc5451-5b06-485e-a382-e2a7cfb5ab49.json'
    },
    {
      label: 'FAILED INTERNAL',
      url: BASE +
        '/assets/internal/import/1c/1c02ae6f-4492-4915-b8f8-7492a3b1e4cd.json'
    },
    {
      label: 'KNOWN PROBE EXAMPLE',
      url: BASE +
        '/assets/main/import/02/02533e237.json'
    }
  ];

  console.log('\n========== REMOTE RESPONSE CHECK ==========');

  for (const item of examples) {
    try {
      const r = await axios.get(item.url, {
        timeout: 15000,
        maxRedirects: 5,
        responseType: 'arraybuffer',
        validateStatus: () => true
      });

      const body = Buffer.from(r.data);
      const text = body.subarray(0, 180).toString('utf8');

      console.log('\n' + item.label);
      console.log('URL:', item.url);
      console.log('Status:', r.status);
      console.log('Final URL:', r.request?.res?.responseUrl || 'unknown');
      console.log('Content-Type:', r.headers['content-type']);
      console.log('Bytes:', body.length);
      console.log('Body:', JSON.stringify(text));
    } catch (e) {
      console.log(item.label, 'ERROR:', e.message);
    }
  }

  console.log('\n========== LOCAL JSON VALIDATION ==========');

  let valid = 0;
  let invalid = 0;

  function walk(dir) {
    if (!fs.existsSync(dir)) return;

    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const stat = fs.statSync(p);

      if (stat.isDirectory()) {
        walk(p);
      } else if (name.endsWith('.json')) {
        try {
          JSON.parse(fs.readFileSync(p, 'utf8'));
          valid++;
        } catch {
          invalid++;
          console.log('INVALID JSON:', p);
        }
      }
    }
  }

  walk(ROOT);

  console.log('Valid JSON:', valid);
  console.log('Invalid JSON:', invalid);
}

main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
