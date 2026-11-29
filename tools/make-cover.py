#!/usr/bin/env python3
"""Generate the 16:9 and 4:3 promotional covers into preview/.

Style reference: dark RPEN mod catalogue cards — gradient card, big Chinese
headline, oversized ghost English word, and a tilted sync-mode panel mock-up.
"""
import os

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'preview')
os.makedirs(OUT, exist_ok=True)

BG = (18, 17, 21)
CARD_A = (108, 58, 168)
CARD_B = (38, 17, 62)
ACCENT = (255, 220, 112)
PINK = (255, 92, 171)
WHITE = (245, 243, 250)
MUTED = (186, 177, 203)
PANEL = (23, 17, 32)

FONT_BOLD = 'C:/Windows/Fonts/msyhbd.ttc'
FONT_REG = 'C:/Windows/Fonts/msyh.ttc'
FONT_EN = 'C:/Windows/Fonts/arialbd.ttf'


def font(path, size, index=0):
    if os.path.exists(path):
        return ImageFont.truetype(path, size, index=index)
    return ImageFont.load_default()


def fit_font(draw, text, max_width, start, path, index=0, minimum=12):
    size = int(start)
    while size > minimum:
        candidate = font(path, size, index)
        if draw.textlength(text, font=candidate) <= max_width:
            return candidate
        size -= 2
    return font(path, minimum, index)


def wrap_text(draw, text, text_font, max_width):
    lines = []
    current = ''
    for char in text:
        trial = current + char
        if not current or draw.textlength(trial, font=text_font) <= max_width:
            current = trial
        else:
            lines.append(current)
            current = char
    if current:
        lines.append(current)
    return lines


def gradient(size, color_a, color_b):
    width, height = size
    xs = np.linspace(0.0, 1.0, width)[None, :]
    ys = np.linspace(0.0, 1.0, height)[:, None]
    t = np.clip(xs * 0.62 + ys * 0.38, 0.0, 1.0)
    arr = np.zeros((height, width, 3), dtype=np.float32)
    for channel in range(3):
        arr[..., channel] = color_a[channel] + (color_b[channel] - color_a[channel]) * t
    return Image.fromarray(arr.astype(np.uint8), 'RGB').convert('RGBA')


def radial(size, center, radius, color, max_alpha):
    width, height = size
    yy, xx = np.mgrid[0:height, 0:width]
    dist = np.sqrt((xx - center[0]) ** 2 + (yy - center[1]) ** 2)
    alpha = np.clip(1.0 - dist / radius, 0.0, 1.0) ** 2 * max_alpha
    layer = np.zeros((height, width, 4), dtype=np.uint8)
    layer[..., 0] = color[0]
    layer[..., 1] = color[1]
    layer[..., 2] = color[2]
    layer[..., 3] = alpha.astype(np.uint8)
    return Image.fromarray(layer, 'RGBA')


def round_mask(size, radius):
    mask = Image.new('L', size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius=radius, fill=255)
    return mask


