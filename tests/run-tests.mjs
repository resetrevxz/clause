import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { analyzeHeuristically, answerHeuristically } from '../src/shared/heuristic-engine.js';
import { buildAnalyzePrompt, extractJsonObject, preparePolicyText } from '../src/shared/prompt-builder.js';
import { normalizeAnalysisResult, scoreToGrade } from '../src/shared/types.js';
import { extractRegistrableDomain, lookupTosdr } from '../src/shared/tosdr.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const SAMPLE_HOSTILE_TOS = `
Terms of Service — Acme Cloud Inc.

1. License to Your Content.
You retain all ownership rights in your user content. However, by uploading files, you grant Acme a perpetual, irrevocable, worldwide, royalty-free, sublicensable license to host, display, modify, and distribute your content. We may also use your content and inputs to train our artificial intelligence and machine learning models.

2. Billing and Subscriptions.
Paid plans automatically renew at the end of each billing cycle unless canceled beforehand. All fees and payments are final and non-refundable. We reserve the right to change pricing at any time upon future billing cycles. You may cancel your subscription at any time in billing settings.

3. Privacy and Data Sharing.
We collect precise geolocation data and may share your personal information with third-party advertising networks for targeted advertising. If Acme is involved in a merger or acquisition, we may transfer your personal data as part of the transaction. You have the right to request deletion of your personal information under applicable law.

4. Account Termination.
Acme may suspend or terminate your account at any time, for any reason, without prior notice or liability.

5. Disputes and Arbitration.
All disputes shall be resolved exclusively through binding individual arbitration, and you waive any right to participate in a class action lawsuit or trial by jury. You may opt out of this arbitration clause within 30 days by emailing legal@acme.example.
`;

const SAMPLE_FRIENDLY_PRIVACY = `
Privacy Notice — Calm Notes

