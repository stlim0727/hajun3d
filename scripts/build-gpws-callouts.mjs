// Author-time Gemini TTS synthesis for fixed GPWS / cockpit warning callouts.
// Generates identical cross-platform MP3 files in web/audio/gpws/ so every
// phone and desktop browser plays the exact same voice via Web Audio API.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const model = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts';
const voiceName = process.env.GEMINI_GPWS_VOICE || 'Orus';

export const GPWS_CALLOUTS = {
  stall: { phrase: 'STALL', text: 'Stall.' },
  pull_up: { phrase: 'PULL UP', text: 'Pull up.' },
  sink_rate: { phrase: 'SINK RATE', text: 'Sink rate.' },
  windshear: { phrase: 'WINDSHEAR', text: 'Windshear.' },
  terrain: { phrase: 'TERRAIN', text: 'Terrain.' },
  too_low_gear: { phrase: 'TOO LOW, GEAR', text: 'Too low, gear.' },
  engine_fire: { phrase: 'ENGINE FIRE', text: 'Engine fire.' },
  overspeed: { phrase: 'OVERSPEED', text: 'Overspeed.' },
};

const outputDir = path.resolve('web/audio/gpws');

function parseArgs() {
  const args = process.argv.slice(2);
  return {
    isCheck: args.includes('--check'),
    isForce: args.includes('--force'),
    only: (() => {
      const idx = args.indexOf('--only');
      return idx >= 0 && args[idx + 1] ? args[idx + 1] : null;
    })(),
  };
}

function findGeminiApiKey() {
  const envKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_FREE_KEY;
  if (envKey) return envKey.trim();

  const candidatePaths = [
    path.join(process.cwd(), '.env'),
    path.join(process.cwd(), '.env.local'),
    path.join(os.homedir(), '.env'),
  ];

  for (const envPath of candidatePaths) {
    try {
      const content = fsSync.readFileSync(envPath, 'utf8');
      const match = content.match(/(?:GEMINI_API_KEY|GOOGLE_API_KEY|GEMINI_FREE_KEY)\s*=\s*["']?([^"'\r\n]+)["']?/);
      if (match && match[1]) return match[1].trim();
    } catch {}
  }
  return null;
}

function parseSampleRate(mimeType) {
  const match = String(mimeType || '').match(/rate=(\d+)/i);
  return match ? Number(match[1]) : 24000;
}

async function synthesizeCallout(apiKey, prompt, attempt = 1) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      }),
    });
  } catch (err) {
    clearTimeout(timer);
    if (attempt < 3) {
      return synthesizeCallout(apiKey, prompt, attempt + 1);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (attempt < 3 && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      return synthesizeCallout(apiKey, prompt, attempt + 1);
    }
    throw new Error(`Gemini TTS failed (${res.status}): ${errText.slice(0, 400)}`);
  }

  const data = await res.json();
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
  if (!part?.inlineData?.data) {
    throw new Error(`No inline audio data returned: ${JSON.stringify(data).slice(0, 400)}`);
  }

  return {
    buffer: Buffer.from(part.inlineData.data, 'base64'),
    mimeType: part.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000',
  };
}

function encodeTrimmedMp3(rawBuffer, mimeType, outPath) {
  const tmpDir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'gpws-tts-'));
  try {
    const isPcm = /L16|pcm/i.test(mimeType);
    const inputPath = path.join(tmpDir, isPcm ? 'in.pcm' : 'in.audio');
    fsSync.writeFileSync(inputPath, rawBuffer);

    const sampleRate = parseSampleRate(mimeType);
    const inputArgs = isPcm
      ? ['-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', inputPath]
      : ['-i', inputPath];

    // Trim leading/trailing silence, normalize peak gently, encode compact mono MP3.
    execFileSync('ffmpeg', [
      '-y',
      ...inputArgs,
      '-af',
      'silenceremove=start_periods=1:start_silence=0.02:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_silence=0.04:start_threshold=-45dB,areverse,loudnorm=I=-16:TP=-1.5:LRA=7',
      '-ar', '24000',
      '-ac', '1',
      '-c:a', 'libmp3lame',
      '-b:a', '48k',
      outPath,
    ], { stdio: 'pipe' });
  } finally {
    fsSync.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const options = parseArgs();
  await fs.mkdir(outputDir, { recursive: true });

  const manifestPath = path.join(outputDir, 'manifest.json');
  let manifest = {};
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  } catch {}

  const ids = Object.keys(GPWS_CALLOUTS).filter((id) => !options.only || id === options.only);

  if (options.isCheck) {
    let missing = 0;
    for (const id of ids) {
      const mp3Path = path.join(outputDir, `${id}.mp3`);
      if (!fsSync.existsSync(mp3Path)) {
        console.warn(`[MISSING] web/audio/gpws/${id}.mp3`);
        missing++;
      }
    }
    if (missing > 0) {
      process.exitCode = 1;
      console.error(`Check failed: ${missing} GPWS callout clip(s) missing.`);
    } else {
      console.log(`✔ All ${ids.length} GPWS callout clips exist.`);
    }
    return;
  }

  const apiKey = findGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY not found in env or .env');
  }

  for (const id of ids) {
    const item = GPWS_CALLOUTS[id];
    const hash = createHash('sha256').update(`${model}:${voiceName}:${item.text}`).digest('hex').slice(0, 12);
    const outPath = path.join(outputDir, `${id}.mp3`);
    if (!options.isForce && fsSync.existsSync(outPath) && manifest[id]?.hash === hash) {
      console.log(`↷ Skipped ${id}.mp3 (up to date)`);
      continue;
    }

    process.stdout.write(`→ Synthesizing ${id}.mp3 (${item.phrase}) with ${voiceName}... `);
    const { buffer, mimeType } = await synthesizeCallout(apiKey, item.text);
    encodeTrimmedMp3(buffer, mimeType, outPath);
    const stat = fsSync.statSync(outPath);
    manifest[id] = {
      phrase: item.phrase,
      file: `audio/gpws/${id}.mp3`,
      voice: voiceName,
      model,
      hash,
      bytes: stat.size,
    };
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`done (${stat.size} bytes)`);
  }

  console.log(`✔ Generated GPWS callout clips in ${path.relative(process.cwd(), outputDir)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
