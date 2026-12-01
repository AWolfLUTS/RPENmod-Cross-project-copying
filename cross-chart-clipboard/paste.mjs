// Mode-aware paste for the six copy modes.
//   default/sync/noise — append at the pointer beat (native projection)
//   line               — replace / create one judgement line (absolute timestamps)
//   chart              — clear + overwrite a beat range (absolute timestamps)
//   custom             — clear + overwrite only the picked per-line content
import { fromNumber, safeBeatValue, shiftItem, shiftNoiseArea } from './beat.mjs';
import { DEFAULT_NOISE_LAYER, DANGEROUS_KEYS, EVENT_TYPES, MAX_EVENT_LAYERS, MAX_LINES, NOISE_TRACKS } from './payload.mjs';
import { eventListOf } from './events.mjs';
import { hoveredLine, pointerBeat } from './navigate.mjs';

// Half-open range [low, high): an object starting exactly at `high` is outside.
function overlay(start, end, low, high) {
  return Number.isFinite(start) && Number.isFinite(end) && end >= low && start < high;
}

function own(object, key) {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
}

function lineOrderPositions(order) {
  const positions = new Map();
  if (Array.isArray(order)) order.forEach((line, index) => positions.set(line, index));
  return positions;
}

function offsetMapper(lineCount, sourceOrder, targetOrder, offset) {
  const positions = lineOrderPositions(sourceOrder);
  return source => {
    const position = positions.get(source);
    if (position !== undefined && targetOrder?.length) {
      return targetOrder[((position + offset) % targetOrder.length + targetOrder.length) % targetOrder.length];
    }
    return lineCount ? ((source + offset) % lineCount + lineCount) % lineCount : source + offset;
  };
}

function computeMapping(api, session, payload) {
  const chart = session.chart;
  const lineCount = chart.judgeLineList?.length ?? 0;
  const notes = payload.notes ?? [];
  const events = payload.events ?? [];
  const noiseEditor = api.editor.noiseEditor;
  const targetBeat = noiseEditor?.active && Number.isFinite(noiseEditor.cursor?.beat)
    ? noiseEditor.cursor.beat
    : pointerBeat(api.editor.timeline);
  const earliest = Number.isFinite(payload.anchorBeat) ? payload.anchorBeat : 0;
  const delta = targetBeat - earliest;
  const noteLines = notes.map(entry => (Number.isInteger(entry.line) ? entry.line : session.lineIndex));
  const eventLines = events.map(entry => (Number.isInteger(entry.line) ? entry.line : session.lineIndex));
  const sourceLines = [...noteLines, ...eventLines];
  const target = hoveredLine(api.editor.timeline, session, lineCount);
  const targetOrder = session.multiLineActive ? session.multiLineIndices : null;
  const sourceOrder = Array.isArray(payload.lineOrder) && payload.lineOrder.length ? payload.lineOrder : targetOrder;
  const positions = lineOrderPositions(sourceOrder);
  const ordered = Boolean(targetOrder?.includes(target))
    && (sourceLines.length === 0 || sourceLines.every(line => positions.has(line)));
  let sourceAnchor = session.lineIndex ?? 0;
  if (sourceLines.length) {
    sourceAnchor = sourceLines.reduce((first, line) => {
      if (ordered) return positions.get(line) < positions.get(first) ? line : first;
      return line < first ? line : first;
    });
  }
  const shift = ordered ? targetOrder.indexOf(target) - positions.get(sourceAnchor) : target - sourceAnchor;
  const mapLine = offsetMapper(lineCount, ordered ? sourceOrder : null, ordered ? targetOrder : null, shift);
  return { chart, lineCount, targetBeat, delta, target, mapLine, noteLines, eventLines };
}