We don\u2019t sell your personal information. We don\u2019t use your content or inputs to train AI models.
We don\u2019t collect biometric data or precise geolocation data, and we don\u2019t use targeted advertising.
You retain ownership rights in your content, and you have the right to request deletion and data portability at any time.
We will provide at least 30 days advance notice before any material changes take effect. You can cancel at any time.
`;

function callNativeHost(runHostCmd, message) {
  return new Promise((resolve, reject) => {
    const child = spawn('cmd.exe', ['/c', runHostCmd], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    const body = Buffer.from(JSON.stringify(message), 'utf8');
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length, 0);

    const outChunks = [];
    let errText = '';
    child.stdout.on('data', (d) => outChunks.push(d));
    child.stderr.on('data', (d) => { errText += d.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      const buf = Buffer.concat(outChunks);
      if (buf.length < 4) {
        reject(new Error(`Native host returned empty stdout (exit=${code}, stderr=${errText})`));
        return;
      }
      const len = buf.readUInt32LE(0);
      const jsonStr = buf.subarray(4, 4 + len).toString('utf8');
      resolve(JSON.parse(jsonStr));
    });

    child.stdin.write(Buffer.concat([header, body]));
    child.stdin.end();
  });
}

async function run() {
  let passed = 0;
  function ok(name) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  }

  // 1. Manifest & assets integrity
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  for (const iconPath of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(rootDir, iconPath)), `Missing icon: ${iconPath}`);
  }
  assert.ok(fs.existsSync(path.join(rootDir, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(rootDir, manifest.side_panel.default_path)));
  for (const cs of manifest.content_scripts) {
    for (const jsFile of cs.js) {
      assert.ok(fs.existsSync(path.join(rootDir, jsFile)), `Missing content script: ${jsFile}`);
    }
  }
  ok('Manifest V3 & referenced files exist');

  // 2. Heuristic engine on hostile ToS
  const hostile = analyzeHeuristically(SAMPLE_HOSTILE_TOS, {
    url: 'https://acme.example/terms',
    domain: 'acme.example',
    title: 'Acme Terms of Service',
    docType: 'Terms of Service'
  });
  assert.ok(hostile.score >= 60, `Expected high score >= 60, got ${hostile.score}`);
  assert.ok(['D', 'F'].includes(hostile.grade), `Expected D or F, got ${hostile.grade}`);
  assert.ok(hostile.counts.high >= 6, `Expected >= 6 high findings, got ${hostile.counts.high}`);
  assert.ok(hostile.counts.good >= 2, `Expected >= 2 protective findings, got ${hostile.counts.good}`);
  assert.ok(hostile.findings.every((f) => f.quote.length > 20), 'Every heuristic finding should carry a verbatim quote');
  ok(`Heuristic hostile ToS scoring (score=${hostile.score}, grade=${hostile.grade}, findings=${hostile.findings.length})`);

  // 3. Heuristic negative-lookahead check on friendly privacy notice
  const friendly = analyzeHeuristically(SAMPLE_FRIENDLY_PRIVACY, {
    url: 'https://calmnotes.example/privacy',
    domain: 'calmnotes.example',
    title: 'Calm Notes Privacy Notice',
    docType: 'Privacy Policy'
  });
  assert.equal(friendly.counts.high, 0, `Friendly notice should have 0 high flags, got ${friendly.counts.high}`);
  assert.ok(['A', 'B'].includes(friendly.grade), `Expected A/B grade, got ${friendly.grade}`);
  ok(`Heuristic friendly policy negative-lookahead (score=${friendly.score}, grade=${friendly.grade})`);

  // 4. Heuristic Q&A fallback
  const qa = answerHeuristically(SAMPLE_HOSTILE_TOS, 'Can they train AI on my uploads?');
  assert.ok(/train/i.test(qa.quote), 'Expected Q&A to surface training quote');
  ok('Heuristic Q&A keyword synthesis');

  // 5. Prompt builder & JSON extraction resilience
  const longDoc = `${'Intro filler paragraph.\n\n'.repeat(200)}Binding arbitration and class action waiver apply here.\n\n${'Footer text.\n\n'.repeat(200)}`;
  const prepared = preparePolicyText(longDoc, 900);
  assert.ok(prepared.length <= 900);
  assert.ok(/binding arbitration/i.test(prepared), 'High-signal clause must be preserved when trimming long policy');
  const parsedWrapped = extractJsonObject('Sure! Here is your JSON:\n```json\n{"score":72,"headline":"Test","tldr":["A"],"findings":[]}\n```');
  assert.equal(parsedWrapped.score, 72);
  assert.equal(scoreToGrade(72), 'D');
  ok('Prompt builder smart trimming & fenced JSON extraction');

  // 6. ToS;DR domain helper & live public API lookup
  assert.equal(extractRegistrableDomain('www.support.discord.com'), 'discord.com');
  assert.equal(extractRegistrableDomain('legal.bbc.co.uk'), 'bbc.co.uk');
  const tosdr = await lookupTosdr('discord.com');
  assert.ok(tosdr && tosdr.grade === 'E', `Expected Discord ToS;DR grade E, got ${JSON.stringify(tosdr)}`);
  ok(`Live ToS;DR API lookup (Discord -> Grade ${tosdr.grade})`);

  // 7. Live OpenCode Native Messaging Host stdio wire test (ping + real analyze)
  const runHostCmd = path.join(rootDir, 'native-host', 'run-host.cmd');
  const pingRes = await callNativeHost(runHostCmd, { action: 'ping' });
  assert.equal(pingRes.ok, true, `Ping failed: ${JSON.stringify(pingRes)}`);
  assert.equal(pingRes.idleRamMb, 0);
  assert.ok(pingRes.opencodeVersion.includes('opencode'), `Unexpected version: ${pingRes.opencodeVersion}`);
  ok(`Native host stdio wire ping (${pingRes.opencodeVersion}, idleRamMb=${pingRes.idleRamMb})`);

  const prompt = buildAnalyzePrompt(SAMPLE_HOSTILE_TOS, { title: 'Acme Terms', domain: 'acme.example' });
  const analyzeStart = Date.now();
  const aiResp = await callNativeHost(runHostCmd, {
    action: 'analyze',
    prompt,
    model: 'opencode/deepseek-v4.1-flash-free'
  });
  const elapsedMs = Date.now() - analyzeStart;
  assert.equal(aiResp.ok, true, `Native host analyze failed: ${JSON.stringify(aiResp)}`);
  const aiJson = extractJsonObject(aiResp.text);
  const normalized = normalizeAnalysisResult(aiJson, {
    url: 'https://acme.example/terms',
    domain: 'acme.example',
    title: 'Acme Terms of Service',
    docType: 'Terms of Service',
    engine: 'opencode',
    model: aiResp.model
  });
  assert.ok(normalized.findings.length >= 4, `Expected >= 4 AI findings, got ${normalized.findings.length}`);
  assert.ok(normalized.score >= 50, `Expected AI score >= 50 for hostile ToS, got ${normalized.score}`);
  ok(`Live OpenCode native host end-to-end analysis (${aiResp.model}, rotated=${aiResp.rotated}, ${elapsedMs}ms, grade=${normalized.grade}, score=${normalized.score}, findings=${normalized.findings.length})`);

  console.log(`\nAll ${passed} tests passed.`);
}

run().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
