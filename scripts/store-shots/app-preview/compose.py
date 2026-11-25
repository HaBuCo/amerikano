# App Store app preview: real gameplay footage (capture.mjs) cut into one 886x1920 film with short captions.
#   python compose.py <lang> <footage-dir> <out.mp4> [still=<seconds>]
# Writes the silent video and <out>.cues.json (sound cue times in seconds) for soundtrack.py.
import json, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

LANG, FOOT, OUT = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
STILL = next((float(a.split('=')[1]) for a in sys.argv[4:] if a.startswith('still=')), None)
W, H, FPS, XF = 886, 1920, 30, 8
FONT = str(Path(__file__).with_name('fonts') / 'inter-3.ttf')

CAPTIONS = {
    'tr': ['Amerikano, Rummy ve Contract\ntek uygulamada', 'Her elde yeni bir kontrat', 'Akıllı diz elini senin için düzenler',
           'Kontratı tamamla, masaya aç', 'Son elde tüm kartlarını\ntek seferde aç', 'Botlara, arkadaşlarına ya da\nçevrim içi rakiplere karşı'],
    'en': ['Amerikano, Rummy and Contract\nin one app', 'A new contract every deal', 'Smart sort lines up your hand',
           'Complete the contract and meld', 'Final deal: meld your\nwhole hand at once', 'Play bots, friends\nor players online'],
}[LANG]

marks = {s: json.loads((FOOT / s / 'marks.json').read_text()) for s in ('home', 'open', 'final')}
m_home, m_open, m_final = marks['home'], marks['open'], marks['final']
# (scene, first frame, end frame, [(caption index, from frame, to frame)], [(sound, frame)])
SEGMENTS = [
    ('home', m_home['home'] - 30, m_home['frames'], [(0, m_home['home'], m_home['frames'])],
     [('tap', m_home['rummy']), ('tap', m_home['contract']), ('tap', m_home['amerikano'])]),
    ('open', 20, m_open['discard'] + 8 + 66, [(1, 20, m_open['draw']), (2, m_open['draw'], m_open['open']), (3, m_open['open'], 10**6)],
     [('deal', 20), ('draw', m_open['draw']), ('arrange', m_open['arrange']), ('meld', m_open['open']), ('place', m_open['discard'] + 8)]),
    ('final', 20, m_final['finish'] + 100, [(4, 20, m_final['finish']), (5, m_final['finish'], 10**6)],
     [('arrange', m_final['arrange']), ('place', m_final['discard'] + 8), ('victory', m_final['finish'])]),
    # The trophy is cut short; the score sheet slides in and holds on its last frame.
    ('final', m_final['frames'] - 36, m_final['frames'] + 36, [(5, 0, 10**6)], []),
]

# Layout: a caption band on top, the app's screen below it at its own 0.4615 aspect, corners rounded.
BAND = 268
SH = H - BAND - 56
SW = round(SH * 1080 / 2340)
SX, SY = (W - SW) // 2, BAND

def background():
    import numpy as np
    ref = np.asarray(Image.open(FOOT / 'open' / 'f00100.jpg').convert('RGB')).astype(float)
    top, bottom = ref[:40].mean((0, 1)), ref[-40:].mean((0, 1))
    t = np.linspace(0, 1, H)[:, None, None]
    grad = top * (1 - t) + bottom * t
    glow = np.exp(-(((np.arange(W) - W / 2) / (W * .55)) ** 2))[None, :, None] * np.exp(-(((np.arange(H) - BAND * .5) / 260) ** 2))[:, None, None]
    img = np.clip(grad * (1 - .25 * t) + glow * 18, 0, 255).astype('uint8')
    bg = Image.fromarray(img).convert('RGBA')
    shadow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((SX, SY + 14, SX + SW, SY + SH + 14), 44, fill=(0, 0, 0, 150))
    bg.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(22)))
    edge = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(edge).rounded_rectangle((SX - 2, SY - 2, SX + SW + 2, SY + SH + 2), 46, fill=(214, 182, 112, 90))
    bg.alpha_composite(edge)
    return bg