// ── noise layers ────────────────────────────────────────────────────────
function ensureNoiseLayers(chart, areas, definitions) {
  if (!Array.isArray(areas) || !areas.length) return chart;
  const layers = chart.noiseAreaLayers?.length
    ? chart.noiseAreaLayers.map(layer => ({ ...layer }))
    : [{ id: DEFAULT_NOISE_LAYER, name: 'Default', skin: '', parameters: {} }];
  const byId = new Map(layers.map(layer => [layer.id, layer]));
  const byName = new Map(layers.map(layer => [layer.name, layer]));
  const mapping = new Map();
  let changed = false;
  for (const area of areas) {
    const rawId = area.layerId;
    const sourceId = typeof rawId === 'string' && rawId.length > 0 && !DANGEROUS_KEYS.has(rawId)
      ? rawId
      : DEFAULT_NOISE_LAYER;
    if (mapping.has(sourceId)) continue;
    if (byId.has(sourceId)) { mapping.set(sourceId, sourceId); continue; }
    const definition = definitions && own(definitions, sourceId) ? definitions[sourceId] : null;
    const name = definition && typeof definition.name === 'string' ? definition.name : sourceId;
    const sameName = byName.get(name);
    if (sameName) { mapping.set(sourceId, sameName.id); continue; }
    const id = 'cross-' + Date.now().toString(36) + '-' + layers.length;
    const layer = { ...structuredClone(definition ?? { id: sourceId, name }), id };
    layers.push(layer);
    byId.set(id, layer);
    byName.set(name, layer);
    mapping.set(sourceId, id);
    changed = true;
  }
  for (const area of areas) {
    const rawId = area.layerId;
    const sourceId = typeof rawId === 'string' && rawId.length > 0 && !DANGEROUS_KEYS.has(rawId)
      ? rawId
      : DEFAULT_NOISE_LAYER;
    const target = mapping.get(sourceId);
    if (target) area.layerId = target;
  }
  return changed ? { ...chart, noiseAreaLayers: layers } : chart;
}

// ── shared helpers ──────────────────────────────────────────────────────
function createLineShell() {
  return { Name: 'Line', Group: 0, Texture: 'line.png', bpmfactor: 1, father: -1, rotateWithFather: true, isCover: 1, zOrder: 0, anchor: [0.5, 0.5], isGif: false, eventLayers: [{}], extended: {}, notes: [], numOfNotes: 0 };
}

function countLineEvents(line) {
  let count = 0;
  for (const bucket of line?.eventLayers ?? []) {
    for (const type of EVENT_TYPES) count += bucket?.[type]?.length ?? 0;
  }
  for (const list of Object.values(line?.extended ?? {})) if (Array.isArray(list)) count += list.length;
  return count;
}

function applySelectionState(session, state) {
  if (!state) return;
  session.lineIndex = state.lineIndex;
  session.eventLayer = state.eventLayer;
  session.focus = state.focus;
  session.selection = new Set(state.selection ?? []);
  session.eventSelection = new Set(state.eventSelection ?? []);
  session.multiLineSelection = new Map((state.multiLineSelection ?? []).map(([line, indices]) => [line, new Set(indices)]));
  session.multiEventSelection = new Map((state.multiEventSelection ?? []).map(([line, keys]) => [line, new Set(keys)]));
}

function beforeSelectionOf(session) {
  return typeof session.selectionState === 'function' ? session.selectionState() : null;
}

function doCommit(session, label, chart, beforeSelection) {
  try { session.commit(label, chart, beforeSelection ?? undefined); }
  catch (error) { applySelectionState(session, beforeSelection); throw error; }
}

// ── noise-event helpers ────────────────────────────────────────────────
function noiseEventSpan(group) {
  let low = Infinity;
  let high = -Infinity;
  for (const type of NOISE_TRACKS) {
    for (const event of group.events?.[type] ?? []) {
      const start = safeBeatValue(event.startTime);
      const end = safeBeatValue(event.endTime);
      if (Number.isFinite(start)) low = Math.min(low, start);
      if (Number.isFinite(end)) high = Math.max(high, end);
    }
  }
  return Number.isFinite(low) ? [low, Number.isFinite(high) ? high : low] : null;
}

