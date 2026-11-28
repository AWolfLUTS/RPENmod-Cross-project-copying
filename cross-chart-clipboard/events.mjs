// Session/chart readers. Pure public-object access, no internal imports.
import { EVENT_TYPES, NOISE_TRACKS } from './payload.mjs';

// Locate an event list: eventLayers for core tracks, extended for others,
// returning null for paintEvents (stored outside the line, unavailable here).
export function eventListOf(chart, lineIndex, layer, type) {
  const line = chart?.judgeLineList?.[lineIndex];
  if (!line) return null;
  if (type === 'paintEvents') {
    if (Array.isArray(line.shaderEvents)) return line.shaderEvents;
    if (Array.isArray(chart?.shaderEvents?.[lineIndex])) return chart.shaderEvents[lineIndex];
    return null;
  }
  if (EVENT_TYPES.includes(type)) {
    const bucket = line.eventLayers?.[layer] ?? {};
    return Array.isArray(bucket[type]) ? bucket[type] : [];
  }
  return Array.isArray(line.extended?.[type]) ? line.extended[type] : [];
}

export function selectedNoteEntries(session) {
  const chart = session?.chart;
  if (!chart) return [];
  const out = [];
  if (session.multiLineActive && session.multiLineMode === 'notes') {
    for (const [lineIndex, indices] of session.multiLineSelection ?? new Map()) {
      const notes = chart.judgeLineList?.[lineIndex]?.notes ?? [];
      for (const index of indices ?? []) {
        const note = notes[index];
        if (note) out.push({ line: lineIndex, note: structuredClone(note) });
      }
    }
    return out;
  }
  const notes = chart.judgeLineList?.[session.lineIndex]?.notes ?? [];
  for (const index of session.selection ?? []) {
    const note = notes[index];
    if (note) out.push({ line: session.lineIndex, note: structuredClone(note) });
  }
  return out;
}

export function selectedEventEntries(session) {
  const chart = session?.chart;
  if (!chart) return [];
  const layer = Number.isInteger(session.eventLayer) ? session.eventLayer : 0;
  const out = [];
  const collect = (lineIndex, keys) => {
    for (const key of keys ?? []) {
      const text = String(key);
      const separator = text.indexOf(':');
      if (separator < 0) continue;
      const type = text.slice(0, separator);
      const index = Number(text.slice(separator + 1));
      if (!Number.isInteger(index)) continue;
      const list = eventListOf(chart, lineIndex, layer, type);
      if (!list || !list[index]) continue;
      out.push({ type, event: structuredClone(list[index]), line: lineIndex, layer });
    }
  };
  if (session.multiLineActive && session.multiLineMode === 'events') {
    for (const [lineIndex, keys] of session.multiEventSelection ?? new Map()) collect(lineIndex, keys);
  } else {
    collect(session.lineIndex, session.eventSelection);
  }
  return out;
}

// Whole-area selection: only `area:<index>` keys count. No fallback here, so
// callers can decide when to use the focused area explicitly.
export function selectedNoiseIndices(api) {
  const chart = api.editor.session?.chart;
  const areas = chart?.blockAreaList ?? [];
  const editor = api.editor.noiseEditor;
  const indices = new Set();
  try {
    for (const key of editor?.selection ?? []) {
      const text = String(key);
      if (!text.startsWith('area:')) continue;
      const index = Number(text.slice(5));
      if (Number.isInteger(index) && index >= 0 && index < areas.length) indices.add(index);
    }
  } catch { /* ignore */ }
  return [...indices].sort((left, right) => left - right);
}

// The focused area, used as a fallback when nothing is explicitly selected.
export function focusedNoiseArea(api) {
  const chart = api.editor.session?.chart;
  const editor = api.editor.noiseEditor;
  if (!editor || !Number.isInteger(editor.selected)) return null;
  const area = chart?.blockAreaList?.[editor.selected];
  return area ? structuredClone(area) : null;
}

// Noise events (not the area box) explicitly selected inside the focused area.
export function selectedNoiseEventGroups(api) {
  const chart = api.editor.session?.chart;
  const areas = chart?.blockAreaList ?? [];
  const editor = api.editor.noiseEditor;
  if (!editor || !Number.isInteger(editor.selected)) return [];
  const area = areas[editor.selected];
  if (!area) return [];
  const keys = [...(editor.selection ?? [])].map(key => String(key));
  // RPEN's own mode rule: area keys mean "whole areas", not events.
  if (keys.some(key => key.startsWith('area:'))) return [];
  const events = {};
  let any = false;
  for (const key of keys) {
    const separator = key.indexOf(':');
    if (separator < 0) continue;
    const type = key.slice(0, separator);
    const index = Number(key.slice(separator + 1));
    if (!NOISE_TRACKS.includes(type) || !Number.isInteger(index)) continue;
    const event = area[type]?.[index];
    if (!event) continue;
    (events[type] ??= []).push(structuredClone(event));
    any = true;
  }
  if (!any) return [];
  return [{
    name: typeof area.Name === 'string' ? area.Name : '',
    isInvert: Boolean(area.isInvert),
    layerId: typeof area.layerId === 'string' ? area.layerId : 'default',
    bottomLeft: structuredClone(area.bottomLeft),
    topRight: structuredClone(area.topRight),
    events,
  }];
}

export function hasNotes(session) {
  if (!session) return false;
  if (session.multiLineActive && session.multiLineMode === 'notes') {
    for (const set of (session.multiLineSelection ?? new Map()).values()) if (set?.size) return true;
    return false;
  }
  return (session.selection?.size ?? 0) > 0;
}

export function hasEvents(session) {
  if (!session) return false;
  if (session.multiLineActive && session.multiLineMode === 'events') {
    for (const set of (session.multiEventSelection ?? new Map()).values()) if (set?.size) return true;
    return false;
  }
  return (session.eventSelection?.size ?? 0) > 0;
}
