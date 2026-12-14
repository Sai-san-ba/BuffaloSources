'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve('source');
const MISSING = path.resolve('deploy/missing-assets.json');
const OUTPUT = path.resolve('deploy/uuid-mapping-audit.json');

const CONFIGS = [
  'assets/assets_main_config.json',
  'assets/assets_resources_config.json'
];

const missing = JSON.parse(fs.readFileSync(MISSING, 'utf8'));

const failed = missing.filter(
  x => x.type === 'exact' &&
  x.path &&
  x.path.endsWith('.json')
);

function readConfig(file) {
  const full = path.join(ROOT, file);

  if (!fs.existsSync(full)) {
    console.log('CONFIG NOT FOUND:', file);
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    console.log('INVALID CONFIG:', file, e.message);
    return null;
  }
}

function searchDeep(value, target, location = '$', results = []) {
  if (value === null || value === undefined) return results;

  if (typeof value === 'string') {
    if (value === target || value.startsWith(target + '@')) {
      results.push({ location, value });
    }
    return results;
  }

  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      searchDeep(v, target, `${location}[${i}]`, results);
    });
    return results;
  }

  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (key === target || key.startsWith(target + '@')) {
        results.push({
          location: `${location}.${key}`,
          value: child
        });
      }

      searchDeep(child, target, `${location}.${key}`, results);
    }
  }

  return results;
}

const configs = CONFIGS
  .map(file => ({
    file,
    data: readConfig(file)
  }))
  .filter(x => x.data);

const results = [];

for (const item of failed) {
  const basename = path.basename(item.path, '.json');

  const matches = [];

  for (const config of configs) {
    const data = config.data;

    const uuidIndexes = [];

    if (Array.isArray(data.uuids)) {
      data.uuids.forEach((uuid, index) => {
        if (
          uuid === basename ||
          uuid.startsWith(basename + '@')
        ) {
          uuidIndexes.push(index);
        }
      });
    }

    const deepMatches = searchDeep(data, basename);

    matches.push({
      config: config.file,
      name: data.name,
      importBase: data.importBase,
      nativeBase: data.nativeBase,
      uuidIndexes,
      deepMatches: deepMatches.slice(0, 20),
      packKeys: Object.keys(data.packs || {}),
      versionKeys: Object.keys(data.versions || {}),
      extensionMapMatches: deepMatches.filter(x =>
        x.location.toLowerCase().includes('extensionmap')
      )
    });
  }

  results.push({
    path: item.path,
    url: item.url,
    uuid: basename,
    configMatches: matches
  });
}

const report = {
  generatedAt: new Date().toISOString(),
  totalFailed: failed.length,
  configsLoaded: configs.map(x => x.file),
  matched: results.filter(x =>
    x.configMatches.some(c =>
      c.uuidIndexes.length || c.deepMatches.length
    )
  ).length,
  unmatched: results.filter(x =>
    !x.configMatches.some(c =>
      c.uuidIndexes.length || c.deepMatches.length
    )
  ).length,
  results
};

fs.writeFileSync(
  OUTPUT,
  JSON.stringify(report, null, 2)
);

console.log('========== UUID MAPPING AUDIT ==========');
console.log('Failed UUIDs:', report.totalFailed);
console.log('Matched:', report.matched);
console.log('Unmatched:', report.unmatched);
console.log('Configs:', report.configsLoaded);
console.log('Report:', OUTPUT);

for (const result of results) {
  const matches = result.configMatches.filter(c =>
    c.uuidIndexes.length || c.deepMatches.length
  );

  console.log('\nUUID:', result.uuid);
  console.log('Path:', result.path);
  console.log('Matches:', matches.length);

  for (const match of matches) {
    console.log('Config:', match.config);
    console.log('Indexes:', match.uuidIndexes);
    console.log(
      'Metadata:',
      JSON.stringify(match.deepMatches.slice(0, 5))
    );
  }
}