function createNoiseAreaShell(group, delta) {
  const span = noiseEventSpan(group);
  const start = span ? span[0] : 0;
  const end = span ? span[1] : start;
  return {
    Name: typeof group.name === 'string' ? group.name : '',
    layerId: typeof group.layerId === 'string' && group.layerId.length > 0 && !DANGEROUS_KEYS.has(group.layerId)
      ? group.layerId
      : DEFAULT_NOISE_LAYER,
    bottomLeft: structuredClone(group.bottomLeft ?? { x: -250, y: -150 }),
    topRight: structuredClone(group.topRight ?? { x: 250, y: 150 }),
    appearTime: fromNumber(start + delta),
    disappearTime: fromNumber(end + delta),
    activeIntervals: [],
    isInvert: Boolean(group.isInvert),
    moveXEvents: [], moveYEvents: [], rotateEvents: [], scaleXEvents: [], scaleYEvents: [],
  };
}

function noiseEventKey(event) {
  return safeBeatValue(event.startTime) + ':' + safeBeatValue(event.endTime);
}

function mergeNoiseEventsInto(area, group, delta) {
  let appended = 0;
  for (const type of NOISE_TRACKS) {
    const incoming = group.events?.[type];
    if (!Array.isArray(incoming) || !incoming.length) continue;
    const existing = Array.isArray(area[type]) ? area[type] : [];
    const seen = new Set(existing.map(noiseEventKey));
    const kept = [...existing];
    for (const event of incoming) {
      const shifted = shiftItem(event, delta);
      const start = safeBeatValue(shifted.startTime);
      const end = safeBeatValue(shifted.endTime);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const key = start + ':' + end;
      if (seen.has(key)) continue;
      seen.add(key);
      kept.push(shifted);
      appended += 1;
    }
    kept.sort((left, right) => safeBeatValue(left.startTime) - safeBeatValue(right.startTime));
    area[type] = kept;
  }
  return appended;
}

function expandNoiseBounds(area) {
  let low = safeBeatValue(area.appearTime);
  let high = safeBeatValue(area.disappearTime);
  for (const type of NOISE_TRACKS) {
    for (const event of area[type] ?? []) {
      const start = safeBeatValue(event.startTime);
      const end = safeBeatValue(event.endTime);
      if (Number.isFinite(start)) low = Math.min(low, start);
      if (Number.isFinite(end)) high = Math.max(high, end);
    }
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) return;
  if (low < safeBeatValue(area.appearTime)) area.appearTime = fromNumber(low);
  if (high > safeBeatValue(area.disappearTime)) area.disappearTime = fromNumber(high);
}

