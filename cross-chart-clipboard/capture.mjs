// Mode-aware capture for the six copy modes.
//   default — copy exactly the selection
//   sync    — one judgement line, notes ⇄ events over the selection span
//   noise   — selected noise areas (full / basic / events)
//   line    — a whole judgement line (properties + events + notes)
//   chart   — everything inside a beat range
//   custom  — per-line picks inside a beat range
import { safeBeatValue } from './beat.mjs';
import {
  DEFAULT_NOISE_LAYER,
  DANGEROUS_KEYS,
  EVENT_TYPES,
  MAGIC,
  NOISE_TRACKS,
  SCHEMA,
  normalizeMode,
  normalizeNoiseDepth,
} from './payload.mjs';
import {
  focusedNoiseArea,
  hasEvents,
  hasNotes,
  selectedEventEntries,
  selectedNoiseEventGroups,
  selectedNoiseIndices,
  selectedNoteEntries,
} from './events.mjs';

function emptyData() {
  return {
    notes: [], events: [], noise: [], noiseEvents: [],
    globalEvents: [], globalTypes: {},
    noiseLayers: null, warning: '',
    lineIndex: null, lineProperties: null, lineShells: null, lineCount: null,
    range: null, customSelection: null, customNoise: null,
  };
}

function hasAny(data) {
  return Boolean(data.notes.length || data.events.length || data.noise.length || data.noiseEvents.length || data.globalEvents.length || data.lineProperties);
}

function spanOf(items, startOf, endOf) {
  let low = Infinity;
  let high = -Infinity;
  for (const item of items) {
    const start = startOf(item);
    const end = endOf(item);
    if (Number.isFinite(start)) low = Math.min(low, start);
    if (Number.isFinite(end)) high = Math.max(high, end);
  }
  return Number.isFinite(low) ? [low, Number.isFinite(high) ? high : low] : null;
}

function noteKey(entry) {
  const note = entry.note;
  return [entry.line, safeBeatValue(note.startTime), safeBeatValue(note.endTime), note.positionX, note.type].join(':');
}

function eventKey(entry) {
  const event = entry.event;
  return [entry.line, entry.layer, entry.type, safeBeatValue(event.startTime), safeBeatValue(event.endTime)].join(':');
}