def rounded(draw, box, radius, fill=None, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def draw_sync_panel(panel_w, panel_h):
    """A mock of the sync-mode settings panel, including one history entry."""
    panel = Image.new('RGBA', (panel_w, panel_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(panel)
    rounded(draw, [0, 0, panel_w - 1, panel_h - 1], int(panel_w * 0.04), fill=PANEL + (245,), outline=(255, 255, 255, 45), width=2)

    pad = int(panel_w * 0.06)
    title_y = int(pad * 1.1)
    draw.text((pad, title_y), '跨谱面剪贴板', font=font(FONT_BOLD, int(panel_w * 0.045)), fill=WHITE, anchor='lt')
    draw.text((panel_w - pad, title_y), '×', font=font(FONT_REG, int(panel_w * 0.038)), fill=(180, 170, 200), anchor='rt')

    # mode segmented control (sync selected)
    seg_y = title_y + int(panel_w * 0.072)
    seg_h = int(panel_w * 0.070)
    rounded(draw, [pad, seg_y, panel_w - pad, seg_y + seg_h], seg_h // 2, fill=(12, 9, 18, 255))
    labels = ['默认', '同步', '噪域', '整线', '整谱', '自定义']
    seg_font = font(FONT_REG, int(panel_w * 0.021))
    cell = (panel_w - pad * 2) / len(labels)
    active = 1
    rounded(draw, [pad + 2 + cell * active, seg_y + 2, pad + cell * (active + 1) - 2, seg_y + seg_h - 2], (seg_h - 4) // 2, fill=ACCENT)
    for index, label in enumerate(labels):
        cx = pad + cell * (index + 0.5)
        draw.text((cx, seg_y + seg_h / 2), label, font=seg_font, fill=(26, 20, 34) if index == active else (188, 180, 205), anchor='mm')

    # mode hint
    hint_font = font(FONT_REG, int(panel_w * 0.020))
    hint_y = seg_y + seg_h + int(panel_w * 0.026)
    hint = '单条判定线内：选音符带同时间段事件，选事件带同时间段音符。'
    for line in wrap_text(draw, hint, hint_font, panel_w - pad * 2)[:2]:
        draw.text((pad, hint_y), line, font=hint_font, fill=MUTED, anchor='lt')
        hint_y += int(panel_w * 0.027)

    # parameter section
    hint_y += int(panel_w * 0.016)
    draw.text((pad, hint_y), '模式参数', font=font(FONT_BOLD, int(panel_w * 0.025)), fill=ACCENT, anchor='lt')
    hint_y += int(panel_w * 0.040)

    # toggle row
    toggle_label = '同步其它事件层（1–3 + 特效）'
    toggle_font = font(FONT_REG, int(panel_w * 0.021))
    draw.text((pad, hint_y + int(panel_w * 0.011)), toggle_label, font=toggle_font, fill=WHITE, anchor='lt')
    track_w = int(panel_w * 0.085)
    track_h = int(panel_w * 0.042)
    track_x = panel_w - pad - track_w
    rounded(draw, [track_x, hint_y, track_x + track_w, hint_y + track_h], track_h // 2, fill=ACCENT)
    knob_r = track_h // 2 - 2
    draw.ellipse([track_x + track_w - knob_r * 2 - 2, hint_y + 2, track_x + track_w - 2, hint_y + track_h - 2], fill=(26, 20, 34))
    hint_y += int(panel_w * 0.058)

    # parameter hint
    param_hint = '默认只同步当前事件层；勾选后连 1–3 层与特效层一起复制。'
    for line in wrap_text(draw, param_hint, hint_font, panel_w - pad * 2)[:2]:
        draw.text((pad, hint_y), line, font=hint_font, fill=MUTED, anchor='lt')
        hint_y += int(panel_w * 0.027)

    # divider + history
    hint_y += int(panel_w * 0.012)
    draw.line([(pad, hint_y), (panel_w - pad, hint_y)], fill=(255, 255, 255, 30), width=1)
    hint_y += int(panel_w * 0.028)
    draw.text((pad, hint_y), '历史传入', font=font(FONT_BOLD, int(panel_w * 0.024)), fill=ACCENT, anchor='lt')
    draw.text((panel_w - pad, hint_y + int(panel_w * 0.006)), '清空历史',
              font=font(FONT_REG, int(panel_w * 0.017)), fill=(170, 162, 190), anchor='rt')
    hint_y += int(panel_w * 0.040)

    row_h = int(panel_w * 0.150)
    rounded(draw, [pad, hint_y, panel_w - pad, hint_y + row_h], int(panel_w * 0.022), fill=(255, 255, 255, 12), outline=(255, 255, 255, 28), width=1)
    line_h = row_h / 4
    texts = ['示例谱面 A', '12 音符 · 8 事件 · 2 噪域', '最早节拍 12.000', '00:42:18']
    for index, text in enumerate(texts):
        f = font(FONT_BOLD, int(panel_w * 0.022)) if index == 0 else font(FONT_REG, int(panel_w * 0.017))
        draw.text((pad + int(panel_w * 0.02), hint_y + line_h * index + line_h * 0.08), text,
                  font=f, fill=WHITE if index == 0 else (196, 188, 212), anchor='lt')
    button_w = int(panel_w * 0.072)
    button_h = int(panel_w * 0.034)
    bx = panel_w - pad - button_w * 2 - int(panel_w * 0.018)
    for b_index, label in enumerate(['预览', '粘贴', '定位', '删除']):
        col = b_index % 2
        row = b_index // 2
        x = bx + col * (button_w + int(panel_w * 0.006))
        y = hint_y + int(panel_w * 0.016) + row * (button_h + int(panel_w * 0.006))
        fill = ACCENT if label == '粘贴' else (255, 255, 255, 18)
        rounded(draw, [x, y, x + button_w, y + button_h], int(panel_w * 0.010), fill=fill, outline=(255, 255, 255, 36), width=1)
        draw.text((x + button_w / 2, y + button_h / 2), label,
                  font=font(FONT_REG, int(panel_w * 0.016)), fill=(26, 20, 34) if label == '粘贴' else (210, 202, 226), anchor='mm')

    # primary button + status
    button_y = panel_h - int(panel_w * 0.155)
    rounded(draw, [pad, button_y, panel_w - pad, button_y + int(panel_w * 0.068)], int(panel_w * 0.02), fill=ACCENT)
    draw.text((panel_w / 2, button_y + int(panel_w * 0.034)), '我已选好，立即复制',
              font=font(FONT_BOLD, int(panel_w * 0.027)), fill=(26, 20, 34), anchor='mm')
    draw.text((panel_w / 2, panel_h - int(panel_w * 0.042)), '就绪（Ctrl+C 复制 / Ctrl+V 粘贴）',
              font=font(FONT_REG, int(panel_w * 0.017)), fill=(176, 168, 196), anchor='mm')
    return panel


def draw_cover(path, width, height, wide):
    image = Image.new('RGBA', (width, height), BG)

    # faint catalogue grid
    grid = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grid)
    for x in range(0, width, 48):
        gdraw.line([(x, 0), (x, height)], fill=(255, 255, 255, 8), width=1)
    for y in range(0, height, 48):
        gdraw.line([(0, y), (width, y)], fill=(255, 255, 255, 8), width=1)
    image = Image.alpha_composite(image, grid)

    margin = int(height * 0.045)
    card_w, card_h = width - margin * 2, height - margin * 2
    card = gradient((card_w, card_h), CARD_A, CARD_B)
    card = Image.alpha_composite(card, radial((card_w, card_h), (card_w * 0.86, card_h * 0.12), card_w * 0.55, PINK, 95))
    card = Image.alpha_composite(card, radial((card_w, card_h), (card_w * 0.14, card_h * 0.95), card_w * 0.5, ACCENT, 42))
    card = Image.alpha_composite(card, radial((card_w, card_h), (card_w * 0.5, card_h * 0.5), card_w * 0.45, (90, 140, 255), 35))

    card_mask = round_mask((card_w, card_h), int(height * 0.025))
    card.putalpha(ImageChops.multiply(card.getchannel('A'), card_mask))
    card_layer = Image.new('RGBA', image.size, (0, 0, 0, 0))
    card_layer.paste(card, (margin, margin))
    image = Image.alpha_composite(image, card_layer)

    # oversized ghost word: white at low alpha, clipped to the card
    ghost_mask = Image.new('L', (card_w, card_h), 0)
    ImageDraw.Draw(ghost_mask).text((int(card_w * 0.02), int(card_h * 0.58)), 'CLIP',
                                    font=font(FONT_EN, int(card_h * 0.38)), fill=22)
    ghost_mask = ImageChops.multiply(ghost_mask, card_mask)
    ghost_white = Image.new('RGBA', (card_w, card_h), (255, 255, 255, 255))
    ghost_white.putalpha(ghost_mask)
    ghost_layer = Image.new('RGBA', image.size, (0, 0, 0, 0))
    ghost_layer.paste(ghost_white, (margin, margin))
    image = Image.alpha_composite(image, ghost_layer)

    draw = ImageDraw.Draw(image)
    rounded(draw, [margin, margin, margin + card_w - 1, margin + card_h - 1], int(height * 0.025), outline=(120, 100, 150), width=2)

    pad = int(height * 0.05)
    inner_x = margin + pad
    inner_y = margin + pad

    # badge (no version number)
    badge_text = 'RPEN MOD  ·  API 1'
    badge_font = font(FONT_REG, int(height * 0.020))
    badge_w = int(draw.textlength(badge_text, font=badge_font)) + int(height * 0.03)
    badge_h = int(height * 0.034)
    rounded(draw, [inner_x, inner_y, inner_x + badge_w, inner_y + badge_h], badge_h // 2, fill=(30, 20, 46), outline=(120, 100, 150), width=1)
    draw.text((inner_x + badge_h // 2, inner_y + badge_h // 2), badge_text, font=badge_font, fill=(238, 230, 250), anchor='lm')

    # tilted sync panel reserves the right column
    panel_w = int(card_w * (0.32 if wide else 0.36))
    panel_h = int(panel_w * 0.90)
    box_w = int(card_w * (0.42 if wide else 0.46))
    box_h = int(card_h * 0.84)
    box_x = margin + card_w - pad - box_w
    box_y = margin + (card_h - box_h) // 2
    left_max = box_x - inner_x - int(height * 0.03)

    # headline
    title = '跨谱面剪贴板'
    title_font = fit_font(draw, title, left_max, height * 0.110, FONT_BOLD)
    title_y = inner_y + badge_h + int(height * 0.042)
    draw.text((inner_x, title_y), title, font=title_font, fill=WHITE, anchor='lt')

    # subtitle
    subtitle = '六种模式 · 跨谱面搬运音符 / 事件 / 噪域'
    subtitle_font = fit_font(draw, subtitle, left_max, height * 0.032, FONT_REG)
    subtitle_y = title_y + int(height * 0.128)
    draw.text((inner_x, subtitle_y), subtitle, font=subtitle_font, fill=(224, 216, 238), anchor='lt')

    # accent bar
    bar_y = subtitle_y + int(height * 0.050)
    rounded(draw, [inner_x, bar_y, inner_x + int(height * 0.085), bar_y + int(height * 0.008)], int(height * 0.004), fill=PINK)

    # mode pills
    pills = ['默认', '同步', '噪域', '整线', '整谱', '自定义']
    pill_font = font(FONT_REG, int(height * 0.019))
    px = inner_x
    pill_y = bar_y + int(height * 0.026)
    pill_h = int(height * 0.040)
    for label in pills:
        pill_w = int(draw.textlength(label, font=pill_font)) + int(height * 0.024)
        if px + pill_w > inner_x + left_max:
            break
        rounded(draw, [px, pill_y, px + pill_w, pill_y + pill_h], pill_h // 2, fill=(60, 40, 88), outline=(130, 110, 160), width=1)
        draw.text((px + pill_w / 2, pill_y + pill_h / 2), label, font=pill_font, fill=(232, 225, 246), anchor='mm')
        px += pill_w + int(height * 0.011)

    # description
    desc_y = pill_y + pill_h + int(height * 0.038)
    for line in ['跨谱面搬运音符 / 事件 / 噪域 / 全局事件。', '打开总开关接管 Ctrl+C / Ctrl+V，关闭即还原原生。']:
        line_font = fit_font(draw, line, left_max, height * 0.022, FONT_REG)
        draw.text((inner_x, desc_y), line, font=line_font, fill=MUTED, anchor='lt')
        desc_y += int(height * 0.032)

    # footer
    draw.text((inner_x, margin + card_h - int(height * 0.028)), 'Cross Chart Clipboard  ·  本地离线  ·  不写谱面文件',
              font=font(FONT_REG, int(height * 0.017)), fill=(205, 196, 222), anchor='ls')

    # rotated sync panel, fitted into the right column
    panel = draw_sync_panel(panel_w, panel_h)
    rotated = panel.rotate(-10, resample=Image.BICUBIC, expand=True)
    scale = min(box_w / rotated.width, box_h / rotated.height, 1.0)
    if scale < 1.0:
        rotated = rotated.resize((max(1, int(rotated.width * scale)), max(1, int(rotated.height * scale))), Image.LANCZOS)
    px = box_x + box_w - rotated.width
    py = box_y + (box_h - rotated.height) // 2
    panel_layer = Image.new('RGBA', image.size, (0, 0, 0, 0))
    panel_layer.paste(rotated, (px, py))
    image = Image.alpha_composite(image, panel_layer)

    image.convert('RGB').save(path)
    print('saved', path)


draw_cover(os.path.join(OUT, 'cover-16x9.png'), 1920, 1080, True)
draw_cover(os.path.join(OUT, 'cover-4x3.png'), 1440, 1080, False)