// ── default / sync / noise (append) ─────────────────────────────────────
function commitStandard(api, session, payload) {
  const mapping = computeMapping(api, session, payload);
  const { chart, delta, mapLine, noteLines, eventLines } = mapping;
  const currentLayer = Number.isInteger(session.eventLayer) ? session.eventLayer : 0;

  const lines = [...chart.judgeLineList];
  const notesByLine = new Map();
  (payload.notes ?? []).forEach((entry, index) => {
    if (!entry?.note) return;
    const lineIndex = mapLine(noteLines[index]);
    if (!lines[lineIndex]) return;
    if (!notesByLine.has(lineIndex)) notesByLine.set(lineIndex, []);
    notesByLine.get(lineIndex).push(shiftItem(entry.note, delta));
  });
  const noteIndexes = new Map();
  for (const [lineIndex, added] of notesByLine) {
    const line = lines[lineIndex];
    const existing = line.notes ?? [];
    const notes = [...existing, ...added];
    lines[lineIndex] = { ...line, notes, numOfNotes: notes.length };
    noteIndexes.set(lineIndex, added.map((_, offset) => existing.length + offset));
  }

  let working = { ...chart, judgeLineList: lines };

  const eventGroups = new Map();
  const eventAppends = [];
  let skippedPaint = 0;
  let skippedInvalid = 0;
  (payload.events ?? []).forEach((entry, index) => {
    if (!entry?.event || !entry.type) return;
    const lineIndex = mapLine(eventLines[index]);
    if (!working.judgeLineList[lineIndex]) return;
    const layer = Number.isInteger(entry.layer) ? Math.max(0, entry.layer) : 0;
    if (layer >= MAX_EVENT_LAYERS) { skippedInvalid += 1; return; }
    const list = eventListOf(working, lineIndex, layer, entry.type);
    if (!list) { skippedPaint += 1; return; }
    if (!eventGroups.has(lineIndex)) eventGroups.set(lineIndex, new Map());
    const byLayer = eventGroups.get(lineIndex);
    if (!byLayer.has(layer)) byLayer.set(layer, new Map());
    const byType = byLayer.get(layer);
    if (!byType.has(entry.type)) byType.set(entry.type, [...list]);
    byType.get(entry.type).push(shiftItem(entry.event, delta));
    eventAppends.push({ line: lineIndex, layer, type: entry.type, first: list.length });
  });

  const appendIndex = new Map();
  for (const append of eventAppends) {
    const key = append.line + ':' + append.layer + ':' + append.type;
    if (!appendIndex.has(key)) appendIndex.set(key, { ...append, count: 0 });
    appendIndex.get(key).count += 1;
  }
  const appends = [...appendIndex.values()];

  for (const [lineIndex, byLayer] of eventGroups) {
    const source = working.judgeLineList[lineIndex];
    const eventLayers = Array.isArray(source.eventLayers) ? source.eventLayers.map(bucket => ({ ...bucket })) : [];
    const extended = { ...(source.extended ?? {}) };
    for (const [layer, byType] of byLayer) {
      while (eventLayers.length <= layer) eventLayers.push({});
      const bucket = { ...eventLayers[layer] };
      for (const [type, list] of byType) {
        if (EVENT_TYPES.includes(type)) bucket[type] = list;
        else extended[type] = list;
      }
      eventLayers[layer] = bucket;
    }
    const nextLines = [...working.judgeLineList];
    nextLines[lineIndex] = { ...source, eventLayers, extended };
    working = { ...working, judgeLineList: nextLines };
  }

  let appendedNoise = 0;
  if (payload.noise?.length) {
    const appended = payload.noise.map(area => shiftNoiseArea(area, delta));
    working = ensureNoiseLayers(working, appended, payload.noiseLayers);
    working = { ...working, blockAreaList: [...(working.blockAreaList ?? []), ...appended] };
    appendedNoise = appended.length;
  }

  let appendedNoiseEvents = 0;
  if (payload.noiseEvents?.length) {
    const areas = [...(working.blockAreaList ?? [])];
    const touched = [];
    for (const group of payload.noiseEvents) {
      const name = typeof group.name === 'string' ? group.name : '';
      let index = name ? areas.findIndex(area => area.Name === name) : -1;
      let area;
      if (index >= 0) {
        area = structuredClone(areas[index]);
        areas[index] = area;
      } else {
        area = createNoiseAreaShell(group, delta);
        areas.push(area);
      }
      touched.push(area);
      appendedNoiseEvents += mergeNoiseEventsInto(area, group, delta);
      expandNoiseBounds(area);
    }
    working = { ...working, blockAreaList: areas };
    working = ensureNoiseLayers(working, touched, payload.noiseLayers);
  }

  let appendedGlobal = 0;
  if (payload.globalEvents?.length) {
    const store = structuredClone(working.globalEvents ?? { version: 1, types: {} });
    store.types = store.types ?? {};
    appendedGlobal = appendGlobal(store, payload.globalEvents, payload.globalTypes, delta);
    working = { ...working, globalEvents: store };
  }

  const noteCount = [...notesByLine.values()].reduce((sum, list) => sum + list.length, 0);
  const eventCount = appends.reduce((sum, append) => sum + append.count, 0);
  const totalAdded = noteCount + eventCount + appendedNoise + appendedNoiseEvents + appendedGlobal;
  if (!totalAdded) return { error: '没有可粘贴的内容' };

  const beforeSelection = beforeSelectionOf(session);
  const multiEventSelection = new Map();
  for (const append of appends) {
    const extendedTrack = !EVENT_TYPES.includes(append.type);
    if (!extendedTrack && append.layer !== currentLayer) continue;
    if (!multiEventSelection.has(append.line)) multiEventSelection.set(append.line, new Set());
    const keys = multiEventSelection.get(append.line);
    for (let offset = 0; offset < append.count; offset++) keys.add(append.type + ':' + (append.first + offset));
  }
  const multiLineSelection = new Map();
  for (const [lineIndex, indices] of noteIndexes) multiLineSelection.set(lineIndex, new Set(indices));

  session.multiLineSelection = multiLineSelection;
  session.selection = new Set(multiLineSelection.get(session.lineIndex) ?? []);
  session.multiEventSelection = multiEventSelection;
  session.eventSelection = new Set(multiEventSelection.get(session.lineIndex) ?? []);
  session.focus = (payload.notes ?? []).length ? 'notes' : (payload.events ?? []).length ? 'events' : session.focus;

  doCommit(session, '跨谱粘贴', working, beforeSelection);
  try { api.editor.invalidate?.(); } catch { /* ignore */ }

  return {
    committed: true,
    delta,
    targetLine: mapping.target,
    counts: { notes: noteCount, events: eventCount, noise: appendedNoise, noiseEvents: appendedNoiseEvents, globalEvents: appendedGlobal, skippedPaint, skippedInvalid },
  };
}

