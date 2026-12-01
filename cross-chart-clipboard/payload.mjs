// Portable fragment schema (v4). Pure data + codec, no editor access.
import { safeBeatValue } from './beat.mjs';

export const MAGIC = 'RPEN-XCLIP';
export const SCHEMA = 4;

// Hard caps. They are generous for real charts but stop hostile indices from
// driving unbounded loops / allocations on the UI thread.
export const MAX_EVENT_LAYERS = 64;
export const MAX_LINES = 16384;
export const MAX_ABS_BEAT = 1e7;
export const MAX_ABS_POSITION = 1e6;
export const MAX_ITEMS = 500000;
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
  if (!isBeatNumber(payload.anchorBeat)) return { ok: false, error: '片段缺少锚点或锚点越界' };

  const isEvent = isValidEvent;
  const isNote = isValidNote;
  const isLineIndex = value => Number.isInteger(value) && value >= 0 && value < MAX_LINES;
  const isLayer = value => Number.isInteger(value) && value >= 0 && value < MAX_EVENT_LAYERS;
  const isSafeKey = key => typeof key === 'string' && key.length > 0 && key.length <= 128 && !DANGEROUS_KEYS.has(key);
  const optionalArray = value => value === undefined || value === null || Array.isArray(value);

  if (!optionalArray(payload.noise)) return { ok: false, error: '噪域列表格式无效' };
  if (!optionalArray(payload.noiseEvents)) return { ok: false, error: '噪域事件列表格式无效' };
  if (!optionalArray(payload.globalEvents)) return { ok: false, error: '全局事件列表格式无效' };
  if (!optionalArray(payload.lineShells)) return { ok: false, error: '判定线列表格式无效' };
  if (payload.lineProperties !== undefined && payload.lineProperties !== null
    && (typeof payload.lineProperties !== 'object' || Array.isArray(payload.lineProperties))) {
    return { ok: false, error: '整线数据格式无效' };
  }
  if (payload.globalTypes !== undefined && payload.globalTypes !== null
    && (typeof payload.globalTypes !== 'object' || Array.isArray(payload.globalTypes))) {
    return { ok: false, error: '全局事件类型格式无效' };
  }
  if (payload.customSelection !== undefined && payload.customSelection !== null
    && (typeof payload.customSelection !== 'object' || Array.isArray(payload.customSelection))) {
    return { ok: false, error: '自定义勾选格式无效' };
  }
  const itemCount = payload.notes.length + payload.events.length
    + (payload.noise?.length ?? 0) + (payload.globalEvents?.length ?? 0) + (payload.noiseEvents?.length ?? 0);
  if (itemCount > MAX_ITEMS) return { ok: false, error: '片段内容过大' };

  for (const entry of payload.notes) {
    if (!entry || !entry.note || !isNote(entry.note)) return { ok: false, error: '音符数据无效（拍数或横坐标）' };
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
    if (area.layerId !== undefined && !isSafeKey(area.layerId)) return { ok: false, error: '噪域层标识无效' };
  }
  for (const group of payload.noiseEvents ?? []) {
    if (!group || typeof group !== 'object') return { ok: false, error: '噪域事件结构无效' };
    if (group.layerId !== undefined && !isSafeKey(group.layerId)) return { ok: false, error: '噪域事件层标识无效' };
    if (group.name !== undefined && typeof group.name !== 'string') return { ok: false, error: '噪域事件名称无效' };
    if (group.bottomLeft !== undefined && !validPoint(group.bottomLeft)) return { ok: false, error: '噪域事件坐标无效' };
    if (group.topRight !== undefined && !validPoint(group.topRight)) return { ok: false, error: '噪域事件坐标无效' };
    for (const list of Object.values(group.events ?? {})) {
      if (!Array.isArray(list) || !list.every(isEvent)) return { ok: false, error: '噪域事件拍数无效' };
    }
  }
  if (payload.noiseLayers !== undefined && payload.noiseLayers !== null) {
    if (typeof payload.noiseLayers !== 'object' || Array.isArray(payload.noiseLayers)) {
      return { ok: false, error: '噪域层列表格式无效' };
    }
    for (const key of Object.keys(payload.noiseLayers)) {
      if (!isSafeKey(key)) return { ok: false, error: '噪域层标识无效' };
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
    if (!isBeatNumber(payload.range[0]) || !isBeatNumber(payload.range[1])) {
      return { ok: false, error: '区间越界' };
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
  const beat = safeBeatValue(value);
  return Number.isFinite(beat) && Math.abs(beat) <= MAX_ABS_BEAT;
}

function isBeatNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_ABS_BEAT;
}

function isValidEvent(event) {
  return Boolean(event) && isBeat(event.startTime) && isBeat(event.endTime);
}

function isValidNote(note) {
  if (!note || !isBeat(note.startTime) || !isBeat(note.endTime)) return false;
  if (!Number.isFinite(note.positionX) || Math.abs(note.positionX) > MAX_ABS_POSITION) return false;
  for (const field of ['size', 'alpha', 'speed', 'visibleTime', 'yOffset']) {
    if (note[field] !== undefined && !Number.isFinite(note[field])) return false;
  }
  return true;
}

function validNoiseArea(area) {
  if (!area || !isBeat(area.appearTime) || !isBeat(area.disappearTime)) return false;
  if (area.Name !== undefined && typeof area.Name !== 'string') return false;
  if (area.bottomLeft !== undefined && !validPoint(area.bottomLeft)) return false;
  if (area.topRight !== undefined && !validPoint(area.topRight)) return false;
  for (const type of NOISE_TRACKS) {
    const list = area[type];
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every(isValidEvent)) return false;
  }
  return true;
}

function validPoint(point) {
  return Boolean(point) && typeof point === 'object'
    && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function validLineProperties(line) {
  if (!line || typeof line !== 'object') return false;
  if (!Array.isArray(line.notes)) return false;
  if (!line.notes.every(isValidNote)) return false;
  if (!Array.isArray(line.eventLayers) || line.eventLayers.length > MAX_EVENT_LAYERS) return false;
  for (const bucket of line.eventLayers) {
    if (!bucket || typeof bucket !== 'object') return false;
    for (const list of Object.values(bucket)) {
      if (!Array.isArray(list) || !list.every(isValidEvent)) return false;
    }
  }
  for (const list of Object.values(line.extended ?? {})) {
    if (!Array.isArray(list) || !list.every(isValidEvent)) return false;
  }
  return true;
}

function validLineShell(shell) {
  if (!shell || typeof shell !== 'object') return false;
  if (shell.notes !== undefined && (!Array.isArray(shell.notes) || !shell.notes.every(isValidNote))) return false;
  if (shell.eventLayers !== undefined && (!Array.isArray(shell.eventLayers) || shell.eventLayers.length > MAX_EVENT_LAYERS)) return false;
  return true;
}
