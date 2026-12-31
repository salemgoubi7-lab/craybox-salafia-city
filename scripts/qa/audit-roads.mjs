// PHASE 1 — automated meter-by-meter geometric audit of the Salafia City road network.
// Boots the real district in headless Chromium, injects the audit engine and samples every
// road / sidewalk / viaduct surface at 2 m against the graded heightfield.
import fs from 'node:fs';
import path from 'node:path';
import { launch, enterWorld, loadAuditBundle, outPath, close } from './browser.mjs';

const step = Number(process.env.AUDIT_STEP || 2);
const strict = process.env.AUDIT_STRICT === '1';

const { browser, page, logs } = await launch();
let report;
try {
  await enterWorld(page);
  await loadAuditBundle(page);
  report = await page.evaluate((s) => window.SALAFIA_ROAD_AUDIT.runAuditOnWindow({ step: s }), step);
  const text = await page.evaluate((r) => window.SALAFIA_ROAD_AUDIT.summarizeReport(r), report);
  console.log(text);
  const dir = outPath('reports');
  fs.writeFileSync(path.join(dir, 'road-audit.json'), JSON.stringify(report, null, 1));
  const lines = [];
  lines.push('# Salafia City road audit');
  lines.push('');
  lines.push(`- generated: ${report.generatedAt}`);
  lines.push(`- sampling: every ${report.step} m`);
  lines.push(`- roads: ${report.roadsInspected} (${report.lengthM} m), samples: ${report.samples}`);
  lines.push(`- result: ${report.passed ? 'PASS' : 'FAIL'} (${report.critical} critical)`);
  lines.push('');
  lines.push('| category | critical | warning | worst | roads |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const [k, v] of Object.entries(report.summary)) {
    lines.push(`| ${k} | ${v.critical} | ${v.warning} | ${v.worst} | ${v.roads} |`);
  }
  lines.push('');
  lines.push('## Worst hotspots');
  lines.push('');
  lines.push('| road | category | count |');
  lines.push('| --- | --- | --- |');
  for (const h of report.hotspots) lines.push(`| ${h.roadId} | ${h.category} | ${h.count} |`);
  fs.writeFileSync(path.join(dir, 'road-audit.md'), lines.join('\n') + '\n');
  console.log(`\nreport -> ${dir}`);
} finally {
  await close(browser);
}
const errors = logs.filter((l) => /pageerror|\[error\]/.test(l));
if (errors.length) console.log('page errors:\n' + errors.slice(0, 10).join('\n'));
if (strict && !report?.passed) process.exit(2);