// ── whole-line replace ──────────────────────────────────────────────────
function commitLine(api, session, payload, target) {
  const chart = session.chart;
  const lines = [...(chart.judgeLineList ?? [])];
  const source = structuredClone(payload.lineProperties ?? createLineShell());
  source.notes = Array.isArray(source.notes) ? source.notes : [];
  source.numOfNotes = source.notes.length;
  source.eventLayers = Array.isArray(source.eventLayers) && source.eventLayers.length ? source.eventLayers : [{}];
  source.eventLayers = source.eventLayers.slice(0, MAX_EVENT_LAYERS);
  source.extended = source.extended && typeof source.extended === 'object' ? source.extended : {};

  let index;
  if (target?.type === 'new') {
    if (lines.length >= MAX_LINES) return { error: '判定线数量已达上限' };
    index = lines.length;
    lines.push(source);
  } else {
    index = Number.isInteger(target?.lineIndex)
      ? target.lineIndex
      : (Number.isInteger(payload.lineIndex) ? payload.lineIndex : 0);
    index = Math.min(Math.max(0, index), MAX_LINES - 1);
    while (lines.length <= index) lines.push(createLineShell());
    lines[index] = source;
  }

  const next = { ...chart, judgeLineList: lines };
  const beforeSelection = beforeSelectionOf(session);
  session.lineIndex = index;
  session.selection = new Set();
  session.eventSelection = new Set();
  session.focus = 'notes';
  doCommit(session, target?.type === 'new' ? '整线新建粘贴' : '整线替换粘贴', next, beforeSelection);
  try { api.editor.selectLine?.(index); } catch { /* ignore */ }
  try { api.editor.invalidate?.(); } catch { /* ignore */ }
  return {
    committed: true,
    counts: { notes: source.notes.length, events: countLineEvents(source), noise: 0, noiseEvents: 0, globalEvents: 0, lines: 1 },
  };
}

// ── beat-range overwrite (chart) ────────────────────────────────────────
function clearRange(lines, low, high) {
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    let changed = false;
    const notes = (line.notes ?? []).filter(note => !overlay(safeBeatValue(note.startTime), safeBeatValue(note.endTime), low, high));
    if (notes.length !== (line.notes ?? []).length) changed = true;
    const eventLayers = (line.eventLayers ?? []).map(bucket => {
      const nextBucket = { ...bucket };
      for (const type of EVENT_TYPES) {
        const list = bucket[type];
        if (!Array.isArray(list)) continue;
        const kept = list.filter(event => !overlay(safeBeatValue(event.startTime), safeBeatValue(event.endTime), low, high));
        if (kept.length !== list.length) { nextBucket[type] = kept; changed = true; }
      }
      return nextBucket;
    });
    const extended = { ...(line.extended ?? {}) };
    for (const [type, list] of Object.entries(extended)) {
      if (!Array.isArray(list)) continue;
      const kept = list.filter(event => !overlay(safeBeatValue(event.startTime), safeBeatValue(event.endTime), low, high));
      if (kept.length !== list.length) { extended[type] = kept; changed = true; }
    }
    if (changed) lines[index] = { ...line, notes, numOfNotes: notes.length, eventLayers, extended };
  }
}

