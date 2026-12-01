// Native preview bridge + a noise preview overlay.
// Notes/events use RPEN's own drawClipboard; noise has no native timeline ghost,
// so we (a) populate the noise editor's own clipboard for its native ghost and
// (b) draw a translucent time-band overlay on the timeline.
import { safeBeatValue } from './beat.mjs';
import { MAX_ABS_BEAT, NOISE_TRACKS } from './payload.mjs';
import { pointerBeat } from './navigate.mjs';

function beatInRange(beat) {
  const value = safeBeatValue(beat);
  return Number.isFinite(value) && Math.abs(value) <= MAX_ABS_BEAT;
}

let backup = null;
let noisePayload = null;
let painter = null;
let patchedTimeline = null;
let noiseClipboardBackup;
let noiseClipboardEditor = null;

function snapshot(session) {
  return {
    clipboard: session.clipboard,
    clipboardNoteLines: session.clipboardNoteLines,
    eventClipboard: session.eventClipboard,
    eventClipboardLines: session.eventClipboardLines,
    clipboardLineOrder: session.clipboardLineOrder,
    clipboardBounds: session.clipboardBounds,
    clipboardVisible: session.clipboardVisible,
  };
}

function groupSpan(group) {
  let low = Infinity;
  let high = -Infinity;
  for (const type of NOISE_TRACKS) {
    for (const event of group?.events?.[type] ?? []) {
      const start = safeBeatValue(event.startTime);
      const end = safeBeatValue(event.endTime);
      if (Number.isFinite(start)) low = Math.min(low, start);
      if (Number.isFinite(end)) high = Math.max(high, end);
    }
  }
  return Number.isFinite(low) ? [low, Number.isFinite(high) ? high : low] : null;
}

// Feed the noise editor's own clipboard so its native ghost preview appears.
function fillNoiseClipboard(api, payload) {
  const editor = api.editor.noiseEditor;
  const areas = (payload.noise ?? []).filter(area =>
    beatInRange(area?.appearTime) && beatInRange(area?.disappearTime));
  if (!editor || !areas.length) return;
  try {
    if (noiseClipboardBackup === undefined) {
      noiseClipboardBackup = editor.clipboard;
      noiseClipboardEditor = editor;
    }
    editor.clipboard = {
      entries: areas.map(area => ({
        type: 'area',
        value: { ...structuredClone(area), editorPositionX: Number.isFinite(area.editorPositionX) ? area.editorPositionX : 0 },
      })),
      start: Number(payload.anchorBeat) || 0,
    };
    editor.invalidate?.();
  } catch { /* native preview is best-effort */ }
}

function drawNoise(api, timeline) {
  if (!noisePayload) return;
  const session = timeline.getSession?.() ?? api.editor.session;
  if (session?.clipboardVisible === false) return;
  const canvas = timeline.notesCanvas;
  if (!canvas || !timeline.tempo || !Number.isFinite(timeline.scale)) return;
  const width = canvas.clientWidth;
  const height = timeline.viewHeight?.() ?? canvas.clientHeight;
  if (!(width > 0) || !(height > 0)) return;
  const context = canvas.getContext('2d');
  if (!context) return;
  const noiseEditor = api.editor.noiseEditor;
  const beat = noiseEditor?.active && Number.isFinite(noiseEditor.cursor?.beat)
    ? noiseEditor.cursor.beat
    : pointerBeat(timeline);
  const anchor = Number(noisePayload.anchorBeat);
  if (!Number.isFinite(beat) || !Number.isFinite(anchor)) return;
  const baseline = timeline.baseline(height);
  const originSeconds = timeline.tempo.seconds(timeline.origin, 1);
  if (!Number.isFinite(originSeconds)) return;
  const yFor = value => baseline - (timeline.tempo.seconds(value, 1) - originSeconds) * timeline.scale;

  const bands = [];
  for (const area of noisePayload.noise ?? []) {
    const start = safeBeatValue(area.appearTime);
    const end = safeBeatValue(area.disappearTime);
    if (Number.isFinite(start) && Number.isFinite(end)) bands.push([start, end]);
  }
  for (const group of noisePayload.noiseEvents ?? []) {
    const span = groupSpan(group);
    if (span) bands.push(span);
  }
  if (!bands.length) return;

  context.save();
  context.fillStyle = 'rgba(190, 190, 190, 0.14)';
  context.strokeStyle = 'rgba(255, 92, 171, 0.55)';
  context.lineWidth = 1;
  for (const [start, end] of bands) {
    const top = Math.max(0, Math.min(yFor(start - anchor + beat), yFor(end - anchor + beat)));
    const bottom = Math.min(height, Math.max(yFor(start - anchor + beat), yFor(end - anchor + beat)));
    if (bottom <= top) continue;
    context.fillRect(0, top, width, bottom - top);
    context.strokeRect(0.5, top + 0.5, width - 1, bottom - top - 1);
  }
  const yAnchor = yFor(anchor);
  if (yAnchor >= -1 && yAnchor <= height + 1) {
    context.globalAlpha = 0.7;
    context.strokeStyle = '#ff5cab';
    context.beginPath();
    context.moveTo(0, yAnchor);
    context.lineTo(width, yAnchor);
    context.stroke();
  }
  context.restore();
}

