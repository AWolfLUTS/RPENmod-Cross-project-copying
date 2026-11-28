// Portable fragment schema (v4). Pure data + codec, no editor access.
export const MAGIC = 'RPEN-XCLIP';
export const SCHEMA = 4;

// Six copy modes.
export const MODES = ['default', 'sync', 'noise', 'line', 'chart', 'custom'];
// Noise depth for the noise mode (and custom noise events).
export const NOISE_DEPTHS = ['full', 'basic', 'events'];

// Event tracks that live in `line.eventLayers[layer][type]`.
export const EVENT_TYPES = ['moveXEvents', 'moveYEvents', 'rotateEvents', 'alphaEvents', 'speedEvents'];
// Noise area tracks.
export const NOISE_TRACKS = ['activeIntervals', 'moveXEvents', 'moveYEvents', 'rotateEvents', 'scaleXEvents', 'scaleYEvents'];
// Default noise layer id (matches RPEN's DEFAULT_NOISE_LAYER).
export const DEFAULT_NOISE_LAYER = 'default';

export function normalizeMode(value) {
  return MODES.includes(value) ? value : 'default';
}

export function normalizeNoiseDepth(value) {
  return NOISE_DEPTHS.includes(value) ? value : 'full';
}

export function encode(payload) {
  return MAGIC + ':' + JSON.stringify(payload);
}

export function decode(text) {
  if (typeof text !== 'string') return null;
  const prefix = MAGIC + ':';
  if (!text.startsWith(prefix)) return null;
  let parsed;
  try { parsed = JSON.parse(text.slice(prefix.length)); }
  catch { return null; }
  if (!parsed || parsed.magic !== MAGIC || parsed.schema !== SCHEMA) return null;
  if (!Array.isArray(parsed.notes) || !Array.isArray(parsed.events)) return null;
  return parsed;
}

// Content signature: identical selections dedupe; different sections never do.
export function hashPayload(payload) {
  const text = JSON.stringify({
    mode: payload?.mode ?? '',
    syncLayers: payload?.syncLayers ?? false,
    noiseDepth: payload?.noiseDepth ?? '',
    lineIndex: payload?.lineIndex ?? null,
    range: payload?.range ?? null,
    customSelection: payload?.customSelection ?? null,
    notes: payload?.notes ?? [],
    events: payload?.events ?? [],
    noise: payload?.noise ?? [],
    noiseEvents: payload?.noiseEvents ?? [],
    noiseLayers: payload?.noiseLayers ?? null,
    lineProperties: payload?.lineProperties ?? null,
    globalEvents: payload?.globalEvents ?? [],
    anchorBeat: payload?.anchorBeat ?? 0,
  });
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16) + '-' + text.length.toString(16);
}

export function validatePayload(payload) {
  if (!payload || payload.magic !== MAGIC) return { ok: false, error: '片段标识无效' };
  if (payload.schema !== SCHEMA) return { ok: false, error: '片段版本不兼容' };
  if (!Array.isArray(payload.notes) || !Array.isArray(payload.events)) return { ok: false, error: '片段结构无效' };
  if (!Number.isFinite(payload.anchorBeat)) return { ok: false, error: '片段缺少锚点' };
  return { ok: true };
}