function appendNotes(lines, notes, low, high) {
  const notesByLine = new Map();
  for (const entry of notes ?? []) {
    if (!entry?.note) continue;
    const lineIndex = Number.isInteger(entry.line) ? entry.line : 0;
    if (!lines[lineIndex]) continue;
    if (!notesByLine.has(lineIndex)) notesByLine.set(lineIndex, []);
    notesByLine.get(lineIndex).push(structuredClone(entry.note));
  }
  for (const [lineIndex, added] of notesByLine) {
    const line = lines[lineIndex];
    const merged = [...(line.notes ?? []), ...added];
    lines[lineIndex] = { ...line, notes: merged, numOfNotes: merged.length };
  }
  return [...notesByLine.values()].reduce((sum, list) => sum + list.length, 0);
}

function appendLayerEvents(lines, events) {
  const grouped = new Map();
  for (const entry of events ?? []) {
    if (!entry?.event || !entry.type) continue;
    if (!Number.isInteger(entry.line) || entry.line < 0 || entry.line >= MAX_LINES) continue;
    const lineIndex = entry.line;
    if (!lines[lineIndex]) continue;
    const layer = Number.isInteger(entry.layer) ? entry.layer : 0;
    if (layer < 0 || layer >= MAX_EVENT_LAYERS) continue;
    if (!grouped.has(lineIndex)) grouped.set(lineIndex, new Map());
    const byLayer = grouped.get(lineIndex);
    if (!byLayer.has(layer)) byLayer.set(layer, new Map());
    const byType = byLayer.get(layer);
    if (!byType.has(entry.type)) byType.set(entry.type, []);
    byType.get(entry.type).push(structuredClone(entry.event));
  }
  let total = 0;
  for (const [lineIndex, byLayer] of grouped) {
    const source = lines[lineIndex];
    const eventLayers = Array.isArray(source.eventLayers) ? source.eventLayers.map(bucket => ({ ...bucket })) : [];
    const extended = { ...(source.extended ?? {}) };
    for (const [layer, byType] of byLayer) {
      while (eventLayers.length <= layer) eventLayers.push({});
      const bucket = { ...eventLayers[layer] };
      for (const [type, list] of byType) {
        const container = EVENT_TYPES.includes(type) ? bucket : extended;
        const existing = Array.isArray(container[type]) ? container[type] : [];
        const sorted = [...existing, ...list].sort((left, right) => safeBeatValue(left.startTime) - safeBeatValue(right.startTime));
        container[type] = sorted;
        total += list.length;
      }
      eventLayers[layer] = bucket;
    }
    lines[lineIndex] = { ...source, eventLayers, extended };
  }
  return total;
}

function clearAreas(chart, low, high) {
  return (chart.blockAreaList ?? []).filter(area =>
    !(area && overlay(safeBeatValue(area.appearTime), safeBeatValue(area.disappearTime), low, high)));
}

function clearGlobal(store, low, high) {
  for (const type of Object.values(store.types ?? {})) {
    for (const column of Object.values(type.columns ?? {})) {
      if (!Array.isArray(column.events)) continue;
      column.events = column.events.filter(event => !overlay(safeBeatValue(event.startTime), safeBeatValue(event.endTime), low, high));
    }
  }
}

