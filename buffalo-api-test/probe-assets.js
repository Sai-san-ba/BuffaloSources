const fs = require('fs');

const base = 'https://african-buffalo-v1-02.qianxu168.com';
const config = JSON.parse(
  fs.readFileSync('source/assets/assets_main_config.json', 'utf8')
);

const urls = new Set();

for (const hash of Object.keys(config.packs || {})) {
  urls.add(`assets/main/import/${hash}.json`);
  urls.add(`assets/main/import/${hash.slice(0, 2)}/${hash}.json`);
  urls.add(`assets/main/import/${hash}`);
}

for (const id of config.extensionMap?.['.cconb'] || []) {
  const uuid = config.uuids[Number(id)];
  if (!uuid) continue;

  urls.add(`assets/main/import/${uuid.slice(0, 2)}/${uuid}.cconb`);
  urls.add(`assets/main/import/${uuid}.cconb`);
}

(async () => {
  const found = [];

  for (const path of urls) {
    const url = `${base}/${path}`;

    try {
      const r = await fetch(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(15000)
      });

      const item = {
        status: r.status,
        size: r.headers.get('content-length'),
        type: r.headers.get('content-type'),
        url
      };

      console.log(JSON.stringify(item));

      if (r.ok) found.push(item);
    } catch (e) {
      console.log(JSON.stringify({
        status: 'ERROR',
        url,
        error: e.message
      }));
    }
  }

  fs.writeFileSync(
    'deploy/asset-probe-results.json',
    JSON.stringify(found, null, 2)
  );

  console.log('\nSuccessful URLs:', found.length);
  console.log('Saved: deploy/asset-probe-results.json');
})();
