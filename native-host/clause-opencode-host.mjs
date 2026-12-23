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

const MODEL_NAME_RE = /^[a-zA-Z0-9._:/#-]{1,96}$/;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_VERSION_BYTES = 64 * 1024;
const ATTEMPT_TIMEOUT_MS = 24_000;
const MIN_ROTATE_REMAINING_MS = 3_000;
const DEFAULT_DEADLINE_MS = 60_000;
const MIN_DEADLINE_MS = 5_000;
const MAX_DEADLINE_MS = 90_000;

function isValidModelName(model) {
  return typeof model === 'string' && MODEL_NAME_RE.test(model);
}

function resolveDeadlineMs(rawDeadline) {
  if (rawDeadline === undefined || rawDeadline === null || rawDeadline === '') return DEFAULT_DEADLINE_MS;
  const n = Number(rawDeadline);
  if (!Number.isFinite(n)) return DEFAULT_DEADLINE_MS;
  return Math.min(MAX_DEADLINE_MS, Math.max(MIN_DEADLINE_MS, Math.trunc(n)));
}

function killProcessTree(child) {
  return new Promise((resolve) => {
    if (!child) {
      resolve();
      return;
    }
    if (process.platform === 'win32' && Number.isInteger(child.pid) && child.pid > 0) {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      let killer;
      try {
        killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true
        });
      } catch {
        try { child.kill(); } catch {}
        finish();
        return;
      }
      const fallback = setTimeout(() => {
        try { child.kill(); } catch {}
        finish();
      }, 3000);
      killer.on('error', () => {
        clearTimeout(fallback);
        try { child.kill(); } catch {}
        finish();
      });
      killer.on('close', () => {
        clearTimeout(fallback);
        finish();
      });
      return;
    }
    try { child.kill('SIGKILL'); } catch {}
    resolve();
  });
}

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

    let child;
    try {
      child = spawn(cmd, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch {
      resolve('');
      return;
    }

    let out = '';
    let settled = false;
    let timer = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };

    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessTree(child).finally(() => resolve(''));
    }, 5000);

    child.stdout.on('data', (d) => {
      if (settled) return;
      const text = d.toString('utf8');
      if (out.length + text.length > MAX_VERSION_BYTES) {
        out = (out + text).slice(0, MAX_VERSION_BYTES);
        return;
      }
      out += text;
    });
    child.stdout.on('error', () => {});
    child.stderr.on('data', () => {});
    child.stderr.on('error', () => {});
    child.on('close', () => {
      finish(out.trim().split(/\r?\n/)[0] || '');
    });
    child.on('error', () => finish(''));
  });
}

function appendBounded(chunks, currentBytes, chunk, onExceeded) {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  if (currentBytes + buf.length > MAX_OUTPUT_BYTES) {
    onExceeded();
    return currentBytes;
  }
  chunks.push(buf);
  return currentBytes + buf.length;
}

function runOpencodeOnce(prompt, model, timeoutMs = ATTEMPT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    if (!isValidModelName(model)) {
      reject(new Error('Invalid model name'));
      return;
    }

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

    let child;
    try {
      child = spawn(cmd, args, {
        cwd: os.tmpdir(),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch (err) {
      reject(new Error(`Failed to spawn opencode: ${err.message}`));
      return;
    }

    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timer = null;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimer();
      killProcessTree(child).finally(() => reject(err));
    };

    timer = setTimeout(() => {
      const err = new Error(`OpenCode timed out after ${Math.round(timeoutMs / 1000)}s`);
      err.timedOut = true;
      fail(err);
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      if (settled) return;
      stdoutBytes = appendBounded(stdoutChunks, stdoutBytes, d, () => {
        fail(new Error('OpenCode output exceeded 2 MB limit'));
      });
    });
    child.stdout.on('error', () => {});

    child.stderr.on('data', (d) => {
      if (settled) return;
      stderrBytes = appendBounded(stderrChunks, stderrBytes, d, () => {
        fail(new Error('OpenCode error output exceeded 2 MB limit'));
      });
    });
    child.stderr.on('error', () => {});

    child.on('error', (err) => {
      fail(new Error(`Failed to spawn opencode: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimer();

      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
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

    child.stdin.on('error', () => {});
    try {
      child.stdin.end(String(prompt || ''), 'utf8');
    } catch {
      // Child may have exited before stdin write completed; close/error handlers settle.
    }
  });
}

async function runWithRotation(prompt, primaryModel, fallbackModels, deadlineMs) {
  if (!isValidModelName(primaryModel)) {
    return { ok: false, error: 'Invalid model name', rateLimited: false, retryAfterMs: 0 };
  }
  if (fallbackModels !== undefined && fallbackModels !== null && !Array.isArray(fallbackModels)) {
    return { ok: false, error: 'Invalid fallbackModels', rateLimited: false, retryAfterMs: 0 };
  }
  const fallbacks = Array.isArray(fallbackModels) ? fallbackModels : [];
  if (!fallbacks.every(isValidModelName)) {
    return { ok: false, error: 'Invalid fallbackModels', rateLimited: false, retryAfterMs: 0 };
  }

  const safeDeadlineMs = resolveDeadlineMs(deadlineMs);
  const deadlineAt = Date.now() + safeDeadlineMs;

  const queue = [];
  const seen = new Set();
  for (const m of [primaryModel, ...fallbacks, ...DEFAULT_FALLBACKS]) {
    if (isValidModelName(m) && !seen.has(m)) {
      seen.add(m);
      queue.push(m);
    }
  }

  let lastErr = null;
  let consecutiveRateLimits = 0;
  let exhaustedDeadline = false;

  for (let i = 0; i < queue.length; i += 1) {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs < MIN_ROTATE_REMAINING_MS) {
      exhaustedDeadline = true;
      break;
    }
    const model = queue[i];
    try {
      const out = await runOpencodeOnce(prompt, model, Math.min(ATTEMPT_TIMEOUT_MS, remainingMs));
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
    }
  }

  const timedOut = !lastErr?.rateLimited &&
    (exhaustedDeadline || Boolean(lastErr?.timedOut) || Date.now() >= deadlineAt - MIN_ROTATE_REMAINING_MS);
  const retryMins = lastErr?.retryAfterMs ? Math.max(1, Math.round(lastErr.retryAfterMs / 60000)) : 0;
  const friendlyErr = lastErr?.rateLimited
    ? retryMins
      ? `OpenCode free limit reached (resets in ~${retryMins}m)`
      : 'OpenCode free hourly limit reached (resets shortly)'
    : timedOut
      ? `OpenCode request timed out after ${Math.round(safeDeadlineMs / 1000)}s`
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
      if (!isValidModelName(req.model)) {
        await writeNativeMessage({ ok: false, error: 'Invalid model name' });
        process.exit(0);
      }
      const fallbackModels = req.fallbackModels === undefined || req.fallbackModels === null ? [] : req.fallbackModels;
      if (!Array.isArray(fallbackModels) || fallbackModels.length > 16 || !fallbackModels.every(isValidModelName)) {
        await writeNativeMessage({ ok: false, error: 'Invalid fallbackModels' });
        process.exit(0);
      }
      if (typeof req.prompt !== 'string' || !req.prompt) {
        await writeNativeMessage({ ok: false, error: 'Missing prompt' });
        process.exit(0);
      }
      const deadlineMs = resolveDeadlineMs(req.deadlineMs);
      const res = await runWithRotation(req.prompt, req.model, fallbackModels, deadlineMs);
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
