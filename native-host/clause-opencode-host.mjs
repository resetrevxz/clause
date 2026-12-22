#!/usr/bin/env node
/**
 * Clause On-Demand OpenCode Native Messaging Host.
 * Spawned by Chrome ONLY when an analysis/question runs, then exits immediately (0 MB idle RAM).
 */
import { spawn } from 'node:child_process';
import os from 'node:os';

const DEFAULT_FALLBACKS = [
  'opencode/deepseek-v4.1-flash-free#low',
  'opencode/hy4-flash-free#none',
  'opencode/mimo-v2.6-flash-free',
  'opencode/iceman-free',
  'opencode/subq-savant-1.4-free',
  'opencode/deepseek-v4.1-flash-free'
];

function writeNativeMessage(obj) {
  const json = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  const packet = Buffer.concat([header, json]);
  return new Promise((resolve) => {
    process.stdout.write(packet, () => resolve());
  });
}

function readSingleNativeMessage() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let expectedLen = null;

    function tryDecode() {
      const buf = Buffer.concat(chunks);
      if (expectedLen === null) {
        if (buf.length < 4) return;
        expectedLen = buf.readUInt32LE(0);
        if (expectedLen > 8 * 1024 * 1024) {
          cleanup();
          reject(new Error('Incoming message too large'));
          return;
        }
      }
      if (buf.length >= 4 + expectedLen) {
        cleanup();
        try {
          const payload = buf.subarray(4, 4 + expectedLen).toString('utf8');
          resolve(JSON.parse(payload));
        } catch (err) {
          reject(new Error(`Invalid JSON message: ${err.message}`));
        }
      }
    }

    function onData(chunk) {
      chunks.push(chunk);
      tryDecode();
    }
    function onEnd() {
      cleanup();
      reject(new Error('Stdin closed before full message arrived'));
    }
    function onErr(err) {
      cleanup();
      reject(err);
    }
    function cleanup() {
      process.stdin.off('data', onData);
      process.stdin.off('end', onEnd);
      process.stdin.off('error', onErr);
    }

    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
    process.stdin.on('error', onErr);
  });
}

function runOpencodeVersion() {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const cmd = isWin ? 'cmd.exe' : 'opencode';
    const args = isWin ? ['/c', 'opencode', '--version'] : ['--version'];
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    let out = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      resolve('');
    }, 5000);

    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out.trim().split(/\r?\n/)[0] || '');
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve('');
    });
  });
}

function runOpencodeOnce(prompt, model, timeoutMs = 24000) {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const cmd = isWin ? 'cmd.exe' : 'opencode';
    const opencodeArgs = [
      '--standalone',
      'run',
      '-m',
      model,
      '--archived',
      '--format',
      'json'
    ];
    const args = isWin ? ['/c', 'opencode', ...opencodeArgs] : opencodeArgs;

    const child = spawn(cmd, args, {
      cwd: os.tmpdir(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error(`OpenCode timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Failed to spawn opencode: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const textParts = [];
      let rateLimited = false;
      let retryAfterMs = 0;
      let errorMsg = '';

      for (const line of lines) {
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'text' && ev.part?.text) {
            textParts.push(ev.part.text);
          } else if (ev.type === 'error') {
            const eType = ev.error?.type || '';
            const eMsg = ev.error?.message || '';
            if (ev.error?.status === 429 || /free-limit|rate/i.test(eType) || /limit/i.test(eMsg)) {
              rateLimited = true;
              if (typeof ev.error?.retryAfterMs === 'number') {
                retryAfterMs = ev.error.retryAfterMs;
              }
            }
            errorMsg = eMsg || eType || 'OpenCode error';
          }
        } catch {
          // Ignore non-JSON log lines
        }
      }

      const fullText = textParts.join('').trim();
      if (fullText) {
        resolve({ text: fullText, model });
        return;
      }

      const err = new Error(errorMsg || stderr.trim() || `OpenCode exited with code ${code}`);
      err.rateLimited = rateLimited;
      err.retryAfterMs = retryAfterMs;
      reject(err);
    });

    child.stdin.write(String(prompt || ''), 'utf8');
    child.stdin.end();
  });
}

async function runWithRotation(prompt, primaryModel, fallbackModels) {
  const queue = [];
  const seen = new Set();
  for (const m of [primaryModel, ...(Array.isArray(fallbackModels) ? fallbackModels : []), ...DEFAULT_FALLBACKS]) {
    if (m && typeof m === 'string' && !seen.has(m)) {
      seen.add(m);
      queue.push(m);
    }
  }

  let lastErr = null;
  let consecutiveRateLimits = 0;

  for (let i = 0; i < queue.length; i += 1) {
    const model = queue[i];
    try {
      const out = await runOpencodeOnce(prompt, model);
      return {
        ok: true,
        text: out.text,
        model: out.model,
        rotated: i > 0
      };
    } catch (err) {
      lastErr = err;
      if (err.rateLimited) {
        consecutiveRateLimits += 1;
        // OpenCode free tier shares one quota bucket — stop fast instead of retrying 6 models
        if (consecutiveRateLimits >= 2) break;
      } else {
        consecutiveRateLimits = 0;
      }
      if (i < queue.length - 1) continue;
    }
  }

  const retryMins = lastErr?.retryAfterMs ? Math.max(1, Math.round(lastErr.retryAfterMs / 60000)) : 0;
  const friendlyErr = lastErr?.rateLimited
    ? retryMins
      ? `OpenCode free limit reached (resets in ~${retryMins}m)`
      : 'OpenCode free hourly limit reached (resets shortly)'
    : lastErr?.message || 'All OpenCode models failed';

  return {
    ok: false,
    error: friendlyErr,
    rateLimited: Boolean(lastErr?.rateLimited),
    retryAfterMs: lastErr?.retryAfterMs || 0
  };
}

async function main() {
  try {
    const req = await readSingleNativeMessage();
    if (!req || !req.action) {
      await writeNativeMessage({ ok: false, error: 'Missing action' });
      process.exit(0);
    }

    if (req.action === 'ping') {
      const version = await runOpencodeVersion();
      if (!version) {
        await writeNativeMessage({ ok: false, error: 'opencode CLI not found in PATH' });
      } else {
        await writeNativeMessage({ ok: true, opencodeVersion: version, idleRamMb: 0 });
      }
      process.exit(0);
    }

    if (req.action === 'analyze' || req.action === 'ask') {
      const res = await runWithRotation(req.prompt, req.model, req.fallbackModels);
      await writeNativeMessage(res);
      process.exit(0);
    }

    await writeNativeMessage({ ok: false, error: `Unknown action: ${req.action}` });
    process.exit(0);
  } catch (err) {
    await writeNativeMessage({ ok: false, error: err?.message || 'Native host error' });
    process.exit(0);
  }
}

main();
