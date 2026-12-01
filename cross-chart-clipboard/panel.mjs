// Floating panel: draggable, resizable. Sections: mode, mode options, history
// ("历史传入"), diagnostics and about — mirroring the neighbouring mod.
import { el, formatTime } from './dom.mjs';

const MIN_WIDTH = 380;
const MIN_HEIGHT = 480;

const MODE_OPTIONS = [['default', '默认'], ['sync', '同步'], ['noise', '噪域'], ['line', '整线'], ['chart', '整谱'], ['custom', '自定义']];
const NOISE_OPTIONS = [['full', '完整属性'], ['basic', '初始属性'], ['events', '事件模式']];
const LAYER_FIELDS = ['notes', 'l0', 'l1', 'l2', 'l3', 'fx'];
const LAYER_LABELS = ['音符', '0层', '1层', '2层', '3层', '特效'];

const MODE_HINTS = {
  default: '选什么复制什么：音符、事件、噪域或噪域事件；与原生一致，可跨文件粘贴。',
  sync: '只作用于单条判定线：选音符会带上同时间段的事件，选事件会带上同时间段的音符；可勾选其它事件层。',
  noise: '只作用于噪域：完整属性（属性+事件）、初始属性（仅坐标/层/名/时间等）、事件模式（仅事件，一次一个噪域）。',
  line: '整条判定线连同属性、命名、各层事件和音符一起复制；粘贴可替换指定线、替换所选线或新建一线。单次使用。',
  chart: '按面板填写的起止拍复制区间内全部数据（音符/事件/噪域+层/全局/线结构）；粘贴端确认后覆盖。单次使用，不支持本谱面内复制。',
  custom: '按区间 + 逐线逐层勾选复制，可附带噪域的基础属性/事件；粘贴端确认后覆盖勾选内容。单次使用，不支持本谱面内复制。',
};

const KEY_LABELS = {
  LEFTCTRL: 'Ctrl', CTRL: 'Ctrl', LEFTSHIFT: 'Shift', SHIFT: 'Shift', LEFTALT: 'Alt', ALT: 'Alt',
  SPACE: 'Space', BACKSLASH: '\\', LEFTARROW: '←', RIGHTARROW: '→', UPARROW: '↑', DOWNARROW: '↓',
  LEFTBRACKET: '[', RIGHTBRACKET: ']', ESCAPE: 'Esc', TAB: 'Tab', ENTER: 'Enter', BACKSPACE: 'Backspace',
};

function formatShortcut(value) {
  if (!value) return '';
  return value.split('&').map(part => KEY_LABELS[part] ?? part).join('+');
}

function statText(stats) {
  const source = stats && typeof stats === 'object' ? stats : {};
  const count = key => {
    let value = 0;
    try { value = Number(source[key]); } catch { value = 0; }
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  };
  const parts = [];
  if (count('notes')) parts.push(count('notes') + ' 音符');
  if (count('events')) parts.push(count('events') + ' 事件');
  if (count('noise')) parts.push(count('noise') + ' 噪域');
  if (count('noiseEvents')) parts.push(count('noiseEvents') + ' 噪域事件');
  if (count('globalEvents')) parts.push(count('globalEvents') + ' 全局事件');
  return parts.join(' · ') || '空';
}

