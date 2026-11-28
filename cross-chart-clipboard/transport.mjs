// OS clipboard transport. Strictly local text read/write; never a network call.

function execCommandCopy(text) {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    area.style.top = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch { return false; }
}

export async function writeClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  return execCommandCopy(text);
}

// Returns { text, error? }: text '' means empty/unreadable.
export async function readText() {
  try {
    if (navigator.clipboard?.readText) {
      const text = await navigator.clipboard.readText();
      return { text: typeof text === 'string' ? text : '' };
    }
  } catch (error) {
    return { text: '', error: 'permission', message: String(error?.message ?? error) };
  }
  return { text: '', error: 'unsupported' };
}
