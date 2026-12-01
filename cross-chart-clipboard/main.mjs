// Cross Chart Clipboard — takeover of Ctrl+C / Ctrl+V.
// Native behaviour is untouched while the switch is off. Six modes:
// default / sync / noise / line / chart / custom.
import { loadState, saveState, pushHistory, removeHistory, clearHistory } from './state.mjs';
import { capturePayload } from './capture.mjs';
import { commitPayload } from './paste.mjs';
import { encode, decode, hashPayload, normalizeMode, validatePayload, EVENT_TYPES, NOISE_TRACKS } from './payload.mjs';
import { readText, writeClipboard } from './transport.mjs';
import { fill as fillPreview, restore as restorePreview } from './preview.mjs';
import { locateAnchor, navigateFor } from './navigate.mjs';
import { selectedNoteEntries } from './events.mjs';
import { safeBeatValue, toBeatText } from './beat.mjs';
import { createPanel } from './panel.mjs';
import { confirmDialog, linePasteDialog, parseBeatText, closeAllDialogs, hasOpenDialogs } from './dialogs.mjs';
import { showTutorial } from './tutorial.mjs';

// Exact copy of RPEN's keyboard.isTextEntry.
function isTextEntry(target) {
  if (target?.isContentEditable || target?.closest?.('textarea,[contenteditable="true"],[role="textbox"]')) return true;
  const input = target?.closest?.('input');
  return Boolean(input && !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'color'].includes(input.type));
}

function formatBeat(value) {
  return Number.isFinite(value) ? Number(value).toFixed(3) : '?';
}

const MODE_LABELS = { default: '默认', sync: '同步', noise: '噪域', line: '整线', chart: '整谱', custom: '自定义' };
function modeLabel(mode) { return MODE_LABELS[mode] ?? mode; }

function summarize(payload) {
  const stats = payload?.stats && typeof payload.stats === 'object' ? payload.stats : {};
  const count = key => {
    let value = 0;
    try { value = Number(stats[key]); } catch { value = 0; }
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  };
  const parts = [];
  if (payload?.mode === 'line') parts.push('整线');
  if (payload?.mode === 'chart') parts.push('整谱' + (Array.isArray(payload.range) ? ' [' + formatBeat(payload.range[0]) + ', ' + formatBeat(payload.range[1]) + ')' : ''));
  if (payload?.mode === 'custom') parts.push('自定义' + (Array.isArray(payload.range) ? ' [' + formatBeat(payload.range[0]) + ', ' + formatBeat(payload.range[1]) + ')' : ''));
  if (count('notes')) parts.push(count('notes') + ' 音符');
  if (count('events')) parts.push(count('events') + ' 事件');
  if (count('noise')) parts.push(count('noise') + ' 噪域');
  if (count('noiseEvents')) parts.push(count('noiseEvents') + ' 噪域事件');
  if (count('globalEvents')) parts.push(count('globalEvents') + ' 全局事件');
  return parts.join(' · ') || '空';
}

// Span of the current note selection, used to fill the chart/custom range.
function readSelectionSpan(session) {
  const entries = selectedNoteEntries(session);
  if (!entries.length) return null;
  let low = Infinity;
  let high = -Infinity;
  for (const entry of entries) {
    const start = safeBeatValue(entry.note.startTime);
    const end = safeBeatValue(entry.note.type === 2 ? entry.note.endTime : entry.note.startTime);
    if (Number.isFinite(start)) low = Math.min(low, start);
    if (Number.isFinite(end)) high = Math.max(high, end);
  }
  if (!Number.isFinite(low)) return null;
  return { start: low, end: Number.isFinite(high) && high > low ? high : low + 1 };
}

