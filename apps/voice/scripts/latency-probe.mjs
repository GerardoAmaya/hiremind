// Mide la latencia de turno contra el gateway real (y Gemini Live), sin navegador.
// Uso: PROBE_TICKET=<ticket> node scripts/latency-probe.mjs <archivo.pcm>... (PCM 16-bit LE mono 16 kHz, uno por turno)
// El ticket se pide a la API (POST /v1/candidate/rounds/behavioral/ticket) con la sesión del candidato.
// Latencia = desde el último frame CON VOZ enviado hasta el primer audio de respuesta.
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';

const URL = process.env.PROBE_URL ?? 'ws://localhost:4001/v1/voice';
const ORIGIN = process.env.PROBE_ORIGIN ?? 'http://localhost:3000';
const TICKET = process.env.PROBE_TICKET;
if (!TICKET) throw new Error('Set PROBE_TICKET (voice ticket from the API)');
const CHUNK = 1280; // 40 ms a 16 kHz
const VOICE_RMS = 0.015;
const files = process.argv.slice(2);
if (files.length === 0) throw new Error('Pass at least one .pcm file');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rms = (buf) => {
  let sum = 0;
  for (let i = 0; i < buf.length; i += 2) {
    const v = buf.readInt16LE(i) / 0x8000;
    sum += v * v;
  }
  return Math.sqrt(sum / (buf.length / 2));
};

const ws = new WebSocket(URL, { origin: ORIGIN });
let lastVoiceAt = 0;
let waiting = false;
let resolveTurn = () => {};
const results = [];

ws.on('message', (data, isBinary) => {
  if (isBinary) {
    if (waiting) {
      waiting = false;
      resolveTurn(performance.now() - lastVoiceAt);
    }
    return;
  }
  const msg = JSON.parse(String(data));
  if (msg.type === 'transcript') process.stdout.write(`  [${msg.speaker}] ${msg.text}\n`);
  if (msg.type === 'error') console.error('error:', msg.code, msg.message);
});

await new Promise((resolve, reject) => {
  ws.on('open', () => ws.send(JSON.stringify({ type: 'start', ticket: TICKET })));
  ws.on('message', (d, bin) => !bin && JSON.parse(String(d)).type === 'ready' && resolve());
  ws.on('close', (code) => reject(new Error(`closed ${code}`)));
});

const silence = Buffer.alloc(CHUNK);
for (const file of files) {
  const audio = readFileSync(file);
  const turn = new Promise((r) => (resolveTurn = r));
  // Espera a que el entrevistador termine de "hablar" antes del siguiente turno.
  await sleep(4000);
  for (let off = 0; off < audio.length; off += CHUNK) {
    const chunk = audio.subarray(off, Math.min(audio.length, off + CHUNK));
    if (chunk.length % 2 !== 0) break;
    ws.send(chunk);
    if (rms(chunk) >= VOICE_RMS) lastVoiceAt = performance.now();
    await sleep(40);
  }
  waiting = true;
  // Silencio en tiempo real para que el VAD del proveedor detecte el fin del turno.
  const silenceLoop = (async () => {
    while (waiting) {
      ws.send(silence);
      await sleep(40);
    }
  })();
  const latency = await Promise.race([turn, sleep(15000).then(() => null)]);
  waiting = false;
  await silenceLoop;
  results.push(latency);
  console.log(
    `turn ${results.length}: ${latency === null ? 'timeout' : `${Math.round(latency)} ms`}`,
  );
}

ws.send(JSON.stringify({ type: 'stop' }));
ws.close();
const ok = results.filter((x) => x !== null).sort((a, b) => a - b);
const pct = (p) => ok[Math.min(ok.length, Math.max(1, Math.ceil((p / 100) * ok.length))) - 1];
if (ok.length)
  console.log(`\nn=${ok.length}  p50=${Math.round(pct(50))} ms  p95=${Math.round(pct(95))} ms`);