function unionByKey(selected, spanEntries, keyOf) {
  const seen = new Set();
  const out = [];
  for (const entry of [...selected, ...spanEntries]) {
    const key = keyOf(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

// Half-open range [low, high): an object starting exactly at `high` is outside.
function overlay(start, end, low, high) {
  return Number.isFinite(start) && Number.isFinite(end) && end >= low && start < high;
}

function noteSpan(entry) {
  return [safeBeatValue(entry.note.startTime), safeBeatValue(entry.note.endTime)];
}

function eventSpan(entry) {
  return [safeBeatValue(entry.event.startTime), safeBeatValue(entry.event.endTime)];
}

// lineIndex === undefined → all lines.
function notesInSpan(chart, low, high, lineIndex) {
  const out = [];
  const from = Number.isInteger(lineIndex) ? lineIndex : 0;
  const to = Number.isInteger(lineIndex) ? lineIndex : (chart.judgeLineList ?? []).length - 1;
  for (let index = from; index <= to; index++) {
    const line = chart.judgeLineList?.[index];
    if (!line) continue;
    for (const note of line.notes ?? []) {
      if (!overlay(safeBeatValue(note.startTime), safeBeatValue(note.endTime), low, high)) continue;
      out.push({ line: index, note: structuredClone(note) });
    }
  }
  return out;
}

function layerEventsInSpan(line, lineIndex, layer, low, high) {
  const out = [];
  const bucket = line?.eventLayers?.[layer] ?? {};
  for (const type of EVENT_TYPES) {
    for (const event of bucket[type] ?? []) {
      if (!event || !overlay(safeBeatValue(event.startTime), safeBeatValue(event.endTime), low, high)) continue;
      out.push({ type, event: structuredClone(event), line: lineIndex, layer });
    }
  }
  return out;
}

function extendedEventsInSpan(line, lineIndex, low, high) {
  const out = [];
  for (const [type, list] of Object.entries(line?.extended ?? {})) {
    if (!Array.isArray(list)) continue;
    for (const event of list) {
      if (!event || !overlay(safeBeatValue(event.startTime), safeBeatValue(event.endTime), low, high)) continue;
      out.push({ type, event: structuredClone(event), line: lineIndex, layer: 0 });
    }
  }
  return out;
}

// trackMode: 'single' = only `layer`; 'all' = every layer + extended.
function eventsInSpan(chart, low, high, trackMode, layer) {
  const out = [];
  for (let lineIndex = 0; lineIndex < (chart.judgeLineList ?? []).length; lineIndex++) {
    const line = chart.judgeLineList[lineIndex];
    if (!line) continue;
    for (let eventLayer = 0; eventLayer < (line.eventLayers ?? []).length; eventLayer++) {
      if (trackMode === 'single' && eventLayer !== layer) continue;
      out.push(...layerEventsInSpan(line, lineIndex, eventLayer, low, high));
    }
    if (trackMode === 'all') out.push(...extendedEventsInSpan(line, lineIndex, low, high));
  }
  return out;
}

function lineEvents(line, lineIndex) {
  const out = [];
  for (let layer = 0; layer < (line.eventLayers ?? []).length; layer++) {
    out.push(...layerEventsInSpan(line, lineIndex, layer, -Infinity, Infinity));
  }
  out.push(...extendedEventsInSpan(line, lineIndex, -Infinity, Infinity));
  return out;
}

function noiseInSpan(chart, low, high) {
  return (chart.blockAreaList ?? [])
    .filter(area => area && overlay(safeBeatValue(area.appearTime), safeBeatValue(area.disappearTime), low, high))
    .map(area => structuredClone(area));
}

function stripNoiseEvents(area) {
  const copy = structuredClone(area);
  for (const type of NOISE_TRACKS) copy[type] = [];
  return copy;
}

function areaGroup(area) {
  const events = {};
  for (const type of NOISE_TRACKS) {
    if (area[type]?.length) events[type] = area[type].map(event => structuredClone(event));
  }
  return {
    name: typeof area.Name === 'string' ? area.Name : '',
    isInvert: Boolean(area.isInvert),
    layerId: isSafeId(area.layerId) ? area.layerId : DEFAULT_NOISE_LAYER,
    bottomLeft: structuredClone(area.bottomLeft),
    topRight: structuredClone(area.topRight),
    events,
  };
}

function isSafeId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && !DANGEROUS_KEYS.has(value);
}

function noiseLayersUsed(chart, areas) {
  if (!areas.length) return null;
  const layers = chart.noiseAreaLayers?.length
    ? chart.noiseAreaLayers
    : [{ id: DEFAULT_NOISE_LAYER, name: 'Default', skin: '', parameters: {} }];
  const byId = new Map(layers.map(layer => [layer.id, layer]));
  const used = new Set(areas.map(area => (isSafeId(area.layerId) ? area.layerId : DEFAULT_NOISE_LAYER)));
  const result = {};
  for (const id of used) {
    const layer = byId.get(id);
    if (layer && isSafeId(id)) result[id] = structuredClone(layer);
  }
  return result;
}

function lineShell(line) {
  const shell = structuredClone(line);
  shell.notes = [];
  shell.numOfNotes = 0;
  shell.eventLayers = Array.isArray(shell.eventLayers) && shell.eventLayers.length
    ? shell.eventLayers.map(() => ({}))
    : [{}];
  shell.extended = {};
  shell.father = -1;
  return shell;
}

// Minimal line used when a custom copy needs to create an unchecked line.
function defaultLineShell() {
  return {
    Name: 'Line', Texture: 'line.png', Group: 0, bpmfactor: 1, father: -1,
    rotateWithFather: true, isCover: 1, zOrder: 0, anchor: [0.5, 0.5], isGif: false,
    eventLayers: [{}], extended: {}, notes: [], numOfNotes: 0,
  };
}

function typeDefinition(type) {
  return structuredClone({
    name: type.name,
    source: type.source,
    width: type.width,
    columns: Object.fromEntries(Object.entries(type.columns ?? {}).map(([columnId, column]) => [columnId, {
      name: column.name,
      valueType: column.valueType,
      defaultValue: column.defaultValue,
      min: column.min,
      max: column.max,
      step: column.step,
      timelineLabel: column.timelineLabel,
      width: column.width,
      events: [],
    }])),
  });
}

function globalInSpan(chart, low, high) {
  const globalEvents = [];
  const globalTypes = {};
  for (const [typeId, type] of Object.entries(chart.globalEvents?.types ?? {})) {
    if (!isSafeId(typeId)) continue;
    let used = false;
    for (const [columnId, column] of Object.entries(type.columns ?? {})) {
      if (!isSafeId(columnId)) continue;
      for (const event of column.events ?? []) {
        if (!event || !overlay(safeBeatValue(event.startTime), safeBeatValue(event.endTime), low, high)) continue;
        globalEvents.push({ typeId, columnId, event: structuredClone(event) });
        used = true;
      }
    }
    if (used) globalTypes[typeId] = typeDefinition(type);
  }
  return { globalEvents, globalTypes };
}

function noiseStart(area) {
  let low = safeBeatValue(area?.appearTime);
  for (const type of NOISE_TRACKS) {
    for (const event of area?.[type] ?? []) {
      const value = safeBeatValue(event.startTime);
      if (Number.isFinite(value)) low = Math.min(low, value);
    }
  }
  return low;
}

function noiseEventSpan(groups) {
  let low = Infinity;
  let high = -Infinity;
  for (const group of groups) {
    for (const type of NOISE_TRACKS) {
      for (const event of group.events?.[type] ?? []) {
        const start = safeBeatValue(event.startTime);
        const end = safeBeatValue(event.endTime);
        if (Number.isFinite(start)) low = Math.min(low, start);
        if (Number.isFinite(end)) high = Math.max(high, end);
      }
    }
  }
  return Number.isFinite(low) ? [low, Number.isFinite(high) ? high : low] : null;
}

function eventCountOfLine(line) {
  let count = 0;
  for (const bucket of line?.eventLayers ?? []) {
    for (const type of EVENT_TYPES) count += bucket?.[type]?.length ?? 0;
  }
  for (const list of Object.values(line?.extended ?? {})) if (Array.isArray(list)) count += list.length;
  return count;
}

function anchorBeat(data) {
  if (data.range) return data.range[0];
  if (data.lineProperties) {
    let low = Infinity;
    for (const note of data.lineProperties.notes ?? []) low = Math.min(low, safeBeatValue(note.startTime));
    for (const bucket of data.lineProperties.eventLayers ?? []) {
      for (const type of EVENT_TYPES) for (const event of bucket?.[type] ?? []) low = Math.min(low, safeBeatValue(event.startTime));
    }
    for (const list of Object.values(data.lineProperties.extended ?? {})) {
      if (!Array.isArray(list)) continue;
      for (const event of list) low = Math.min(low, safeBeatValue(event.startTime));
    }
    return Number.isFinite(low) ? low : 0;
  }
  let low = Infinity;
  for (const entry of data.notes) { const value = safeBeatValue(entry.note.startTime); if (Number.isFinite(value)) low = Math.min(low, value); }
  for (const entry of data.events) { const value = safeBeatValue(entry.event.startTime); if (Number.isFinite(value)) low = Math.min(low, value); }
  if (!Number.isFinite(low)) for (const area of data.noise) { const value = noiseStart(area); if (Number.isFinite(value)) low = Math.min(low, value); }
  if (!Number.isFinite(low)) { const span = noiseEventSpan(data.noiseEvents); if (span) low = span[0]; }
  return Number.isFinite(low) ? low : 0;
}

function anchorLine(data) {
  if (data.lineProperties) return data.lineIndex ?? 0;
  let line = Infinity;
  for (const entry of data.notes) if (Number.isInteger(entry.line)) line = Math.min(line, entry.line);
  for (const entry of data.events) if (Number.isInteger(entry.line)) line = Math.min(line, entry.line);
  return Number.isFinite(line) ? line : (data.lineIndex ?? 0);
}

function detectAppKind() {
  try { return /electron/i.test(navigator.userAgent ?? '') ? 'desktop' : 'web'; }
  catch { return 'web'; }
}

function selectionKind(api, session) {
  try { if (api.editor.noiseEditor?.active) return 'noise'; }
  catch { /* ignore */ }
  if (hasNotes(session) || hasEvents(session)) return 'notes-events';
  return 'none';
}

// ── collectors ─────────────────────────────────────────────────────────
function collectDefault(api, session, chart, data) {
  const noiseEditor = api.editor.noiseEditor;
  if (noiseEditor?.active) {
    const groups = selectedNoiseEventGroups(api);
    if (groups.length) { data.noiseEvents = groups; return null; }
    const indices = selectedNoiseIndices(api);
    if (indices.length) {
      data.noise = indices.map(index => chart.blockAreaList?.[index]).filter(Boolean).map(area => structuredClone(area));
      data.noiseLayers = noiseLayersUsed(chart, data.noise);
      return null;
    }
    const focused = focusedNoiseArea(api);
    if (focused) {
      data.noise = [focused];
      data.noiseLayers = noiseLayersUsed(chart, data.noise);
    }
    return null;
  }
  if (hasNotes(session)) data.notes = selectedNoteEntries(session);
  if (hasEvents(session)) data.events = selectedEventEntries(session);
  return null;
}

function collectSync(api, session, chart, data, config) {
  const lineIndex = Number.isInteger(session.lineIndex) ? session.lineIndex : 0;
  const line = chart.judgeLineList?.[lineIndex];
  if (!line) return '当前没有可复制的判定线';
  const notesSelected = hasNotes(session);
  const eventsSelected = hasEvents(session);
  const selectedNotes = notesSelected ? selectedNoteEntries(session) : [];
  const selectedEvents = eventsSelected ? selectedEventEntries(session) : [];
  let span = null;
  if (selectedNotes.length) span = spanOf(selectedNotes, entry => noteSpan(entry)[0], entry => noteSpan(entry)[1]);
  if (!span && selectedEvents.length) span = spanOf(selectedEvents, entry => eventSpan(entry)[0], entry => eventSpan(entry)[1]);
  if (!span) return '同步模式需要先选择音符或事件以确定时间范围';
  // Keep explicitly selected items even when they sit exactly on the span end,
  // which is excluded by the half-open range.
  data.notes = unionByKey(selectedNotes, notesInSpan(chart, span[0], span[1], lineIndex), noteKey);
  const spanEvents = [];
  if (config.syncLayers) {
    for (let layer = 0; layer < (line.eventLayers ?? []).length; layer++) {
      spanEvents.push(...layerEventsInSpan(line, lineIndex, layer, span[0], span[1]));
    }
    spanEvents.push(...extendedEventsInSpan(line, lineIndex, span[0], span[1]));
  } else {
    const layer = Number.isInteger(session.eventLayer) ? session.eventLayer : 0;
    spanEvents.push(...layerEventsInSpan(line, lineIndex, layer, span[0], span[1]));
  }
  data.events = unionByKey(selectedEvents, spanEvents, eventKey);
  data.lineIndex = lineIndex;
  return null;
}

function collectNoise(api, chart, data, config) {
  const depth = normalizeNoiseDepth(config.noiseDepth);
  if (depth === 'events') return collectNoiseEvents(api, chart, data);
  const editor = api.editor.noiseEditor;
  const indices = editor?.active ? selectedNoiseIndices(api) : [];
  let areas = indices.map(index => chart.blockAreaList?.[index]).filter(Boolean).map(area => structuredClone(area));
  if (!areas.length) {
    const focused = focusedNoiseArea(api);
    if (focused) areas = [focused];
  }
  if (!areas.length) return '噪域模式需要先在噪域编辑中选中噪域';
  data.noise = depth === 'basic' ? areas.map(stripNoiseEvents) : areas;
  data.noiseLayers = noiseLayersUsed(chart, areas);
  return null;
}

// 噪域事件：一次只处理单个噪域，避免多选时事件重叠。
function collectNoiseEvents(api, chart, data) {
  const editor = api.editor.noiseEditor;
  if (!editor?.active) return '噪域事件模式需要先在噪域编辑中选中噪域';
  const indices = selectedNoiseIndices(api).filter(index => Number.isInteger(index));
  if (indices.length > 1) data.warning = '一次仅支持单个噪域的事件，已取第一个';
  const areaIndex = indices.length ? indices[0] : (Number.isInteger(editor.selected) ? editor.selected : -1);
  const area = areaIndex >= 0 ? chart.blockAreaList?.[areaIndex] : null;
  if (!area) return '噪域事件模式需要先在噪域编辑中选中噪域';
  data.noiseLayers = noiseLayersUsed(chart, [area]);
  const groups = selectedNoiseEventGroups(api);
  if (groups.length) {
    data.noiseEvents = [groups[0]];
    return null;
  }
  const events = {};
  for (const type of NOISE_TRACKS) {
    if (area[type]?.length) events[type] = area[type].map(event => structuredClone(event));
  }
  if (!Object.keys(events).length) return '该噪域没有可复制的事件';
  data.noiseEvents = [{ ...areaGroup(area), events }];
  return null;
}

function collectLine(session, chart, data, config) {
  const lineIndex = Number.isInteger(config.lineIndex)
    ? config.lineIndex
    : (Number.isInteger(session.lineIndex) ? session.lineIndex : 0);
  const line = chart.judgeLineList?.[lineIndex];
  if (!line) return '所选判定线不存在';
  data.lineIndex = lineIndex;
  data.lineProperties = structuredClone(line);
  return null;
}

function collectChart(chart, data, range) {
  if (!Array.isArray(range) || !Number.isFinite(range[0]) || !Number.isFinite(range[1]) || range[1] <= range[0]) {
    return '请先在面板填写有效的起止拍';
  }
  data.range = [range[0], range[1]];
  data.notes = notesInSpan(chart, range[0], range[1]);
  data.events = eventsInSpan(chart, range[0], range[1], 'all', 0);
  data.noise = noiseInSpan(chart, range[0], range[1]);
  data.noiseLayers = noiseLayersUsed(chart, data.noise);
  ({ globalEvents: data.globalEvents, globalTypes: data.globalTypes } = globalInSpan(chart, range[0], range[1]));
  data.lineCount = chart.judgeLineList?.length ?? 0;
  data.lineShells = (chart.judgeLineList ?? []).map(lineShell);
  return null;
}

function collectCustom(chart, data, config, range) {
  if (!Array.isArray(range) || !Number.isFinite(range[0]) || !Number.isFinite(range[1]) || range[1] <= range[0]) {
    return '请先在面板填写有效的起止拍';
  }
  const selection = config.customLines ?? {};
  const indices = Object.keys(selection).map(Number).filter(Number.isInteger).sort((left, right) => left - right);
  if (!indices.length) return '自定义模式需要至少勾选一根判定线';
  let any = false;
  for (const lineIndex of indices) {
    const line = chart.judgeLineList?.[lineIndex];
    if (!line) continue;
    const choice = selection[lineIndex];
    if (choice.notes) {
      const notes = notesInSpan(chart, range[0], range[1], lineIndex);
      data.notes.push(...notes);
      if (notes.length) any = true;
    }
    for (let layer = 0; layer < 4; layer++) {
      if (!choice['l' + layer]) continue;
      const events = layerEventsInSpan(line, lineIndex, layer, range[0], range[1]);
      data.events.push(...events);
      if (events.length) any = true;
    }
    if (choice.fx) {
      const events = extendedEventsInSpan(line, lineIndex, range[0], range[1]);
      data.events.push(...events);
      if (events.length) any = true;
    }
  }
  data.range = [range[0], range[1]];
  data.customSelection = selection;
  data.customNoise = { ...config.customNoise };
  if (config.customNoise?.enabled && (config.customNoise.basic || config.customNoise.events)) {
    const areas = noiseInSpan(chart, range[0], range[1]);
    if (areas.length) {
      if (config.customNoise.basic && config.customNoise.events) data.noise = areas;
      else if (config.customNoise.basic) data.noise = areas.map(stripNoiseEvents);
      else data.noiseEvents = areas.map(areaGroup);
      data.noiseLayers = noiseLayersUsed(chart, areas);
      any = true;
    }
  }
  data.lineCount = chart.judgeLineList?.length ?? 0;
  const selectedLines = new Set(indices);
  data.lineShells = (chart.judgeLineList ?? []).map((line, index) =>
    selectedLines.has(index) ? lineShell(line) : defaultLineShell());
  if (!any) return '该区间内没有勾选的可用内容';
  return null;
}

function buildPayload(api, session, mode, data, config, options) {
  const chart = session.chart;
  const stats = {
    notes: data.notes.length,
    events: data.events.length,
    noise: data.noise.length,
    noiseEvents: data.noiseEvents.length,
    globalEvents: data.globalEvents.length,
    lines: data.lineIndex !== null ? 1 : 0,
  };
  if (mode === 'line' && data.lineProperties) {
    stats.notes = data.lineProperties.notes?.length ?? 0;
    stats.events = eventCountOfLine(data.lineProperties);
    stats.lines = 1;
  }
  return {
    magic: MAGIC,
    schema: SCHEMA,
    mode,
    syncLayers: Boolean(config.syncLayers),
    noiseDepth: normalizeNoiseDepth(config.noiseDepth),
    lineIndex: data.lineIndex,
    range: data.range,
    customSelection: data.customSelection,
    customNoise: data.customNoise,
    source: {
      modId: api.manifest?.id ?? 'cross-chart-clipboard',
      modVersion: api.manifest?.version ?? '',
      editor: api.version,
      chartId: options?.chartId ?? '',
      chartName: chart.META?.name ?? '',
      appKind: detectAppKind(),
      at: Date.now(),
    },
    anchorBeat: anchorBeat(data),
    anchorLine: anchorLine(data),
    lineOrder: session.multiLineActive ? [...(session.multiLineIndices ?? [])] : null,
    notes: data.notes,
    events: data.events,
    noise: data.noise,
    noiseEvents: data.noiseEvents,
    noiseLayers: data.noiseLayers,
    lineProperties: data.lineProperties,
    lineShells: data.lineShells,
    lineCount: data.lineCount,
    globalEvents: data.globalEvents,
    globalTypes: data.globalTypes,
    stats,
  };
}

export function capturePayload(api, config = {}, options = {}) {
  const session = api.editor.session;
  if (!session?.chart) return { error: '当前没有打开的谱面' };
  const chart = session.chart;
  const mode = normalizeMode(config.mode);
  const layer = Number.isInteger(session.eventLayer) ? session.eventLayer : 0;
  const data = emptyData();

  // Copy-side gating: only the sync and noise modes are type-specific.
  const kind = selectionKind(api, session);
  if (mode === 'sync' && kind === 'noise') return { gate: { requiredMode: 'noise', attempted: 'noise' } };
  if (mode === 'noise' && kind === 'notes-events') return { gate: { requiredMode: 'default', attempted: 'notes-events' } };

  let error = null;
  if (mode === 'line') error = collectLine(session, chart, data, config);
  else if (mode === 'chart') error = collectChart(chart, data, options.range);
  else if (mode === 'custom') error = collectCustom(chart, data, config, options.range);
  else if (mode === 'noise') error = collectNoise(api, chart, data, config);
  else if (mode === 'sync') error = collectSync(api, session, chart, data, config);
  else error = collectDefault(api, session, chart, data);

  if (error) return { error };
  if (!hasAny(data)) return { error: '没有可复制的内容' };
  return {
    payload: buildPayload(api, session, mode, data, config, options),
    mode,
    transient: mode === 'line' || mode === 'chart' || mode === 'custom',
    warning: data.warning || '',
  };
}

export { eventCountOfLine, layerEventsInSpan, extendedEventsInSpan, notesInSpan, overlay };