function makeChartId() {
  try { return crypto.randomUUID(); }
  catch { return 'chart-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
}

export async function activate(api) {
  const state = loadState(api);
  const config = state.config;

  try { api.style(api.package.text('style.css')); }
  catch (error) { api.log?.('[cross-chart-clipboard] 样式加载失败', error); }

  let disposed = false;
  const disposers = [];
  const track = disposable => { if (typeof disposable === 'function') disposers.push(disposable); return disposable; };
  const persist = () => saveState(api, state);
  const log = (...args) => { try { api.log?.('[cross-chart-clipboard]', ...args); } catch { /* ignore */ } };
  const toast = (message, level = 'success') => { try { api.notify?.(message, level); } catch { /* ignore */ } };

  let previewPayload = null;
  let previewSignature = null;
  let lastSession = api.editor.session ?? null;
  let rememberedSignature = null;
  let chartId = makeChartId();
  let recordingShortcut = false;

  function setEnabled(value) {
    if (!value) clearPreview(true);
    config.enabled = value;
    persist();
    panel.refresh();
    toast(value ? '跨谱剪贴板已启用（接管 Ctrl+C / Ctrl+V）' : '跨谱剪贴板已停用', 'warning');
  }

  const panel = createPanel(api, () => {
    const chart = api.editor.session?.chart;
    const lines = (chart?.judgeLineList ?? []).map((line, index) => ({ index, name: line.Name ?? '' }));
    return {
      config,
      history: state.history,
      lines,
      previewLoaded: Boolean(previewPayload),
      previewSummary: previewPayload ? summarize(previewPayload) : '',
      diagnostics: buildDiagnostics(),
    };
  }, {
    setConfig(key, value) {
      if (key === 'enabled') { setEnabled(Boolean(value)); return; }
      config[key] = value;
      persist();
      panel.refresh();
    },
    setLine(index) { config.lineIndex = Number.isInteger(index) ? index : null; persist(); },
    setRange(which, value) { config[which === 'start' ? 'rangeStart' : 'rangeEnd'] = String(value ?? ''); persist(); },
    setCustom(lineIndex, field, value) {
      if (!Number.isInteger(lineIndex) || lineIndex < 0) return;
      const current = config.customLines[lineIndex] ?? { notes: false, l0: false, l1: false, l2: false, l3: false, fx: false };
      config.customLines[lineIndex] = { ...current, [field]: Boolean(value) };
      persist();
    },
    setCustomNoise(key, value) {
      config.customNoise[key] = Boolean(value);
      persist();
      panel.refresh();
    },
    readSelection(which) {
      const span = readSelectionSpan(api.editor.session);
      if (!span) { toast('当前没有可用的音符选区', 'warning'); return; }
      const isEnd = which === 'end';
      const value = toBeatText(isEnd ? span.end : span.start);
      config[isEnd ? 'rangeEnd' : 'rangeStart'] = value;
      persist();
      panel.refresh();
      toast('已填入' + (isEnd ? '结束拍' : '开头拍') + '：' + value, 'success');
    },
    setRecording(value) { recordingShortcut = Boolean(value); },
    captureFull() { void captureFull(); },
    resetCurrentMode() { resetMode(false); },
    resetAllModes() { resetMode(true); },
    capture() { void captureNow(); },
    previewEntry(entry) { void previewFromEntry(entry); },
    pasteEntry(entry) { void pasteFromEntry(entry); },
    locateEntry(entry) {
      const beat = Number(entry?.payload?.anchorBeat);
      if (!Number.isFinite(beat)) { toast('该记录缺少定位拍', 'warning'); return; }
      try { locateAnchor(api, beat); }
      catch (error) { log('定位失败', error); }
      toast('已定位到最早节拍 ' + formatBeat(beat), 'success');
    },
    deleteEntry(entry) { removeHistory(state, entry.id); persist(); panel.refresh(); },
    clearHistory() { clearHistory(state); persist(); panel.refresh(); },
    diagnose() { log('诊断', buildDiagnostics()); toast('诊断已输出到控制台（F12）', 'success'); },
    tutorial() { showTutorial(api); },
  });
  track(() => panel.dispose());

  // First install: show the tutorial once, independent of the master switch.
  if (!config.tutorialSeen) {
    config.tutorialSeen = true;
    persist();
    showTutorial(api);
  }

  function buildDiagnostics() {
    let clipboard = '-';
    try { clipboard = (navigator.clipboard?.readText ? '读' : '-') + ' / ' + (navigator.clipboard?.writeText ? '写' : '-'); }
    catch { clipboard = '不可用'; }
    return {
      '版本': (api.manifest?.id ?? '?') + '@' + (api.manifest?.version ?? '?'),
      '状态': config.enabled ? '已启用' : '未启用',
      '模式': modeLabel(config.mode),
      '系统剪贴板': clipboard,
    };
  }

  function applyPreview(payload, navigate, record = false) {
    if (record && payload && !['line', 'chart', 'custom'].includes(payload.mode)) {
      const entry = pushHistory(state, payload, payload.source?.chartName || '外来片段');
      if (entry) persist();
    }
    previewPayload = payload;
    previewSignature = hashPayload(payload);
    if (navigate) {
      try { navigateFor(api, payload); }
      catch (error) { log('导航失败', error); }
    }
    fillPreview(api, payload);
    rememberInAppHistory();
    panel.refresh();
  }

  function safeValidate(payload) {
    try { return validatePayload(payload); }
    catch { return { ok: false, error: '格式无效' }; }
  }

  function clearPreview(silent = true) {
    if (!previewPayload) return;
    previewPayload = null;
    previewSignature = null;
    rememberedSignature = null;
    try { restorePreview(api); } catch { /* ignore */ }
    panel.refresh();
    if (!silent) toast('已取消预览', 'warning');
  }

  function cancelPreview() {
    clearPreview(false);
  }

  function rememberInAppHistory() {
    const history = api.editor.clipboardHistory;
    if (!history || typeof history.remember !== 'function') return;
    if (rememberedSignature === previewSignature) return;
    rememberedSignature = previewSignature;
    try { history.remember(api.editor.session); }
    catch (error) { log('写入自带剪贴板失败', error); }
  }

  // Mirror the incoming mode so the panel matches the fragment.
  function syncModeWithPayload(payload) {
    const next = normalizeMode(payload?.mode);
    if (next === config.mode) return;
    config.mode = next;
    config.syncLayers = Boolean(payload.syncLayers);
    config.noiseDepth = payload.noiseDepth ?? config.noiseDepth;
    if (Number.isInteger(payload.lineIndex)) config.lineIndex = payload.lineIndex;
    if (Array.isArray(payload.range) && Number.isFinite(payload.range[0]) && Number.isFinite(payload.range[1])) {
      config.rangeStart = String(Number(payload.range[0].toFixed(3)));
      config.rangeEnd = String(Number(payload.range[1].toFixed(3)));
    }
    if (payload.customSelection && typeof payload.customSelection === 'object') config.customLines = normalizeCustomSelection(payload.customSelection);
    if (payload.customNoise && typeof payload.customNoise === 'object') {
      config.customNoise = { enabled: Boolean(payload.customNoise.enabled), basic: Boolean(payload.customNoise.basic), events: Boolean(payload.customNoise.events) };
    }
    persist();
    panel.refresh();
    toast('该类型为其它模式，已自动切换到【' + modeLabel(next) + '】模式', 'warning');
  }

  function normalizeCustomSelection(raw) {
    const result = {};
    for (const [key, value] of Object.entries(raw)) {
      const index = Number(key);
      if (!Number.isInteger(index) || index < 0) continue;
      result[index] = {
        notes: Boolean(value?.notes), l0: Boolean(value?.l0), l1: Boolean(value?.l1),
        l2: Boolean(value?.l2), l3: Boolean(value?.l3), fx: Boolean(value?.fx),
      };
    }
    return result;
  }

  function readRange() {
    const start = parseBeatText(config.rangeStart);
    const end = parseBeatText(config.rangeEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
    return [start, end];
  }

  async function captureNow() {
    if (disposed) return;
    if (hasOpenDialogs()) { toast('请先处理当前窗口', 'warning'); return; }
    if (!config.enabled) { toast('请先打开总开关', 'warning'); return; }
    if (!api.editor.session?.chart) { toast('当前没有打开的谱面', 'warning'); return; }
    const mode = config.mode;
    const options = { chartId };
    if (mode === 'chart' || mode === 'custom') {
      const range = readRange();
      if (!range) { toast('请先在面板填写有效的起止拍（可用「读取选区」）', 'warning'); return; }
      options.range = range;
    }
    try {
      const result = capturePayload(api, config, options);
      if (result?.gate) {
        const kind = result.gate.attempted === 'noise' ? '噪域' : '音符/事件';
        toast('当前模式【' + modeLabel(mode) + '】不是复制' + kind + '的模式，请切换到【' + modeLabel(result.gate.requiredMode) + '】模式再使用', 'error');
        return;
      }
      if (result?.error) { toast('复制失败：' + result.error, 'warning'); return; }
      if (result.warning) toast(result.warning, 'warning');
      const payload = result.payload;
      const written = await writeClipboard(encode(payload));
      if (result.transient) {
        toast('已准备片段（' + summarize(payload) + '），请在另一端粘贴（单次使用）', 'success');
        if (!written) toast('写入系统剪贴板失败', 'warning');
        return;
      }
      const entry = pushHistory(state, payload, payload.source?.chartName);
      if (!entry) { toast('复制内容过大，未写入历史', 'warning'); return; }
      persist();
      rememberedSignature = null;
      applyPreview(payload, false);
      if (!written) toast('已记入历史传入，但写入系统剪贴板失败（对端可能读不到）', 'warning');
      else toast('已复制（' + summarize(payload) + '）', 'success');
    } catch (error) {
      log('复制失败', error);
      toast('复制失败：' + (error?.message ?? error), 'error');
    }
  }

  async function previewFromEntry(entry) {
    if (disposed) return;
    const payload = entry?.payload;
    if (!payload) { toast('该记录没有有效片段', 'warning'); return; }
    if (!config.enabled) { toast('请先打开总开关', 'warning'); return; }
    if (hasOpenDialogs()) { toast('请先处理当前窗口', 'warning'); return; }
    const check = safeValidate(payload);
    if (!check.ok) { toast('片段格式无效：' + check.error, 'warning'); return; }
    syncModeWithPayload(payload);
    applyPreview(payload, true);
    toast('已载入新的数据，请确认粘贴位置', 'success');
  }

  async function pasteFromEntry(entry) {
    if (disposed) return;
    const payload = entry?.payload;
    if (!payload) { toast('该记录没有有效片段', 'warning'); return; }
    if (!config.enabled) { toast('请先打开总开关', 'warning'); return; }
    if (hasOpenDialogs()) { toast('请先处理当前窗口', 'warning'); return; }
    const check = safeValidate(payload);
    if (!check.ok) { toast('片段格式无效：' + check.error, 'warning'); return; }
    syncModeWithPayload(payload);
    if (payload.mode === 'line') { await handleLinePaste(payload); return; }
    if (payload.mode === 'chart' || payload.mode === 'custom') { await handleOverwritePaste(payload); return; }
    previewPayload = payload;
    previewSignature = hashPayload(payload);
    fillPreview(api, payload);
    await commitLoaded(payload);
  }

  async function pasteStep() {
    if (disposed || !config.enabled) return;
    if (hasOpenDialogs()) { toast('请先处理当前窗口', 'warning'); return; }
    const session = api.editor.session;
    if (!session?.chart) return;
    if (previewPayload && session.clipboardVisible === false) {
      previewPayload = null;
      previewSignature = null;
    }

    let payload = null;
    let reason = '';
    const read = await readText();
    if (read.text && read.text.length > 16 * 1024 * 1024) {
      toast('片段过大，已拒绝', 'warning');
      return;
    }
    if (read.text) {
      try {
        const decoded = decode(read.text);
        if (decoded) {
          const check = validatePayload(decoded);
          if (check.ok) payload = decoded;
          else reason = '片段格式无效：' + check.error;
        } else {
          reason = '系统剪贴板不是跨谱片段';
        }
      } catch {
        reason = '片段格式无效或已损坏';
      }
    } else {
      reason = read.error === 'permission' ? '读取系统剪贴板被拒绝' : '系统剪贴板为空';
    }

    if (!payload) {
      if (previewPayload) {
        toast(reason + '，已落定当前预览', 'warning');
        await commitLoaded(previewPayload);
        return;
      }
      const entry = state.history.entries[0];
      if (entry?.payload && safeValidate(entry.payload).ok) {
        payload = entry.payload;
        toast(reason + '，已改用历史传入最近一条', 'warning');
      } else {
        toast(reason + '，且本机没有历史传入记录', 'warning');
        return;
      }
    }

    if (previewPayload && previewSignature === hashPayload(payload)) {
      await commitLoaded(payload);
      return;
    }
    syncModeWithPayload(payload);
    if (payload.mode === 'line') { await handleLinePaste(payload); return; }
    if (payload.mode === 'chart' || payload.mode === 'custom') { await handleOverwritePaste(payload); return; }
    applyPreview(payload, true, true);
    toast('已载入新的数据，请确认粘贴位置', 'success');
  }

  async function handleLinePaste(payload) {
    const lines = api.editor.session.chart.judgeLineList ?? [];
    const choice = await linePasteDialog(api, {
      lineIndex: Number.isInteger(payload.lineIndex) ? payload.lineIndex : 0,
      lineCount: lines.length,
      labels: lines.map(line => line.Name ?? ''),
    });
    if (!choice) { toast('已取消粘贴', 'warning'); return; }
    const target = choice.action === 'new' ? { type: 'new' } : { type: 'replace', lineIndex: choice.lineIndex };
    const name = payload.lineProperties?.Name ?? '未命名';
    const label = index => name + '[ID Line' + (index + 1) + ']';
    const message = target.type === 'new'
      ? '将在末尾新建一根判定线（' + label(lines.length) + '）并粘贴整线数据，确认？'
      : '将用片段整体替换 ' + label(target.lineIndex) + '（含命名与全部属性），确认？';
    const confirmed = await confirmDialog(api, {
      title: '再次确认',
      message,
      confirmText: '确认',
      danger: true,
      confirmTitle: target.type === 'new' ? '在末尾新建判定线并粘贴。' : '替换该线（含命名与属性）。',
      cancelTitle: '不修改谱面。',
    });
    if (!confirmed) { toast('已取消粘贴', 'warning'); return; }
    const committed = await commitLoaded(payload, target);
    if (committed) await releaseTransient(encode(payload));
  }

  async function handleOverwritePaste(payload) {
    const sameChart = payload.source?.chartId && payload.source.chartId === chartId;
    if (sameChart) {
      toast('该模式不支持本谱面内复制粘贴', 'error');
      await releaseTransient(encode(payload));
      return;
    }
    const range = Array.isArray(payload.range) ? '[' + formatBeat(payload.range[0]) + ', ' + formatBeat(payload.range[1]) + ')' : '';
    const label = payload.mode === 'chart' ? '整谱' : '自定义';
    const confirmed = await confirmDialog(api, {
      title: label + '覆盖确认',
      message: '将清空区间 ' + range + ' 内的目标内容并覆盖，确认？',
      confirmText: '确认覆盖',
      danger: true,
      confirmTitle: '清空区间内目标内容后写入片段。',
      cancelTitle: '不修改谱面。',
    });
    if (!confirmed) { toast('已取消粘贴', 'warning'); return; }
    const committed = await commitLoaded(payload);
    if (committed) await releaseTransient(encode(payload));
  }

  async function releaseTransient(expected) {
    previewPayload = null;
    previewSignature = null;
    try { restorePreview(api); } catch { /* ignore */ }
    // Clear only when the clipboard still holds this fragment; never wipe
    // unrelated content the user copied while a dialog was open.
    try {
      const current = await readText();
      if (!current?.error && typeof current?.text === 'string' && current.text === expected) {
        await writeClipboard('');
      }
    } catch { /* ignore */ }
    panel.refresh();
  }

  async function commitLoaded(payload, target) {
    try {
      const result = commitPayload(api, payload, target);
      if (result?.error) { toast(result.error, 'warning'); return false; }
      const counts = result.counts ?? {};
      const parts = [(counts.notes ?? 0) + ' 音符'];
      if (counts.events) parts.push(counts.events + ' 事件');
      if (counts.noise) parts.push(counts.noise + ' 噪域');
      if (counts.noiseEvents) parts.push(counts.noiseEvents + ' 噪域事件');
      if (counts.globalEvents) parts.push(counts.globalEvents + ' 全局事件');
      if (counts.skippedPaint) log('跳过 paintEvents：' + counts.skippedPaint);
      if (counts.skippedInvalid) log('跳过非法层/线数据：' + counts.skippedInvalid);
      toast('已粘贴：' + parts.join(' / '), 'success');
      panel.refresh();
      return true;
    } catch (error) {
      log('粘贴失败', error);
      toast('粘贴失败：' + (error?.message ?? error), 'error');
      return false;
    }
  }

  // End beat of the whole chart (used by "复制整谱面全部数据").
  function chartSpanEnd(chart) {
    let end = 0;
    const grow = value => { if (Number.isFinite(value)) end = Math.max(end, value); };
    for (const line of chart?.judgeLineList ?? []) {
      for (const note of line.notes ?? []) grow(safeBeatValue(note.endTime));
      for (const bucket of line.eventLayers ?? []) {
        for (const type of EVENT_TYPES) for (const event of bucket?.[type] ?? []) grow(safeBeatValue(event.endTime));
      }
      for (const list of Object.values(line.extended ?? {})) {
        if (!Array.isArray(list)) continue;
        for (const event of list) grow(safeBeatValue(event.endTime));
      }
    }
    for (const area of chart?.blockAreaList ?? []) {
      grow(safeBeatValue(area.disappearTime));
      for (const type of NOISE_TRACKS) for (const event of area?.[type] ?? []) grow(safeBeatValue(event.endTime));
    }
    for (const type of Object.values(chart?.globalEvents?.types ?? {})) {
      for (const column of Object.values(type.columns ?? {})) for (const event of column.events ?? []) grow(safeBeatValue(event.endTime));
    }
    return end > 0 ? end : 1;
  }

  async function captureFull() {
    if (!config.enabled) { toast('请先打开总开关', 'warning'); return; }
    const session = api.editor.session;
    if (!session?.chart) { toast('当前没有打开的谱面', 'warning'); return; }
    if (config.mode !== 'chart') { toast('仅整谱模式支持整谱复制', 'warning'); return; }
    try {
      const result = capturePayload(api, config, { chartId, range: [0, chartSpanEnd(session.chart) + 1 / 19200] });
      if (result?.error) { toast('复制失败：' + result.error, 'warning'); return; }
      const payload = result.payload;
      const written = await writeClipboard(encode(payload));
      toast('已复制整谱面数据（' + summarize(payload) + '），可在新项目粘贴（单次使用）', 'success');
      if (!written) toast('写入系统剪贴板失败', 'warning');
    } catch (error) {
      log('整谱复制失败', error);
      toast('整谱复制失败：' + (error?.message ?? error), 'error');
    }
  }

  function resetMode(all) {
    const defaults = {
      syncLayers: false,
      noiseDepth: 'full',
      lineIndex: null,
      rangeStart: '',
      rangeEnd: '',
      customLines: {},
      customNoise: { enabled: false, basic: true, events: true },
    };
    if (all) Object.assign(config, defaults);
    else if (config.mode === 'sync') config.syncLayers = false;
    else if (config.mode === 'noise') config.noiseDepth = 'full';
    else if (config.mode === 'line') config.lineIndex = null;
    else if (config.mode === 'chart') { config.rangeStart = ''; config.rangeEnd = ''; }
    else if (config.mode === 'custom') {
      config.rangeStart = '';
      config.rangeEnd = '';
      config.customLines = {};
      config.customNoise = { enabled: false, basic: true, events: true };
    }
    persist();
    panel.refresh();
    toast(all ? '已重置所有模式配置' : '已重置当前模式配置', 'success');
  }

  const commands = [
    { id: 'toggle', title: '启用/停用跨谱面剪贴板', setting: 'toggle-key', run() { setEnabled(!config.enabled); } },
    { id: 'panel', title: '打开跨谱历史面板', setting: 'panel-key', run() { panel.toggle(); } },
    { id: 'capture', title: '立即复制', run() { return captureNow(); } },
    { id: 'tutorial', title: '重看新手教程', run() { showTutorial(api); } },
  ];
  for (const command of commands) {
    try { track(api.commands.register(command)); }
    catch (error) { api.log?.('[cross-chart-clipboard] 命令注册失败 ' + command.id, error); }
  }

  // The takeover. Never sets handled when disabled, so native copy/paste runs.
  track(api.hook('input:before', payload => {
    const event = payload?.event;
    if (!event || event.type !== 'keydown') return;
    if (event.repeat || event.isComposing || event.keyCode === 229) return;
    // While the panel records a shortcut, let the badge's own listener see the
    // event (prevent the browser default, but do not stop propagation).
    if (recordingShortcut) { event.preventDefault?.(); return; }
    if (String(event.key ?? '').toLowerCase() === 'escape') {
      if (previewPayload && config.enabled && !isTextEntry(event.target)
        && !hasOpenDialogs() && !document.querySelector('dialog[open]')
        && !document.querySelector('.ccc-tutorial-overlay')) {
        payload.handled = true;
        queueMicrotask(cancelPreview);
      }
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
    if (isTextEntry(event.target)) return;
    if (!config.enabled) return;
    if (!api.editor.hasDocument || api.editor.home) return;
    const session = api.editor.session;
    if (!session?.chart) return;
    if (session.largeDocument) return;
    try { if (document.querySelector('dialog[open]')) return; } catch { /* ignore */ }
    try { if (api.editor.globalEvents?.active) return; } catch { /* ignore */ }
    try { if (api.editor.guideTool?.selected) return; } catch { /* ignore */ }
    const key = String(event.key ?? '').toLowerCase();
    if (key === 'c') {
      payload.handled = true;
      queueMicrotask(() => { void captureNow(); });
    } else if (key === 'v') {
      payload.handled = true;
      queueMicrotask(() => { void pasteStep(); });
    }
  }));

  track(api.on?.('editor:chart', detail => {
    const session = detail?.session ?? api.editor.session;
    if (session !== lastSession) {
      try { restorePreview(api); } catch { /* ignore */ }
      previewPayload = null;
      previewSignature = null;
      rememberedSignature = null;
      chartId = makeChartId();
      lastSession = session;
    }
    if (!panel.hidden) panel.refresh();
  }));

  try { track(api.settings.onChange?.(() => panel.refresh())); }
  catch (error) { api.log?.('[cross-chart-clipboard] 设置监听失败', error); }

  return () => {
    disposed = true;
    try { closeAllDialogs(); } catch { /* ignore */ }
    try { restorePreview(api); } catch { /* ignore */ }
    for (let index = disposers.length - 1; index >= 0; index--) {
      try { disposers[index]?.(); } catch { /* ignore */ }
    }
  };
}
