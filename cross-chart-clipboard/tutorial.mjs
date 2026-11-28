// First-run tutorial, mirroring the neighbouring mod's approach.
import { el } from './dom.mjs';

export function showTutorial(api) {
  const previous = document.querySelector('.ccc-tutorial-overlay');
  if (previous) { try { previous.remove(); } catch { /* ignore */ } }
  const closeButton = el('button', { class: 'ccc-tutorial-close', type: 'button', text: '知道了' });
  const card = el('div', { class: 'ccc-tutorial' },
    el('div', { class: 'ccc-tutorial-title', text: '新手教程 · 跨谱面剪贴板' }),
    el('div', { class: 'ccc-tutorial-body' },
      el('p', { text: '安装并启用后，入口在「谱面工具 → 编辑模式 → 跨谱剪贴板」，与「噪域编辑」「全局事件」等按钮同一区域。' }),
      el('ul', {},
        el('li', { text: '打开总开关即自动接管 Ctrl+C / Ctrl+V；关闭总开关则完全还原原生复制粘贴。' }),
        el('li', { text: '默认模式：选什么复制什么（音符 / 事件 / 噪域 / 噪域事件），效果与原生一致，支持跨谱面粘贴。' }),
        el('li', { text: '进阶模式：同步（音符 + 事件，可选单轨 / 全轨）或噪域（完整属性 / 基础属性）。' }),
        el('li', { text: '整线模式：复制当前判定线的全部事件；粘贴时跳转到该线并确认后替换。' }),
        el('li', { text: '整谱模式：输入起止拍，复制区间内全部数据；粘贴端确认后检查/创建判定线并覆盖该区间。' }),
        el('li', { text: '粘贴：第一次 Ctrl+V 载入预览并定位时间轴，第二次落定；Esc 取消。' }),
        el('li', { text: '历史传入：保留最近 20 条，可预览 / 粘贴 / 删除。' })),
      el('p', { class: 'ccc-hint', text: '面板快捷键默认 \\ 键（顿号键），可在面板内点击快捷键徽标修改。' })),
    el('div', { class: 'ccc-tutorial-footer' }, closeButton));
  const overlay = el('div', { class: 'ccc-tutorial-overlay', 'data-mod-interactive': 'true' }, card);
  closeButton.addEventListener('click', () => { try { overlay.remove(); } catch { /* ignore */ } });
  overlay.addEventListener('click', event => { if (event.target === overlay) { try { overlay.remove(); } catch { /* ignore */ } } });
  api.mount(overlay);
}
