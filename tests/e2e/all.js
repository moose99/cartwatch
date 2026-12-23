// Runs every browser test, one after another. Takes about ten minutes.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && !['all.js', 'setup.js'].includes(f));
let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: 'utf8', timeout: 10 * 60 * 1000 });
  const out = `${r.stdout}${r.stderr}`;
  const bad =
    r.status !== 0 || /^FAIL/m.test(out) || /^(problems|errors|page errors): (?!none)/m.test(out) || /errors \[ ?['"]/.test(out);
  console.log(`${bad ? 'FAIL' : 'ok  '} ${f}`);
  if (bad) {
    failed++;
    console.log(out.split('\n').slice(-25).join('\n'));
  }
}
process.exit(failed ? 1 : 0);