function appendGlobal(store, entries, definitions, delta = 0) {
  store.types = store.types ?? {};
  let total = 0;
  for (const entry of entries ?? []) {
    if (!entry || typeof entry.typeId !== 'string' || typeof entry.columnId !== 'string') continue;
    if (DANGEROUS_KEYS.has(entry.typeId) || DANGEROUS_KEYS.has(entry.columnId)) continue;
    let type = own(store.types, entry.typeId) ? store.types[entry.typeId] : null;
    if (!type) {
      const definition = definitions && own(definitions, entry.typeId) ? definitions[entry.typeId] : null;
      if (!definition) continue;
      type = structuredClone(definition);
      store.types[entry.typeId] = type;
    }
    const columns = type.columns;
    if (!columns || typeof columns !== 'object' || !own(columns, entry.columnId)) continue;
    const column = columns[entry.columnId];
    if (!column || typeof column !== 'object') continue;
    if (!Array.isArray(column.events)) column.events = [];
    column.events = [...column.events, shiftItem(entry.event, delta)];
    column.events.sort((left, right) => safeBeatValue(left.startTime) - safeBeatValue(right.startTime));
    total += 1;
  }
  return total;
}

function commitChart(api, session, payload) {
  const chart = session.chart;
  const range = Array.isArray(payload.range) ? payload.range : null;
  if (!range || !Number.isFinite(range[0]) || !Number.isFinite(range[1])) return { error: '片段缺少区间' };
  const [low, high] = range;

  const lines = [...(chart.judgeLineList ?? [])];
  const requestedCount = Number.isInteger(payload.lineCount) ? Math.min(Math.max(0, payload.lineCount), MAX_LINES) : 0;
  const targetCount = Math.max(requestedCount, lines.length);
  while (lines.length < targetCount) lines.push(structuredClone(payload.lineShells?.[lines.length] ?? createLineShell()));
  clearRange(lines, low, high);
  const notes = appendNotes(lines, payload.notes, low, high);
  const events = appendLayerEvents(lines, payload.events);

  let working = { ...chart, judgeLineList: lines };
  const appended = (payload.noise ?? []).map(area => structuredClone(area));
  if (appended.length) working = ensureNoiseLayers(working, appended, payload.noiseLayers);
  working = { ...working, blockAreaList: [...clearAreas(working, low, high), ...appended] };

  // Always clear the target range's global events (overwrite semantics), then
  // append the fragment's globals if it has any.
  let globalCount = 0;
  if (working.globalEvents || payload.globalEvents?.length) {
    const store = structuredClone(working.globalEvents ?? { version: 1, types: {} });
    store.types = store.types ?? {};
    clearGlobal(store, low, high);
    if (payload.globalEvents?.length) globalCount = appendGlobal(store, payload.globalEvents, payload.globalTypes);
    working = { ...working, globalEvents: store };
  }

  const counts = {
    notes,
    events,
    noise: appended.length,
    noiseEvents: 0,
    globalEvents: globalCount,
    lines: targetCount,
  };
  if (!counts.notes && !counts.events && !counts.noise && !counts.globalEvents) return { error: '没有可粘贴的内容' };

  const beforeSelection = beforeSelectionOf(session);
  doCommit(session, '整谱覆盖', working, beforeSelection);
  try { api.editor.invalidate?.(); } catch { /* ignore */ }
  return { committed: true, counts };
}

