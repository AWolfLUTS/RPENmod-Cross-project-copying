// Portable fragment schema (v4). Pure data + codec, no editor access.
import { safeBeatValue } from './beat.mjs';

export const MAGIC = 'RPEN-XCLIP';
export const SCHEMA = 4;

// Hard caps. They are generous for real charts but stop hostile indices from
// driving unbounded loops / allocations on the UI thread.
export const MAX_EVENT_LAYERS = 64;
export const MAX_LINES = 16384;
export const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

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

  const isEvent = event => Boolean(event) && isBeat(event.startTime) && isBeat(event.endTime);
  const isLineIndex = value => Number.isInteger(value) && value >= 0 && value < MAX_LINES;
  const isLayer = value => Number.isInteger(value) && value >= 0 && value < MAX_EVENT_LAYERS;
  const isSafeKey = key => typeof key === 'string' && key.length > 0 && key.length <= 128 && !DANGEROUS_KEYS.has(key);

  for (const entry of payload.notes) {
    if (!entry || !entry.note || !isEvent(entry.note)) return { ok: false, error: '音符拍数无效' };
    if (entry.line !== undefined && !isLineIndex(entry.line)) return { ok: false, error: '音符线号无效' };
  }
  for (const entry of payload.events) {
    if (!entry || !entry.event || !isEvent(entry.event)) return { ok: false, error: '事件拍数无效' };
    if (!entry.type || typeof entry.type !== 'string') return { ok: false, error: '事件类型无效' };
    if (entry.line !== undefined && !isLineIndex(entry.line)) return { ok: false, error: '事件线号无效' };
    if (entry.layer !== undefined && !isLayer(entry.layer)) return { ok: false, error: '事件层号无效' };
  }
  for (const area of payload.noise ?? []) {
    if (!validNoiseArea(area)) return { ok: false, error: '噪域拍数无效' };
  }
  for (const group of payload.noiseEvents ?? []) {
    if (!group || typeof group !== 'object') return { ok: false, error: '噪域事件结构无效' };
    for (const list of Object.values(group.events ?? {})) {
      if (!Array.isArray(list) || !list.every(isEvent)) return { ok: false, error: '噪域事件拍数无效' };
    }
  }
  for (const entry of payload.globalEvents ?? []) {
    if (!entry || !isSafeKey(entry.typeId) || !isSafeKey(entry.columnId)) return { ok: false, error: '全局事件标识无效' };
    if (!isEvent(entry.event)) return { ok: false, error: '全局事件拍数无效' };
  }
  if (payload.lineProperties !== undefined && payload.lineProperties !== null) {
    if (!validLineProperties(payload.lineProperties)) return { ok: false, error: '整线数据无效' };
  }
  if (payload.lineShells !== undefined && payload.lineShells !== null) {
    if (!Array.isArray(payload.lineShells) || payload.lineShells.length > MAX_LINES) return { ok: false, error: '判定线数量超限' };
    for (const shell of payload.lineShells) {
      if (!validLineShell(shell)) return { ok: false, error: '判定线结构无效' };
    }
  }
  if (payload.lineIndex !== undefined && payload.lineIndex !== null && !isLineIndex(payload.lineIndex)) {
    return { ok: false, error: '判定线编号无效' };
  }
  if (payload.lineCount !== undefined && payload.lineCount !== null
    && (!Number.isInteger(payload.lineCount) || payload.lineCount < 0 || payload.lineCount > MAX_LINES)) {
    return { ok: false, error: '判定线数量超限' };
  }
  if (payload.range !== undefined && payload.range !== null) {
    if (!Array.isArray(payload.range) || payload.range.length !== 2) return { ok: false, error: '区间无效' };
    if (!Number.isFinite(payload.range[0]) || !Number.isFinite(payload.range[1]) || payload.range[1] < payload.range[0]) {
      return { ok: false, error: '区间无效' };
    }
  }
  if (payload.customSelection !== undefined && payload.customSelection !== null) {
    if (typeof payload.customSelection !== 'object') return { ok: false, error: '自定义勾选无效' };
    for (const key of Object.keys(payload.customSelection)) {
      if (!isLineIndex(Number(key))) return { ok: false, error: '自定义勾选线号无效' };
    }
  }
  return { ok: true };
}

function isBeat(value) {
  return Number.isFinite(safeBeatValue(value));
}

function validNoiseArea(area) {
  if (!area || !isBeat(area.appearTime) || !isBeat(area.disappearTime)) return false;
  for (const type of NOISE_TRACKS) {
    const list = area[type];
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every(event => Boolean(event) && isBeat(event.startTime) && isBeat(event.endTime))) return false;
  }
  return true;
}

function validLineProperties(line) {
  if (!line || typeof line !== 'object') return false;
  if (!Array.isArray(line.notes)) return false;
  if (!line.notes.every(event => Boolean(event) && isBeat(event.startTime) && isBeat(event.endTime))) return false;
  if (!Array.isArray(line.eventLayers) || line.eventLayers.length > MAX_EVENT_LAYERS) return false;
  for (const bucket of line.eventLayers) {
    if (!bucket || typeof bucket !== 'object') return false;
    for (const list of Object.values(bucket)) {
      if (!Array.isArray(list) || !list.every(event => Boolean(event) && isBeat(event.startTime) && isBeat(event.endTime))) return false;
    }
  }
  for (const list of Object.values(line.extended ?? {})) {
    if (!Array.isArray(list) || !list.every(event => Boolean(event) && isBeat(event.startTime) && isBeat(event.endTime))) return false;
  }
  return true;
}

function validLineShell(shell) {
  if (!shell || typeof shell !== 'object') return false;
  if (shell.notes !== undefined && (!Array.isArray(shell.notes) || !shell.notes.every(event => Boolean(event) && isBeat(event.startTime) && isBeat(event.endTime)))) return false;
  if (shell.eventLayers !== undefined && (!Array.isArray(shell.eventLayers) || shell.eventLayers.length > MAX_EVENT_LAYERS)) return false;
  return true;
}
