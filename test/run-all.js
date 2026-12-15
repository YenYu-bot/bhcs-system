// 跑全部一般測試。Firestore rules 的 *.cjs 由獨立 Emulator workflow 執行。
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');

const args=process.argv.slice(2);
const allowedSkips=new Set();
for (const arg of args) {
  if (!arg.startsWith('--allow-skip=')) throw Error('Unknown test option: '+arg);
  allowedSkips.add(arg.slice('--allow-skip='.length));
}

const files=fs.readdirSync(__dirname).filter(f=>/\.test\.(js|cjs)$/.test(f)).sort();
if (!files.length) throw Error('No tests discovered.');
let passed=0, failed=0, skipped=0;

for (const f of files) {
  const r=spawnSync(process.execPath,[path.join(__dirname,f)],{
    encoding:'utf8',env:process.env,timeout:150_000,maxBuffer:4*1024*1024
  });
  const out=[r.stdout,r.stderr].filter(Boolean).join('\n').trim().split('\n');
  const skipLine=out.find(l=>/\bSKIPPED\b/.test(l));
  const okLine=out.find(l=>/test OK/.test(l)) || '';
  if (r.status!==0||r.error) {
    failed++;
    console.log('FAIL  '+f+(r.error?'  '+r.error.message:''));
    console.log(out.slice(-15).map(l=>'      '+l).join('\n'));
  } else if (skipLine) {
    skipped++;
    const allowed=allowedSkips.has(f);
    if (!allowed) failed++;
    console.log((allowed?'SKIP  ':'FAIL  ')+f+'  '+skipLine.replace(/^• /,''));
  } else {
    passed++;
    console.log('PASS  '+f+(okLine?'  '+okLine.replace(/^• /,''):''));
  }
}
console.log(`\n${passed} passed, ${skipped} skipped, ${failed} failures (including unapproved skips).`);
process.exitCode=failed?1:0;
