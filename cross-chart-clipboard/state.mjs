// Persisted configuration + local history, one JSON blob in api.storage.
import { MAGIC, MODES, SCHEMA, hashPayload, normalizeMode, normalizeNoiseDepth } from './payload.mjs';

const CONFIG_VERSION = 9;
const HISTORY_VERSION = 2;
const MAX_HISTORY_HARD = 20;
const MAX_ENTRY_CHARS = 16 * 1024 * 1024;

function createDefaultConfig() {
  return {
    schemaVersion: CONFIG_VERSION,
    enabled: false,
    mode: 'default',
    syncLayers: false,
    noiseDepth: 'full',
    lineIndex: null,
    rangeStart: '',
    rangeEnd: '',
    customLines: {},
    customNoise: { enabled: false, basic: true, events: true },
    maxHistory: 20,
    tutorialSeen: false,
  };
}

function bool(value, fallback) { return typeof value === 'boolean' ? value : fallback; }
function int(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.round(Math.min(max, Math.max(min, number)));
}
function text(value) { return typeof value === 'string' ? value.slice(0, 40) : ''; }

function normalizeCustomLines(raw) {
  const result = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const [key, value] of Object.entries(raw)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0) continue;
    result[index] = {
      notes: Boolean(value?.notes),
      l0: Boolean(value?.l0),
      l1: Boolean(value?.l1),
      l2: Boolean(value?.l2),
      l3: Boolean(value?.l3),
      fx: Boolean(value?.fx),
    };
  }
  return result;
}

export function normalizeConfig(raw) {
  const base = createDefaultConfig();
  if (!raw || typeof raw !== 'object') return base;
  let mode = MODES.includes(raw.mode) ? raw.mode : null;
  if (!mode) {
    if (raw.copyType === 'manual') mode = 'sync';
    else if (raw.copyType === 'all') mode = 'chart';
    else if (raw.advancedKind === 'noise') mode = 'noise';
    else if (raw.advancedKind === 'sync') mode = 'sync';
    else mode = 'default';
  }
  return {
    schemaVersion: CONFIG_VERSION,
    enabled: bool(raw.enabled, base.enabled),
    mode: normalizeMode(mode),
    syncLayers: bool(raw.syncLayers, raw.syncTrack === 'all'),
    noiseDepth: normalizeNoiseDepth(raw.noiseDepth),
    lineIndex: Number.isInteger(raw.lineIndex) && raw.lineIndex >= 0 ? raw.lineIndex : null,
    rangeStart: text(raw.rangeStart),
    rangeEnd: text(raw.rangeEnd),
    customLines: normalizeCustomLines(raw.customLines),
    customNoise: {
      enabled: bool(raw.customNoise?.enabled, false),
      basic: bool(raw.customNoise?.basic, true),
      events: bool(raw.customNoise?.events, true),
    },
    maxHistory: int(raw.maxHistory, 1, MAX_HISTORY_HARD, base.maxHistory),
    tutorialSeen: bool(raw.tutorialSeen, base.tutorialSeen),
  };
}

function normalizeHistory(raw, limit) {
  const entries = Array.isArray(raw?.entries) ? raw.entries : [];
  const seen = new Set();
  const result = [];
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string' || seen.has(entry.id)) continue;
    const payload = entry.payload;
    if (!payload || payload.magic !== MAGIC || payload.schema !== SCHEMA) continue;
    seen.add(entry.id);
    const stats = sanitizeStats(entry.stats ?? payload.stats);
    const safePayload = { ...payload, stats, anchorBeat: sanitizeBeat(payload.anchorBeat) };
    result.push({
      ...entry,
      created: typeof entry.created === 'number' && Number.isFinite(entry.created) ? entry.created : Date.now(),
      source: sanitizeSource(entry.source ?? payload.source?.chartName),
      stats,
      payload: safePayload,
    });
    if (result.length >= limit) break;
  }
  return { schemaVersion: HISTORY_VERSION, entries: result };
}

export function loadState(api) {
  let raw = {};
  try { raw = api.storage.read({}) ?? {}; }
  catch { raw = {}; }
  const config = normalizeConfig(raw.config);
  return { config, history: normalizeHistory(raw.history, config.maxHistory) };
}

export function saveState(api, state) {
  try {
    api.storage.write({
      config: state.config,
      history: { schemaVersion: HISTORY_VERSION, entries: state.history.entries },
    });
  } catch { /* storage failures must not break editing */ }
}

function uid() {
  try { return crypto.randomUUID(); }
  catch { return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
}

function sanitizeStats(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const key of ['notes', 'events', 'noise', 'noiseEvents', 'globalEvents', 'lines']) {
    let value = 0;
    try { value = Number(source[key]); } catch { value = 0; }
    out[key] = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }
  return out;
}

function sanitizeSource(value) {
  if (typeof value === 'string') return value.slice(0, 200) || '未命名';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '未命名';
}

function sanitizeBeat(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function pushHistory(state, payload, sourceLabel) {
  const stats = sanitizeStats(payload?.stats);
  const safePayload = { ...payload, stats };
  const textValue = JSON.stringify(safePayload);
  if (textValue.length > MAX_ENTRY_CHARS) return null;
  const signature = hashPayload(safePayload);
  const previous = state.history.entries.find(entry => entry.signature === signature);
  const entry = {
    id: previous?.id ?? uid(),
    signature,
    created: Date.now(),
    source: sanitizeSource(sourceLabel || payload?.source?.chartName),
    stats,
    bytes: textValue.length,
    payload: safePayload,
  };
  const entries = state.history.entries.filter(item => item.id !== entry.id);
  entries.unshift(entry);
  while (entries.length > state.config.maxHistory) entries.pop();
  state.history.entries = entries;
  return entry;
}

export function removeHistory(state, id) {
  state.history.entries = state.history.entries.filter(entry => entry.id !== id);
}

export function clearHistory(state) {
  state.history.entries = [];
}