// ── custom overwrite ────────────────────────────────────────────────────
function commitCustom(api, session, payload) {
  const chart = session.chart;
  const range = Array.isArray(payload.range) ? payload.range : null;
  if (!range || !Number.isFinite(range[0]) || !Number.isFinite(range[1])) return { error: '片段缺少区间' };
  const [low, high] = range;
  const selection = payload.customSelection ?? {};
  const indices = Object.keys(selection)
    .map(Number)
    .filter(index => Number.isInteger(index) && index >= 0 && index < MAX_LINES)
    .sort((left, right) => left - right);
  if (!indices.length) return { error: '片段缺少勾选信息' };

  const lines = [...(chart.judgeLineList ?? [])];
  let maxIndex = 0;
  for (const index of indices) maxIndex = Math.max(maxIndex, index);
  for (const entry of payload.notes ?? []) if (Number.isInteger(entry.line) && entry.line >= 0 && entry.line < MAX_LINES) maxIndex = Math.max(maxIndex, entry.line);
  for (const entry of payload.events ?? []) if (Number.isInteger(entry.line) && entry.line >= 0 && entry.line < MAX_LINES) maxIndex = Math.max(maxIndex, entry.line);
  maxIndex = Math.min(maxIndex, MAX_LINES - 1);
  while (lines.length <= maxIndex) lines.push(structuredClone(payload.lineShells?.[lines.length] ?? createLineShell()));

  for (const lineIndex of indices) {
    const line = lines[lineIndex];
    if (!line) continue;
    const choice = selection[lineIndex] ?? {};
    let changed = false;
    let notes = line.notes ?? [];
    if (choice.notes) {
      const kept = notes.filter(note => !overlay(safeBeatValue(note.startTime), safeBeatValue(note.endTime), low, high));
      if (kept.length !== notes.length) { notes = kept; changed = true; }
    }
    const eventLayers = (line.eventLayers ?? []).map((bucket, layer) => {
      const next = { ...bucket };
      if (!choice['l' + layer]) return next;
      for (const type of EVENT_TYPES) {
        const list = bucket[type];
        if (!Array.isArray(list)) continue;
        const kept = list.filter(event => !overlay(safeBeatValue(event.startTime), safeBeatValue(event.endTime), low, high));
        if (kept.length !== list.length) { next[type] = kept; changed = true; }
      }
      return next;
    });
    const extended = { ...(line.extended ?? {}) };
    if (choice.fx) {
      for (const [type, list] of Object.entries(extended)) {
        if (!Array.isArray(list)) continue;
        const kept = list.filter(event => !overlay(safeBeatValue(event.startTime), safeBeatValue(event.endTime), low, high));
        if (kept.length !== list.length) { extended[type] = kept; changed = true; }
      }
    }
    if (changed) lines[lineIndex] = { ...line, notes, numOfNotes: notes.length, eventLayers, extended };
  }

  const notes = appendNotes(lines, payload.notes, low, high);
  const events = appendLayerEvents(lines, payload.events);

  let working = { ...chart, judgeLineList: lines };
  const wantNoise = payload.customNoise?.enabled && (payload.customNoise.basic || payload.customNoise.events);
  let appendedNoise = 0;
  let appendedNoiseEvents = 0;
  if (wantNoise) {
    const appended = (payload.noise ?? []).map(area => structuredClone(area));
    if (appended.length) working = ensureNoiseLayers(working, appended, payload.noiseLayers);
    const groups = [];
    let mergedEvents = 0;
    for (const group of payload.noiseEvents ?? []) {
      const area = createNoiseAreaShell(group, 0);
      mergedEvents += mergeNoiseEventsInto(area, group, 0);
      expandNoiseBounds(area);
      groups.push(area);
    }
    if (groups.length) working = ensureNoiseLayers(working, groups, payload.noiseLayers);
    working = { ...working, blockAreaList: [...clearAreas(working, low, high), ...appended, ...groups] };
    appendedNoise = appended.length;
    appendedNoiseEvents = mergedEvents;
  }

  if (!notes && !events && !appendedNoise && !appendedNoiseEvents) return { error: '没有可粘贴的内容' };

  const beforeSelection = beforeSelectionOf(session);
  doCommit(session, '自定义覆盖', working, beforeSelection);
  try { api.editor.invalidate?.(); } catch { /* ignore */ }
  return { committed: true, counts: { notes, events, noise: appendedNoise, noiseEvents: appendedNoiseEvents, globalEvents: 0, lines: indices.length } };
}

// ── plan + dispatch ────────────────────────────────────────────────────
export function commitPayload(api, payload, target) {
  const session = api.editor.session;
  if (!session?.chart) return { error: '当前没有打开的谱面' };
  const mode = payload?.mode ?? 'default';
  if (mode === 'line') return commitLine(api, session, payload, target);
  if (mode === 'chart') return commitChart(api, session, payload);
  if (mode === 'custom') return commitCustom(api, session, payload);
  return commitStandard(api, session, payload);
}