BG = background()
MASK = Image.new('L', (SW, SH), 0)
ImageDraw.Draw(MASK).rounded_rectangle((0, 0, SW - 1, SH - 1), 44, fill=255)

def caption_layer(text):
    lines = text.split(chr(10))
    size = 54
    probe = ImageDraw.Draw(Image.new('L', (1, 1)))
    while True:
        font = ImageFont.truetype(FONT, size)
        widths = [probe.textlength(line, font=font) for line in lines]
        if max(widths) <= W - 96: break
        size -= 2
    lh = round(size * 1.22)
    y0 = (BAND - lh * len(lines)) // 2 + 8
    layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for i, (line, w) in enumerate(zip(lines, widths)):
        d.text(((W - w) / 2, y0 + i * lh), line, font=font, fill=(255, 250, 238, 255))
    return layer

import os
layers = [caption_layer(t) for t in CAPTIONS]
if os.environ.get("NOCAP"): CAPTIONS = None
src_cache = {}
def source(scene, n):
    key = (scene, n)
    if key not in src_cache:
        if len(src_cache) > 40: src_cache.clear()
        shot = Image.open(FOOT / scene / f'f{min(n, marks[scene]["frames"] - 1):05d}.jpg').convert('RGB').resize((SW, SH), Image.LANCZOS)
        frame = BG.copy()
        frame.paste(shot, (SX, SY), MASK)
        src_cache[key] = frame.convert('RGB')
    return src_cache[key]

# Build the output timeline: each segment overlaps the previous one by XF frames (crossfade).
timeline, cues, start = [], [], 0
for si, (scene, a, b, caps, sounds) in enumerate(SEGMENTS):
    seg_start = start if si == 0 else start - XF
    for n in range(a, b):
        out_n = seg_start + (n - a)
        cap = next(((ci, n - fa, ta - n) for ci, fa, ta in caps if fa <= n < ta), None)
        timeline.append((out_n, scene, n, cap, si))
    for name, f in sounds:
        cues.append({'sound': name, 'at': round((seg_start + f - a) / FPS, 3)})
    start = seg_start + (b - a)
total = start
frames = {}
for out_n, scene, n, cap, si in timeline:
    frames.setdefault(out_n, []).append((scene, n, cap, si))

def render(out_n):
    parts = frames[out_n]
    def one(scene, n, cap, si):
        img = source(scene, n).copy().convert('RGBA')
        if cap and CAPTIONS:
            ci, since, left = cap
            alpha = min(1, since / 6, left / 6, (total - out_n) / 6) if si == len(SEGMENTS) - 1 else min(1, since / 6, left / 6)
            # Captions sit out the crossfade so two never overlap.
            if alpha > 0:
                lay = layers[ci] if alpha >= 1 else Image.fromarray(__import__('numpy').uint8(__import__('numpy').asarray(layers[ci]) * [1, 1, 1, alpha]))
                img.alpha_composite(lay)
        return img.convert('RGB')
    if len(parts) == 1:
        return one(*parts[0])
    (s1, n1, c1, i1), (s2, n2, c2, i2) = sorted(parts, key=lambda p: p[3])
    seg2_first = SEGMENTS[i2][1]
    t = (n2 - seg2_first + 1) / (XF + 1)
    img = Image.blend(one(s1, n1, None, i1), one(s2, n2, None, i2), t)
    # The same caption on both sides of a cut stays on screen.
    if CAPTIONS and c1 and c2 and c1[0] == c2[0]:
        img = img.convert('RGBA'); img.alpha_composite(layers[c1[0]]); img = img.convert('RGB')
    return img

if STILL is not None:
    render(min(total - 1, int(STILL * FPS))).save(OUT)
    sys.exit()

print(f'{LANG}: {total} frames = {total / FPS:.2f} s')
ff = subprocess.Popen(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS),
                       '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p', str(OUT)], stdin=subprocess.PIPE)
for out_n in range(total):
    ff.stdin.write(render(out_n).tobytes())
ff.stdin.close(); ff.wait()
Path(str(OUT) + '.cues.json').write_text(json.dumps({'duration': total / FPS, 'cues': cues}, indent=1))
