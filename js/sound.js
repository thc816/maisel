// Small synthesized sounds (no audio files). Browsers only allow sound after a touch,
// so the audio engine is started on the first tap and resumed whenever the app comes back.
let ctx, noise;
export const sound = { on: true };

function wake() {
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  } catch { /* no audio on this device */ }
}
for (const ev of ['pointerdown', 'pointerup', 'touchend', 'keydown']) addEventListener(ev, wake, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx) wake(); });

async function ready() {
  if (!sound.on || !ctx || document.hidden) return false;
  if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 300))]);
  return ctx.state === 'running';
}
function noiseSource() {
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ctx.createBufferSource();
  s.buffer = noise;
  return s;
}
function envelope(t, peak, attack, length) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  g.connect(ctx.destination);
  return g;
}
function tone(t, type, from, to, peak, attack, length) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  if (to !== from) o.frequency.exponentialRampToValueAtTime(to, t + length * 0.6);
  o.connect(envelope(t, peak, attack, length));
  o.start(t); o.stop(t + length + 0.02);
}

// A tile set down on the table: a crisp tick over a short, low knock.
export async function clack(delay = 0) {
  if (!await ready()) return;
  const t = ctx.currentTime + 0.005 + delay, v = 0.94 + Math.random() * 0.12;
  const n = noiseSource(), f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = 3200 * v; f.Q.value = 1.1;
  n.connect(f); f.connect(envelope(t, 0.5, 0.001, 0.035));
  n.start(t, Math.random() * 0.8, 0.06);
  tone(t, 'triangle', 1250 * v, 820 * v, 0.2, 0.001, 0.05);
  tone(t, 'sine', 330 * v, 170 * v, 0.45, 0.002, 0.1);
}
// Tiles coming back to the hand: a quick breath of air.
export async function whoosh() {
  if (!await ready()) return;
  const t = ctx.currentTime + 0.005;
  const n = noiseSource(), f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.Q.value = 1.4;
  f.frequency.setValueAtTime(500, t);
  f.frequency.exponentialRampToValueAtTime(2600, t + 0.13);
  f.frequency.exponentialRampToValueAtTime(700, t + 0.3);
  n.connect(f); f.connect(envelope(t, 0.75, 0.1, 0.32));
  n.start(t, Math.random() * 0.5, 0.36);
}
// Your turn: two soft bell notes.
export async function ding(delay = 0) {
  if (!await ready()) return;
  const t = ctx.currentTime + 0.01 + delay;
  [[659.25, 0], [987.77, 0.16]].forEach(([f, d]) => {
    tone(t + d, 'sine', f, f, 0.22, 0.006, 0.9);
    tone(t + d, 'sine', f * 2.01, f * 2.01, 0.05, 0.004, 0.4);
  });
}