function disposePainter() {
  try { painter?.(); } catch { /* ignore */ }
  painter = null;
  patchedTimeline = null;
}

function ensurePainter(api) {
  const timeline = api.editor.timeline;
  if (!timeline || typeof timeline.draw !== 'function') return;
  if (patchedTimeline === timeline && painter) return;
  disposePainter();
  try {
    painter = api.patch(timeline, 'draw', previous => function (...args) {
      const result = previous.apply(this, args);
      try { drawNoise(api, this); } catch { /* overlay is best-effort */ }
      return result;
    });
    patchedTimeline = timeline;
  } catch { disposePainter(); }
}

export function fill(api, payload) {
  const session = api.editor.session;
  if (!session) return false;
  if (!backup || backup.session !== session) backup = { session, fields: snapshot(session) };
  // Defensive filter: never hand invalid beats to the native preview painter.
  const notes = (payload.notes ?? []).filter(entry => entry?.note
    && beatInRange(entry.note.startTime)
    && beatInRange(entry.note.endTime)
    && Number.isFinite(entry.note.positionX));
  const events = (payload.events ?? []).filter(entry => entry?.event
    && beatInRange(entry.event.startTime)
    && beatInRange(entry.event.endTime));
  session.clipboard = notes.map(entry => structuredClone(entry.note));
  session.clipboardNoteLines = notes.map(entry => (Number.isInteger(entry.line) ? entry.line : session.lineIndex));
  session.eventClipboard = events.map(entry => ({ type: entry.type, event: structuredClone(entry.event) }));
  session.eventClipboardLines = events.map(entry => (Number.isInteger(entry.line) ? entry.line : session.lineIndex));
  session.clipboardLineOrder = Array.isArray(payload.lineOrder) ? [...payload.lineOrder] : [];
  session.clipboardBounds = null;
  session.clipboardVisible = true;
  noisePayload = ((payload.noise?.length ?? 0) + (payload.noiseEvents?.length ?? 0)) > 0 ? payload : null;
  if (noisePayload) {
    fillNoiseClipboard(api, payload);
    ensurePainter(api);
  }
  try { api.editor.invalidate?.(); } catch { /* ignore */ }
  return true;
}

export function restore(api) {
  const active = backup;
  backup = null;
  noisePayload = null;
  disposePainter();
  if (noiseClipboardEditor) {
    try {
      noiseClipboardEditor.clipboard = noiseClipboardBackup;
      noiseClipboardEditor.invalidate?.();
    } catch { /* ignore */ }
  }
  noiseClipboardBackup = undefined;
  noiseClipboardEditor = null;
  if (!active) return;
  const { session, fields } = active;
  try {
    session.clipboard = fields.clipboard;
    session.clipboardNoteLines = fields.clipboardNoteLines;
    session.eventClipboard = fields.eventClipboard;
    session.eventClipboardLines = fields.eventClipboardLines;
    session.clipboardLineOrder = fields.clipboardLineOrder;
    session.clipboardBounds = fields.clipboardBounds;
    session.clipboardVisible = fields.clipboardVisible;
  } catch { /* ignore */ }
  try { api.editor.invalidate?.(); } catch { /* ignore */ }
}
