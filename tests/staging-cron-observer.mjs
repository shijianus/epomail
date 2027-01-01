import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
const [expectedVersion] = process.argv.slice(2);
if (!expectedVersion) throw Error('Expected deployed version');
const reportPath = process.env.EPOMAIL_STAGING_CRON_REPORT;
if (!reportPath) throw Error('EPOMAIL_STAGING_CRON_REPORT is required');
const child = spawn(process.execPath, ['mail-worker/node_modules/wrangler/bin/wrangler.js', 'tail', '--env', 'staging',
  '--config', 'mail-worker/wrangler.toml', '--format', 'json'], {
  cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }
});
const report = { schema: 'epomail.pqc.cron.v1', startedAt: new Date().toISOString(), expectedVersion,
  worker: 'epomail-staging', events: [], nightlyRetentionObserved: false };
let buffer = '', stderrBytes = 0;
const completion = new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', code => { if (report.events.length < 3) reject(Error(`Tail exited ${code} before three scheduled events`)); });
  child.stderr.on('data', chunk => { stderrBytes += chunk.length; });
  child.stdout.on('data', chunk => {
    buffer += chunk.toString();
    // Wrangler emits pretty JSON objects. Ignore banner lines without persisting request data.
    for (;;) {
      const start = buffer.indexOf('{');
      if (start < 0) { buffer = buffer.slice(-256); break; }
      let depth = 0, quoted = false, escaped = false, end = -1;
      for (let i = start; i < buffer.length; i++) {
        const ch = buffer[i];
        if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; }
        else if (ch === '"') quoted = true;
        else if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) { end = i + 1; break; }
      }
      if (end < 0) break;
      const raw = buffer.slice(start, end); buffer = buffer.slice(end);
      let event; try { event = JSON.parse(raw); } catch { continue; }
      if (!event.event?.cron || !event.event?.scheduledTime) continue;
      if (report.events.some(item => item.scheduledTime === event.event.scheduledTime)) continue;
      report.events.push({ timestamp: event.eventTimestamp, cron: event.event.cron,
        scheduledTime: event.event.scheduledTime, outcome: event.outcome,
        scriptVersion: event.scriptVersion?.id ?? null,
        exceptionCount: event.exceptions?.length ?? 0,
        maintenanceFailures: (event.logs ?? []).flatMap(x => x.message ?? []).filter(x => typeof x === 'string' && x.includes('maintenance_failed')).length });
      if (report.events.length === 3) resolve();
    }
  });
});
let timer;
try {
  await Promise.race([completion, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Three real scheduled invocations were not observed within 17 minutes')), 1020000); })]);
  assert.equal(report.events.length, 3);
  for (const [index, event] of report.events.entries()) {
    assert.equal(event.cron, '*/5 * * * *'); assert.equal(event.outcome, 'ok');
    assert.equal(event.exceptionCount, 0); assert.equal(event.maintenanceFailures, 0);
    assert.equal(event.scriptVersion, expectedVersion);
    if (index) {
      const delta = event.scheduledTime - report.events[index - 1].scheduledTime;
      assert.ok(delta >= 240000 && delta <= 360000, 'Cron events must be consecutive five-minute invocations');
    }
  }
  report.retentionTickObserved = report.events.some(event => {
    const time = new Date(event.scheduledTime);
    return time.getUTCHours() === 16 && time.getUTCMinutes() === 0;
  });
  report.passed = true;
} catch (error) { report.passed = false; report.error = error.message; process.exitCode = 1; }
finally {
  clearTimeout(timer);
  if (child.exitCode === null) {
    if (process.platform === 'win32') execFileSync(path.join(process.env.SystemRoot, 'System32/taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  report.finishedAt = new Date().toISOString(); report.tailProcessStopped = true;
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
