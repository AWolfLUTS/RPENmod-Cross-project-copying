// Modal dialogs: confirm, whole-line paste choice. Every overlay is
// interactive even while the editor is locked, and resolves a Promise.
import { el } from './dom.mjs';

export function parseBeatText(text) {
  const value = String(text ?? '').trim();
  if (!value) return null;
  const fraction = value.match(/^(-?\d+)\s*:\s*(-?\d+)\s*\/\s*(\d+)$/);
  if (fraction) {
    const beat = [Number(fraction[1]), Number(fraction[2]), Number(fraction[3])];
    if (!Number.isSafeInteger(beat[0]) || !Number.isSafeInteger(beat[1]) || !Number.isSafeInteger(beat[2]) || beat[2] <= 0) return null;
    return beat[0] + beat[1] / beat[2];
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const activeDialogs = new Set();

export function hasOpenDialogs() {
  return activeDialogs.size > 0;
}

export function closeAllDialogs() {
  for (const close of [...activeDialogs]) close();
}

function open(api, overlay, onKey) {
  api.mount(overlay);
  if (onKey) document.addEventListener('keydown', onKey, true);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { overlay.remove(); } catch { /* ignore */ }
    if (onKey) document.removeEventListener('keydown', onKey, true);
    activeDialogs.delete(close);
  };
  activeDialogs.add(close);
  return close;
}

export function confirmDialog(api, { title, message, confirmText = '确定', cancelText = '取消', danger = false, confirmTitle, cancelTitle } = {}) {
  return new Promise(resolve => {
    let close = null;
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      close?.();
      resolve(value);
    };
    const card = el('div', { class: 'ccc-dialog' },
      el('div', { class: 'ccc-dialog-title', text: title ?? '确认' }),
      el('div', { class: 'ccc-dialog-body', text: message ?? '' }),
      el('div', { class: 'ccc-dialog-footer' },
        el('button', { class: 'ccc-btn', type: 'button', text: cancelText, title: cancelTitle, onclick: () => finish(false) }),
        el('button', { class: 'ccc-btn' + (danger ? ' ccc-btn-danger' : ' ccc-btn-primary'), type: 'button', text: confirmText, title: confirmTitle, onclick: () => finish(true) })));
    const overlay = el('div', { class: 'ccc-modal-overlay', 'data-mod-interactive': 'true' }, card);
    overlay.addEventListener('click', event => { if (event.target === overlay) finish(false); });
    close = open(api, overlay, event => { if (event.key === 'Escape') finish(false); });
  });
}

// Whole-line paste: choose the target line or create a new one.
export function linePasteDialog(api, { lineIndex = 0, lineCount = 1, labels = [] } = {}) {
  return new Promise(resolve => {
    let close = null;
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      close?.();
      resolve(value);
    };
    const select = el('select', { class: 'ccc-select' });
    const labelOf = index => (labels[index] || '未命名') + '[ID Line' + (index + 1) + ']';
    for (let index = 0; index < Math.max(lineCount, 1); index++) {
      const option = el('option', { value: String(index), text: labelOf(index) });
      if (index === lineIndex) option.selected = true;
      select.append(option);
    }
    const card = el('div', { class: 'ccc-dialog ccc-dialog-wide' },
      el('div', { class: 'ccc-dialog-title', text: '整线粘贴' }),
      el('div', { class: 'ccc-dialog-body' },
        el('p', { text: '注意！目前粘贴数据为整线，将会把 ' + labelOf(lineIndex) + ' 及其数据全部删除后替换，请再次确认粘贴行为。' }),
        el('label', { class: 'ccc-dialog-row' }, el('span', { text: '目标线' }), select)),
      el('div', { class: 'ccc-dialog-footer ccc-dialog-footer-wrap' },
        el('button', { class: 'ccc-btn ccc-btn-primary', type: 'button', text: '确认粘贴到 ' + labelOf(lineIndex), title: '替换该线（含命名与属性）。', onclick: () => finish({ action: 'replace', lineIndex }) }),
        el('button', { class: 'ccc-btn', type: 'button', text: '粘贴到所选线', title: '替换下拉选中的判定线。', onclick: () => finish({ action: 'replace', lineIndex: Number(select.value) }) }),
        el('button', { class: 'ccc-btn', type: 'button', text: '新建一根线再粘贴', title: '在末尾新建判定线并粘贴。', onclick: () => finish({ action: 'new' }) }),
        el('button', { class: 'ccc-btn', type: 'button', text: '取消', title: '不执行粘贴。', onclick: () => finish(null) })));
    const overlay = el('div', { class: 'ccc-modal-overlay', 'data-mod-interactive': 'true' }, card);
    overlay.addEventListener('click', event => { if (event.target === overlay) finish(null); });
    close = open(api, overlay, event => { if (event.key === 'Escape') finish(null); });
  });
}