export function createPanel(api, getState, callbacks = {}) {
  let entry = null;
  let drag = null;
  let cancelRecording = null;

  const contentHost = el('div', { class: 'ccc-body' });
  const status = el('div', { class: 'ccc-status' });
  const heightBar = el('div', { class: 'ccc-heightbar', title: '拖动调整高度' });
  const widthBar = el('div', { class: 'ccc-widthbar', title: '拖动调整大小' });
  const panel = el('div', { class: 'ccc-panel', 'data-mod-interactive': 'true' });
  panel.hidden = true;
  const close = el('button', { class: 'ccc-close', type: 'button', title: '关闭面板（快捷键可再次打开）。', text: '×' });
  const head = el('div', { class: 'ccc-head' }, el('span', { class: 'ccc-title', text: '跨谱面剪贴板' }), close);
  panel.append(head, contentHost, status, heightBar, widthBar);

  // ── size / position ────────────────────────────────────────────────
  function fixedWidth() { return Math.min(MIN_WIDTH, window.innerWidth); }
  function maxWidth() { return Math.max(MIN_WIDTH, Math.floor(window.innerWidth / 2)); }

  function clampPanel() {
    if (panel.hidden) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(Math.max(fixedWidth(), panel.offsetWidth), maxWidth());
    const height = Math.min(Math.max(MIN_HEIGHT, panel.offsetHeight), vh);
    panel.style.width = width + 'px';
    panel.style.height = height + 'px';
    const rect = panel.getBoundingClientRect();
    panel.style.left = Math.min(Math.max(0, rect.left), Math.max(0, vw - width)) + 'px';
    panel.style.top = Math.min(Math.max(0, rect.top), Math.max(0, vh - height)) + 'px';
  }

  function resetSize() {
    const width = fixedWidth();
    panel.style.width = width + 'px';
    panel.style.height = MIN_HEIGHT + 'px';
    panel.style.left = 'calc(100vw - ' + (width + 12) + 'px)';
    panel.style.top = '70px';
    clampPanel();
  }

  function onDragMove(event) {
    if (!drag) return;
    panel.style.left = (drag.left + event.clientX - drag.x) + 'px';
    panel.style.top = (drag.top + event.clientY - drag.y) + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    event.preventDefault();
  }
  function endDrag() {
    drag = null;
    document.removeEventListener('pointermove', onDragMove, true);
    document.removeEventListener('pointerup', endDrag, true);
    document.removeEventListener('pointercancel', endDrag, true);
    clampPanel();
  }
  function startDrag(event) {
    if (event.button !== 0) return;
    if (event.target.closest?.('button, input, select, textarea, a, label')) return;
    const rect = panel.getBoundingClientRect();
    drag = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    event.preventDefault();
    event.stopPropagation();
    document.addEventListener('pointermove', onDragMove, true);
    document.addEventListener('pointerup', endDrag, true);
    document.addEventListener('pointercancel', endDrag, true);
  }
  head.addEventListener('pointerdown', startDrag);

  heightBar.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const rect = panel.getBoundingClientRect();
    const state = { y: event.clientY, height: rect.height, top: rect.top };
    event.preventDefault();
    event.stopPropagation();
    const move = e => {
      const maxHeight = Math.max(MIN_HEIGHT, window.innerHeight - state.top);
      panel.style.height = Math.min(maxHeight, Math.max(MIN_HEIGHT, state.height + (e.clientY - state.y))) + 'px';
    };
    const up = () => {
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      clampPanel();
    };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
  });

  widthBar.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const rect = panel.getBoundingClientRect();
    const state = { x: event.clientX, y: event.clientY, width: rect.width, height: rect.height, left: rect.left, top: rect.top };
    event.preventDefault();
    event.stopPropagation();
    const move = e => {
      const width = Math.min(Math.min(maxWidth(), window.innerWidth - state.left),
        Math.max(fixedWidth(), state.width + (e.clientX - state.x)));
      const height = Math.min(Math.max(MIN_HEIGHT, window.innerHeight - state.top),
        Math.max(MIN_HEIGHT, state.height + (e.clientY - state.y)));
      panel.style.width = width + 'px';
      panel.style.height = height + 'px';
      panel.style.left = state.left + 'px';
      panel.style.top = state.top + 'px';
    };
    const up = () => {
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      clampPanel();
    };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
  });

  // ── widgets ────────────────────────────────────────────────────────
  function section(title, ...children) {
    return el('div', { class: 'ccc-section' }, el('div', { class: 'ccc-section-title', text: title }), ...children);
  }

  function sectionHead(title, action, ...children) {
    return el('div', { class: 'ccc-section' },
      el('div', { class: 'ccc-section-head' }, el('div', { class: 'ccc-section-title', text: title }), action),
      ...children);
  }

  function toggleRow(text, checked, onChange, title) {
    const input = el('input', { type: 'checkbox', class: 'ccc-switch-input' });
    input.checked = Boolean(checked);
    input.addEventListener('change', () => onChange(input.checked));
    const row = el('label', { class: 'ccc-toggle-row' }, el('span', { class: 'ccc-toggle-text', text }), input, el('span', { class: 'ccc-track' }));
    if (title) row.title = title;
    return row;
  }

  function segment(options, value, onChange) {
    const wrap = el('div', { class: 'ccc-segment', 'data-mod-interactive': 'true' });
    const thumb = el('div', { class: 'ccc-seg-thumb' });
    const labels = options.map(([key, text]) => el('span', { class: 'ccc-seg-label', 'data-key': key, text }));
    wrap.append(thumb, ...labels);
    const count = options.length;
    thumb.style.width = 'calc((100% - 6px) / ' + count + ')';
    const apply = index => {
      const clamped = Math.max(0, Math.min(count - 1, index));
      thumb.style.transform = 'translateX(' + (clamped * 100) + '%)';
      wrap.dataset.index = String(clamped);
      wrap.dataset.key = options[clamped][0];
      for (const label of labels) label.dataset.active = label.dataset.key === options[clamped][0] ? '1' : '0';
      return options[clamped][0];
    };
    apply(Math.max(0, options.findIndex(([key]) => key === value)));
    const indexAt = clientX => {
      const rect = wrap.getBoundingClientRect();
      const ratio = (clientX - rect.left - 3) / Math.max(1, rect.width - 6);
      return Math.max(0, Math.min(count - 1, Math.floor(ratio * count)));
    };
    wrap.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const start = indexAt(event.clientX);
      apply(start);
      const move = e => apply(indexAt(e.clientX));
      const up = e => {
        document.removeEventListener('pointermove', move, true);
        document.removeEventListener('pointerup', up, true);
        const next = apply(indexAt(e.clientX));
        if (next !== value) onChange(next);
      };
      document.addEventListener('pointermove', move, true);
      document.addEventListener('pointerup', up, true);
    });
    return wrap;
  }

  function shortcutBadge(settingKey) {
    const badge = el('button', { class: 'ccc-badge', type: 'button', title: '点击重设快捷键（Esc 取消，Backspace 清除）' });
    const sync = () => {
      let value = '';
      try { value = api.settings?.get?.(settingKey) || ''; } catch { value = ''; }
      badge.textContent = formatShortcut(value) || '＋';
      badge.dataset.empty = value ? '0' : '1';
    };
    sync();
    badge.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (badge.classList.contains('recording')) return;
      cancelRecording?.();
      badge.classList.add('recording');
      const previous = badge.textContent;
      badge.textContent = '…';
      callbacks.setRecording?.(true);
      const cleanup = () => {
        window.removeEventListener('keydown', onKey, true);
        badge.classList.remove('recording');
        cancelRecording = null;
        callbacks.setRecording?.(false);
      };
      const onKey = keyEvent => {
        const key = keyEvent.key;
        if (key === 'Escape') {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          cleanup();
          badge.textContent = previous;
          return;
        }
        // A combination starts with modifier keydowns; keep listening until a
        // real key arrives, otherwise Ctrl+Alt+C would record an empty value.
        if (['Control', 'Shift', 'Alt', 'Meta', 'OS', 'ContextMenu'].includes(key)) {
          const pending = [];
          if (keyEvent.ctrlKey || keyEvent.metaKey) pending.push('Ctrl');
          if (keyEvent.altKey) pending.push('Alt');
          if (keyEvent.shiftKey) pending.push('Shift');
          badge.textContent = pending.length ? pending.join('+') + '+…' : '…';
          keyEvent.preventDefault();
          return;
        }
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        cleanup();
        if (key === 'Backspace') {
          Promise.resolve(api.settings?.set?.(settingKey, '')).then(sync).catch(() => {
            badge.textContent = previous;
            try { api.notify?.('无法设置该快捷键', 'warning'); } catch { /* ignore */ }
          });
          return;
        }
        const value = fromKeyEvent(keyEvent);
        if (!value) { badge.textContent = previous; return; }
        Promise.resolve(api.settings?.set?.(settingKey, value)).then(sync).catch(() => {
          badge.textContent = previous;
          try { api.notify?.('无法设置该快捷键', 'warning'); } catch { /* ignore */ }
        });
      };
      window.addEventListener('keydown', onKey, true);
      cancelRecording = () => { cleanup(); badge.textContent = previous; };
    });
    return { node: badge, sync };
  }

  const NAMED_CODES = {
    Backquote: 'TILDE', Minus: 'MINUS', Equal: 'EQUAL',
    BracketLeft: 'LEFTBRACKET', BracketRight: 'RIGHTBRACKET', Backslash: 'BACKSLASH',
    Semicolon: 'SEMICOLON', Quote: 'QUOTE', Comma: 'COMMA', Period: 'PERIOD', Slash: 'SLASH',
    Space: 'SPACE', Enter: 'ENTER', Escape: 'ESCAPE', Backspace: 'BACKSPACE', Tab: 'TAB',
    Delete: 'DELETE', Insert: 'INSERT', Home: 'HOME', End: 'END', PageUp: 'PAGEUP', PageDown: 'PAGEDOWN',
    ArrowLeft: 'LEFTARROW', ArrowRight: 'RIGHTARROW', ArrowUp: 'UPARROW', ArrowDown: 'DOWNARROW',
  };
  const KEY_ALIASES = {
    '[': 'LEFTBRACKET', ']': 'RIGHTBRACKET', '-': 'MINUS', ',': 'COMMA', '.': 'PERIOD',
    '/': 'SLASH', '\\': 'BACKSLASH', ';': 'SEMICOLON', "'": 'QUOTE', '`': 'TILDE', '=': 'EQUAL',
  };

  function keyFromEvent(event) {
    const code = String(event.code || '');
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
    if (/^F([1-9]|1[0-2])$/.test(code)) return code;
    if (NAMED_CODES[code]) return NAMED_CODES[code];
    const key = String(event.key || '');
    if (key.length === 1 && key !== ' ') return KEY_ALIASES[key] ?? key.toUpperCase();
    return key.toUpperCase();
  }

  function fromKeyEvent(event) {
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('CTRL');
    if (event.altKey) parts.push('ALT');
    if (event.shiftKey) parts.push('SHIFT');
    const key = keyFromEvent(event);
    if (!key || ['CONTROL', 'SHIFT', 'ALT', 'META', 'OS'].includes(key)) return '';
    parts.push(key);
    return parts.join('&');
  }

  // ── body ───────────────────────────────────────────────────────────
  function rangeRow(config, showFull = true) {
    const start = el('input', { class: 'ccc-input ccc-input-range', type: 'text', value: config.rangeStart, placeholder: '如 3:3/8' });
    const end = el('input', { class: 'ccc-input ccc-input-range', type: 'text', value: config.rangeEnd, placeholder: '如 8:0/1' });
    start.addEventListener('change', () => callbacks.setRange?.('start', start.value));
    end.addEventListener('change', () => callbacks.setRange?.('end', end.value));
    const parts = [
      el('div', { class: 'ccc-range-row' },
        el('span', { class: 'ccc-range-label', text: '开头' }), start,
        el('button', { class: 'ccc-btn ccc-btn-small', type: 'button', text: '读取起点', title: '用当前选中音符的开始拍填入开头拍。', onclick: () => callbacks.readSelection?.('start') })),
      el('div', { class: 'ccc-range-row' },
        el('span', { class: 'ccc-range-label', text: '结束' }), end,
        el('button', { class: 'ccc-btn ccc-btn-small', type: 'button', text: '读取终点', title: '用当前选中音符的结束拍填入结束拍。', onclick: () => callbacks.readSelection?.('end') })),
    ];
    if (showFull) {
      parts.push(el('button', { class: 'ccc-btn ccc-btn-wide', type: 'button', text: '复制整谱面全部数据', title: '忽略区间，把整谱全部数据（含噪域）写入剪贴板，供新项目整谱粘贴。', onclick: () => callbacks.captureFull?.() }));
    }
    return el('div', { class: 'ccc-field-stack' }, ...parts);
  }

  const HEADER_TITLES = {
    '音符': '复制该判定线的音符。', '0层': '复制该事件层的事件。', '1层': '复制该事件层的事件。',
    '2层': '复制该事件层的事件。', '3层': '复制该事件层的事件。', '特效': '复制扩展/特效轨道事件。',
  };
  const CELL_TITLES = {
    notes: '复制该判定线的音符。', l0: '复制 0 层事件。', l1: '复制 1 层事件。',
    l2: '复制 2 层事件。', l3: '复制 3 层事件。', fx: '复制特效层事件。',
  };

  function customGrid(config, lines) {
    const grid = el('div', { class: 'ccc-grid' });
    grid.append(el('div', { class: 'ccc-grid-row ccc-grid-head' },
      el('span', { class: 'ccc-grid-line', text: '线序' }),
      ...LAYER_LABELS.map(label => el('span', { class: 'ccc-grid-cell', text: label, title: HEADER_TITLES[label] }))));
    if (!lines.length) {
      grid.append(el('div', { class: 'ccc-empty', text: '当前谱面没有判定线' }));
      return grid;
    }
    for (const line of lines) {
      const choice = config.customLines?.[line.index] ?? {};
      const row = el('div', { class: 'ccc-grid-row' },
        el('span', { class: 'ccc-grid-line', text: '线 ' + (line.index + 1) + (line.name ? ' · ' + line.name : '') }));
      for (const field of LAYER_FIELDS) {
        const input = el('input', { type: 'checkbox', class: 'ccc-grid-check', title: CELL_TITLES[field] });
        input.checked = Boolean(choice[field]);
        input.addEventListener('change', () => callbacks.setCustom?.(line.index, field, input.checked));
        row.append(el('label', { class: 'ccc-grid-cell' }, input));
      }
      grid.append(row);
    }
    return grid;
  }

  function customNoiseControls(config) {
    const enabled = el('input', { type: 'checkbox', class: 'ccc-grid-check', title: '把区间内的噪域一起复制。' });
    enabled.checked = Boolean(config.customNoise?.enabled);
    enabled.addEventListener('change', () => { callbacks.setCustomNoise?.('enabled', enabled.checked); });
    const block = el('div', { class: 'ccc-field' },
      el('label', { class: 'ccc-inline-check' }, enabled, el('span', { text: '携带噪域' })));
    if (config.customNoise?.enabled) {
      for (const [key, label] of [['basic', '基础属性'], ['events', '事件属性']]) {
        const input = el('input', { type: 'checkbox', class: 'ccc-grid-check', title: key === 'basic' ? '复制噪域的坐标/层/名称/时间等初始属性。' : '复制噪域内部的事件。' });
        input.checked = Boolean(config.customNoise?.[key]);
        input.addEventListener('change', () => callbacks.setCustomNoise?.(key, input.checked));
        block.append(el('label', { class: 'ccc-inline-check' }, input, el('span', { text: label })));
      }
    }
    return block;
  }

  function modeOptions(config, lines) {
    if (config.mode === 'sync') {
      return el('div', { class: 'ccc-field-stack' },
        toggleRow('同步其它事件层（1–3 + 特效）', config.syncLayers, value => callbacks.setConfig?.('syncLayers', value), '默认只同步当前事件层；勾选后连 1–3 层与特效层一起复制。'),
        el('p', { class: 'ccc-hint', text: '默认只同步当前事件层；勾选后连 1–3 层与特效层一起复制。' }));
    }
    if (config.mode === 'noise') {
      const hint = config.noiseDepth === 'events'
        ? '只复制事件；一次仅支持单个噪域，可粘贴到同名或其它噪域。'
        : config.noiseDepth === 'basic'
          ? '只复制坐标、所属层、名称、时间、是否反转，不含事件。'
          : '复制噪域本身和它的全部事件。';
      return el('div', { class: 'ccc-field-stack' },
        el('div', { class: 'ccc-field' }, el('span', { text: '噪域深度' }),
          segment(NOISE_OPTIONS, config.noiseDepth, value => callbacks.setConfig?.('noiseDepth', value))),
        el('p', { class: 'ccc-hint', text: hint }));
    }
    if (config.mode === 'line') {
      const select = el('select', { class: 'ccc-select', title: '选择要复制的判定线；显示为 名称[ID LineN]。' });
      select.append(el('option', { value: '', text: '当前编辑线' }));
      for (const line of lines) {
        select.append(el('option', { value: String(line.index), text: (line.name || '未命名') + '[ID Line' + (line.index + 1) + ']' }));
      }
      select.value = config.lineIndex === null ? '' : String(config.lineIndex);
      select.addEventListener('change', () => callbacks.setLine?.(select.value === '' ? null : Number(select.value)));
      return el('div', { class: 'ccc-field-stack' },
        el('div', { class: 'ccc-field' }, el('span', { text: '复制线' }), select),
        el('p', { class: 'ccc-hint', text: '默认当前编辑线；下拉按 名称[ID LineN] 选择其它线。粘贴时会把目标线整体替换（含命名与属性）。' }));
    }
    if (config.mode === 'chart') {
      return el('div', { class: 'ccc-field-stack' },
        el('span', { text: '区间' }),
        rangeRow(config),
        el('p', { class: 'ccc-hint', text: '支持 3:3/8 或小数；「读取起点/终点」用当前选中音符自动填入。单次使用；不支持本谱面内复制。' }),
        el('p', { class: 'ccc-hint', text: '「复制整谱面全部数据」忽略区间，整谱全量（含噪域）写入剪贴板。' }));
    }
    if (config.mode === 'custom') {
      return el('div', { class: 'ccc-field-stack' },
        el('span', { text: '区间' }),
        rangeRow(config, false),
        el('p', { class: 'ccc-hint', text: '支持 3:3/8 或小数；「读取起点/终点」用当前选中音符自动填入。' }),
        customGrid(config, lines),
        el('p', { class: 'ccc-hint', text: '只复制勾选的行/列内容；默认全不勾选。' }),
        customNoiseControls(config),
        el('p', { class: 'ccc-hint', text: '勾选「携带噪域」后可选择基础属性 / 事件属性（默认都勾）。单次使用；不支持本谱面内复制。' }));
    }
    return null;
  }

  function buildHistory(state) {
    const list = el('div', { class: 'ccc-list' });
    const entries = state.history.entries ?? [];
    if (!entries.length) {
      list.append(el('div', { class: 'ccc-empty', text: '暂无记录：复制后自动进入历史传入。' }));
      return list;
    }
    for (const entry of entries) {
      const stats = entry.stats ?? entry.payload?.stats ?? {};
      const rawBeat = entry.payload?.anchorBeat;
      const beat = typeof rawBeat === 'number' && Number.isFinite(rawBeat) ? rawBeat.toFixed(3) : '?';
      const title = typeof entry.source === 'string' && entry.source ? entry.source : '未命名';
      list.append(el('div', { class: 'ccc-entry' },
        el('div', { class: 'ccc-entry-main' },
          el('span', { class: 'ccc-entry-title', text: title }),
          el('span', { class: 'ccc-entry-sub', text: statText(stats) }),
          el('span', { class: 'ccc-entry-sub', text: '最早节拍 ' + beat }),
          el('span', { class: 'ccc-entry-sub', text: formatTime(entry.created) })),
        el('div', { class: 'ccc-entry-actions' },
          el('button', { class: 'ccc-btn ccc-btn-small', type: 'button', text: '预览', title: '载入到当前谱面预览，不写入谱面。', onclick: () => callbacks.previewEntry?.(entry) }),
          el('button', { class: 'ccc-btn ccc-btn-small', type: 'button', text: '定位', title: '只把时间轴滚到该条目的最早节拍，不载入预览。', onclick: () => callbacks.locateEntry?.(entry) }),
          el('button', { class: 'ccc-btn ccc-btn-small ccc-btn-primary', type: 'button', text: '粘贴', title: '用该条目执行一次粘贴（等同 Ctrl+V）。', onclick: () => callbacks.pasteEntry?.(entry) }),
          el('button', { class: 'ccc-btn ccc-btn-small', type: 'button', text: '删除', title: '从历史传入中移除该条目。', onclick: () => callbacks.deleteEntry?.(entry) }))));
    }
    return list;
  }

  function buildDiagnostics(state) {
    const rows = Object.entries(state.diagnostics ?? {}).map(([key, value]) =>
      el('div', { class: 'ccc-diag-row' }, el('span', { class: 'ccc-diag-key', text: key }), el('span', { class: 'ccc-diag-value', text: String(value) })));
    const button = (text, onclick, title) => el('button', { class: 'ccc-btn ccc-btn-diag', type: 'button', text, title, onclick });
    return el('div', { class: 'ccc-section' },
      el('div', { class: 'ccc-section-title', text: '诊断' }),
      el('p', { class: 'ccc-hint', text: '环境与状态信息。' }),
      el('div', { class: 'ccc-diag' }, ...rows),
      el('div', { class: 'ccc-diag-actions' },
        button('恢复默认窗口大小', () => resetSize(), '把面板恢复到默认大小并靠右摆放。'),
        button('重置当前模式配置', () => callbacks.resetCurrentMode?.(), '只重置当前模式的参数（不影响其它模式）。'),
        button('重置所有模式为默认配置', () => callbacks.resetAllModes?.(), '重置所有模式的参数；总开关与历史不受影响。'),
        button('输出到控制台', () => callbacks.diagnose?.(), '把诊断信息打印到 F12 控制台。')));
  }

  function buildAbout() {
    return el('div', { class: 'ccc-section' },
      el('div', { class: 'ccc-section-title', text: '关于' }),
      el('div', { class: 'ccc-about-grid' },
        el('span', { class: 'ccc-about-label', text: '作者' }),
        el('span', { class: 'ccc-about-value', text: '一只仰望星空的小狼' }),
        el('span', { class: 'ccc-about-label', text: 'GitHub' }),
        el('a', {
          class: 'ccc-about-value',
          href: 'https://github.com/AWolfLUTS/RPENmod-Cross-project-copying',
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'github.com/AWolfLUTS/RPENmod-Cross-project-copying',
        }),
        el('span', { class: 'ccc-about-label', text: '版本' }),
        el('span', { class: 'ccc-about-value', text: 'v' + (api.manifest?.version ?? '—') })),
      el('div', { class: 'ccc-reset-row' },
        el('button', { class: 'ccc-add', type: 'button', text: '重看新手教程', onclick: () => callbacks.tutorial?.() })));
  }

  function buildBody() {
    const state = getState();
    const config = state.config;
    const lines = state.lines ?? [];
    const badge = shortcutBadge('panel-key');
    const clearButton = el('button', { class: 'ccc-btn ccc-btn-small', type: 'button', text: '清空历史', title: '清空全部历史传入记录（不影响当前剪贴板）。', onclick: () => callbacks.clearHistory?.() });
    return el('div', { class: 'ccc-inner' },
      toggleRow('总开关（默认接管 Ctrl+C / Ctrl+V）', config.enabled, value => callbacks.setConfig?.('enabled', value), '打开后接管 Ctrl+C / Ctrl+V；关闭则完全使用原生。'),
      el('div', { class: 'ccc-field' }, el('span', { text: '面板快捷键' }), badge.node),
      section('模式',
        el('p', { class: 'ccc-hint', text: '选择复制方式；切换后下方显示对应参数。' }),
        el('div', { class: 'ccc-field' }, segment(MODE_OPTIONS, config.mode, value => callbacks.setConfig?.('mode', value))),
        el('p', { class: 'ccc-hint', text: MODE_HINTS[config.mode] ?? '' }),
        el('button', { class: 'ccc-btn ccc-btn-primary ccc-btn-wide', type: 'button', text: '我已选好，立即复制', title: '按当前模式执行一次复制（等同 Ctrl+C）。', onclick: () => callbacks.capture?.() })),
      modeOptions(config, lines) ? section('模式参数', el('p', { class: 'ccc-hint', text: '当前模式的选项。' }), modeOptions(config, lines)) : null,
      sectionHead('历史传入', clearButton,
        el('p', { class: 'ccc-hint', text: '最近复制的片段（最多 20 条）；可预览、定位、粘贴或删除。' }),
        buildHistory(state),
        el('p', { class: 'ccc-hint', text: '不同模组版本之间的剪贴板传递原则上可以通用，但建议将双端模组更新至同一版本进行使用。' })),
      buildDiagnostics(state),
      buildAbout());
  }

  function updateStatus(state) {
    const { config, previewLoaded, previewSummary } = state;
    if (!config.enabled) status.textContent = '未启用（需打开总开关）';
    else if (previewLoaded) status.textContent = '待落定：' + previewSummary + '（再按一次 Ctrl+V 落定，Esc 取消）';
    else status.textContent = '就绪（Ctrl+C 复制 / Ctrl+V 粘贴）';
  }

  function refresh() {
    cancelRecording?.();
    const state = getState();
    const scrollTop = contentHost.scrollTop;
    contentHost.replaceChildren(buildBody());
    contentHost.scrollTop = scrollTop;
    updateStatus(state);
  }

  function show() {
    panel.hidden = false;
    if (!panel.style.left) {
      panel.style.left = 'calc(100vw - ' + (MIN_WIDTH + 12) + 'px)';
      panel.style.top = '70px';
    }
    refresh();
    clampPanel();
  }
  function hide() { cancelRecording?.(); panel.hidden = true; }
  function toggle() { if (panel.hidden) show(); else hide(); }

  close.addEventListener('click', () => hide());

  // Entry button cloned into the chart-tools grid.
  function createEntry() {
    const host = document.querySelector('#spatial-tool') ?? document.querySelector('#multi-line-tool');
    if (host && host.parentElement) {
      const button = document.createElement('button');
      button.type = 'button';
      if (host.className) button.className = host.className;
      button.dataset.modInteractive = 'true';
      button.title = '跨谱面剪贴板（历史传入 / 复制模式）';
      const label = document.createElement('span');
      label.textContent = '跨谱剪贴板';
      button.append(label);
      button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); toggle(); });
      host.parentElement.insertBefore(button, host.nextSibling);
      return button;
    }
    const button = el('button', { type: 'button', class: 'ccc-toolbar-button', 'data-mod-interactive': 'true', text: '跨谱' });
    button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); toggle(); });
    const toolbar = document.querySelector('.editor-toolbar');
    if (toolbar) api.mount(button, toolbar);
    else { button.classList.add('ccc-fab'); api.mount(button); }
    return button;
  }

  entry = createEntry();
  api.mount(panel);
  refresh();

  return {
    show, hide, toggle, refresh,
    get hidden() { return panel.hidden; },
    dispose() {
      cancelRecording?.();
      try { panel.remove(); } catch { /* ignore */ }
      try { entry?.remove(); } catch { /* ignore */ }
    },
  };
}
