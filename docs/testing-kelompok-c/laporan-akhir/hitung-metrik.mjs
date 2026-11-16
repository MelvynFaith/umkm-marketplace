// Menghitung metrik Test Summary Report dari daftar test case dan log defect.
// Pemakaian dari folder repository (Node.js 20 atau lebih baru):
//   node docs/testing-kelompok-c/laporan-akhir/hitung-metrik.mjs [test-cases.csv] [defect-log.csv]
// Keluaran berupa tabel Markdown untuk disalin ke test-summary-report.md. Skrip hanya membaca berkas.
import { readFile } from 'node:fs/promises';

const here = new URL('./', import.meta.url);
const casesPath = process.argv[2] ?? new URL('../minggu-11/Test_Cases_Reservasi_Klinik.csv', here);
const defectsPath = process.argv[3] ?? new URL('../laporan-defect/defect-log.csv', here);

// CSV RFC 4180: field bertanda kutip boleh memuat koma, baris baru dan kutip ganda ("").
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some(value => value !== '')) rows.push(row);
  const [header, ...data] = rows;
  return data.map(values => Object.fromEntries(header.map((name, index) => [name.trim(), (values[index] ?? '').trim()])));
}

const statuses = ['Pass', 'Fail', 'Blocked', 'Not Run'];
const severities = ['Critical', 'High', 'Medium', 'Low'];
const percent = (part, whole) => whole ? `${(100 * part / whole).toFixed(1)}%` : '-';
const table = (header, rows) => [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.join(' | ')} |`)].join('\n');

const cases = parseCsv(await readFile(casesPath, 'utf8'));
const defects = parseCsv(await readFile(defectsPath, 'utf8'));
const problems = [];

for (const testCase of cases) {
  testCase.status = testCase.Status || 'Not Run';
  if (!statuses.includes(testCase.status)) problems.push(`${testCase.ID}: status "${testCase.status}" tidak dikenal`);
  testCase.edge = testCase.ID.startsWith('EC-');
}
const count = (list, status) => list.filter(c => c.status === status).length;
const main = cases.filter(c => !c.edge), edge = cases.filter(c => c.edge);

console.log('### 4.1 Eksekusi test case\n');
console.log(table(['Status', 'Utama', 'Edge case', 'Total'], [
  ...statuses.map(s => [s, count(main, s), count(edge, s), count(cases, s)]),
  ['**Total**', main.length, edge.length, cases.length],
]));
const pass = count(cases, 'Pass'), fail = count(cases, 'Fail');
const failed = cases.filter(c => c.status === 'Fail');
const failWithDefect = failed.filter(c => c['ID defect']).length;
console.log('\n' + table(['Metrik', 'Nilai'], [
  ['Persentase eksekusi', percent(pass + fail, cases.length)],
  ['Pass rate', percent(pass, pass + fail)],
  ['Kasus Fail yang memiliki defect', `${failWithDefect}/${failed.length} (${percent(failWithDefect, failed.length)})`],
]));
for (const c of failed) if (!c['ID defect']) problems.push(`${c.ID}: Fail tanpa ID defect`);

console.log('\n### 4.2 Hasil per requirement\n');
const requirements = [...new Set(cases.map(c => c['Requirement ID']))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
console.log(table(['Requirement', 'Kasus', ...statuses], requirements.map(req => {
  const list = cases.filter(c => c['Requirement ID'] === req);
  return [req, list.length, ...statuses.map(s => count(list, s))];
})));

console.log('\n### 4.3 Defect\n');
const open = new Set(['New', 'Confirmed', 'Reopened']);
const everFixed = d => ['Fixed', 'Closed', 'Reopened'].includes(d.status) || d.hasil_retest;
console.log(table(['Severity', 'Ditemukan', 'Fixed', 'Closed', 'Reopened', 'Rejected/Duplicate', 'Deferred', 'Masih terbuka'], severities.map(sev => {
  const list = defects.filter(d => d.severity === sev);
  const n = status => list.filter(d => d.status === status).length;
  return [sev, list.length, n('Fixed'), n('Closed'), n('Reopened'), n('Rejected') + n('Duplicate'), n('Deferred'), list.filter(d => open.has(d.status)).length];
})));
const closed = defects.filter(d => d.status === 'Closed').length;
const reopened = defects.filter(d => d.status === 'Reopened').length;
const valid = defects.filter(d => !['Rejected', 'Duplicate'].includes(d.status));
console.log('\n' + table(['Metrik', 'Nilai'], [
  ['Defect per jenis', ['Fungsional', 'Keamanan', 'Performa'].map(j => `${j} ${defects.filter(d => d.jenis === j).length}`).join(', ')],
  ['Keberhasilan retest', `${closed}/${closed + reopened} (${percent(closed, closed + reopened)})`],
  ['Defect valid per requirement', requirements.length ? (valid.length / requirements.length).toFixed(2) : '-'],
  ['Defect yang pernah dinyatakan Fixed', defects.filter(everFixed).length],
]));

const ids = new Set(cases.map(c => c.ID));
for (const d of defects) {
  if (!severities.includes(d.severity)) problems.push(`${d.id}: severity "${d.severity}" tidak dikenal`);
  for (const tc of d.test_case.split(/[;\s]+/).filter(Boolean)) if (!ids.has(tc)) problems.push(`${d.id}: test case ${tc} tidak ada di daftar kasus`);
}
if (problems.length) console.log('\n### Perlu diperiksa\n\n' + problems.map(p => `- ${p}`).join('\n'));
