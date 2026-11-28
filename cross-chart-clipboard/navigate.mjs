// Pane navigation + timeline anchoring for the first paste of new data.
// Only public editor APIs are used; every step is optional and fails soft.

const ANCHOR_FRACTION = 0.6; // pink line sits slightly below the viewport centre

function view(api) {
  return { editor: api.editor, session: api.editor.session ?? null, timeline: api.editor.timeline };
}

// The editor surface implied by the received payload. `line`/`chart` keep the
// current pane (their confirm dialogs handle navigation); the rest follow the
// content (notes → events → noise).
function surfaceFor(payload) {
  const mode = payload?.mode;
  if (mode === 'line' || mode === 'chart') return null;
  if ((payload?.notes?.length ?? 0) > 0) return 'notes';
  if ((payload?.events?.length ?? 0) > 0) return 'events';
  if ((payload?.noise?.length ?? 0) > 0 || (payload?.noiseEvents?.length ?? 0) > 0) return 'noise';
  return null;
}

function adjustAnchor(api, beat) {
  const { timeline, session } = view(api);
  if (!timeline || typeof timeline.vertical !== 'function' || !timeline.tempo) return;
  try {
    const height = timeline.viewHeight?.() ?? 0;
    if (!(height > 0)) return;
    const factor = Number(timeline.factor ?? timeline.factorForLine?.(session?.lineIndex) ?? 1);
    const current = Number(timeline.vertical(beat, height));
    const delta = height * ANCHOR_FRACTION - current;
    if (!Number.isFinite(delta) || Math.abs(delta) < 2) return;
    const scale = Number(timeline.scale) || 500;
    const originSeconds = Number(timeline.tempo.seconds(timeline.origin, factor));
    if (!Number.isFinite(originSeconds)) return;
    timeline.origin = timeline.tempo.beat(originSeconds + delta / scale, factor);
    api.editor.invalidate?.();
  } catch { /* positioning is best-effort */ }
}

// Seek the playhead to the anchor beat, then scroll so the pink line (drawn at
// the clipboard start, i.e. this beat) sits at ~60% of the viewport height.
export function locateAnchor(api, beat) {
  if (!Number.isFinite(beat)) return;
  try { api.editor.seekBeat?.(beat, true); } catch { /* ignore */ }
  adjustAnchor(api, beat);
  // A seek may scroll after it returns; retry once on the next frame.
  try {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => adjustAnchor(api, beat));
  } catch { /* ignore */ }
}

// Switch to the editor surface that matches the received payload. When the
// data is not noise-related, an open noise editor is closed first.
export function navigateFor(api, payload) {
  const { editor, session } = view(api);
  const surface = surfaceFor(payload);
  let noiseActive = false;
  try { noiseActive = Boolean(editor.noiseEditor?.active); } catch { /* ignore */ }
  if (surface !== 'noise' && noiseActive) {
    try { editor.noiseEditor?.close?.(); } catch { /* ignore */ }
  }
  try {
    if (surface === 'notes') {
      editor.activatePane?.('notes');
      if (session) session.focus = 'notes';
    } else if (surface === 'events') {
      editor.activatePane?.('events');
      if (session) session.focus = 'events';
    } else if (surface === 'noise') {
      editor.activatePane?.('noise');
      try { editor.noiseEditor?.open?.(); } catch { /* ignore */ }
    }
  } catch { /* navigation is best-effort */ }
  locateAnchor(api, payload?.anchorBeat);
}

// Same source as native clipboardBeat(): snapped pointer beat, else origin.
export function pointerBeat(timeline) {
  const pointer = timeline?.clipboardPointer;
  if (pointer) {
    if (typeof timeline.snappedBeat === 'function') {
      const value = timeline.snappedBeat(pointer.y);
      if (Number.isFinite(value)) return value;
    }
    if (typeof timeline.beatAt === 'function') {
      const value = timeline.beatAt(pointer.y);
      if (Number.isFinite(value)) return value;
    }
  }
  return Number.isFinite(timeline?.origin) ? timeline.origin : 0;
}

// Same target as native clipboardTargetLine(): hovered line, else current line.
export function hoveredLine(timeline, session, lineCount) {
  const clamp = index => Math.max(0, Math.min(Number.isInteger(index) ? index : 0, Math.max(0, lineCount - 1)));
  try {
    if (timeline?.hoverArea === 'events') {
      const x = timeline.eventCursor?.x ?? 0;
      const width = timeline.eventsCanvas?.clientWidth ?? 0;
      if (typeof timeline.lineIndexAt === 'function' && width > 0) {
        const index = timeline.lineIndexAt(x, width, 'events');
        if (Number.isInteger(index)) return clamp(index);
      }
    } else {
      const x = timeline?.cursor?.x ?? 0;
      const width = timeline?.notesCanvas?.clientWidth ?? 0;
      if (typeof timeline.lineIndexAt === 'function' && width > 0) {
        const index = timeline.lineIndexAt(x, width, 'notes');
        if (Number.isInteger(index)) return clamp(index);
      }
    }
  } catch { /* fall back to current line */ }
  return clamp(session.lineIndex ?? 0);
}
