const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../gas/Code.gs'), 'utf8'), ctx);
let sent;
ctx.fsFetch_ = (_, opts) => { sent = JSON.parse(opts.payload); return []; };
ctx.fsEntriesByDate_('2027-01-04');
const ff = sent.structuredQuery.where.fieldFilter;
assert.equal(ff.field.fieldPath, 'date');
assert.equal(ff.op, 'IN');
assert.deepEqual(ff.value.arrayValue.values.map(v=>v.stringValue), ['2027-01-04','01/04','1/04','01/4','1/4','0104','104']);
const classify = (iso, records) => JSON.parse(JSON.stringify(ctx.journalFilingForDate_(
  ['Complete','Legacy','OldISO','None'].map(id=>({_id:id})), records, iso)));
const f = classify('2027-01-04', [
  {classId:'Complete',date:'2027-01-04'}, {classId:'Complete',date:'01/04'},
  {classId:'Legacy',date:'01/04',savedAt: Date.UTC(2027,0,4)},
  {classId:'OldISO',date:'2026-01-04'},
  {classId:'None',date:'01/05'}]);
assert.deepEqual(f.filed.map(c=>c._id), ['Complete']);
assert.deepEqual(f.uncertain.map(c=>c._id), ['Legacy']);
assert.deepEqual(f.missing.map(c=>c._id), ['OldISO','None']);
console.log('journal-year-notification.test OK');
