#!/usr/bin/env python3
"""render.py <dump.json> <out.gif> [width] [height] -- neon light-trail renderer for dump.mjs output.
Draws the lane network (glow), the national outline, light-streak vehicles (red = flowing, green = merging),
and a HUD. Palette-optimised GIF via ffmpeg."""
import sys, json, math, subprocess, os, tempfile, shutil
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont

src, out = sys.argv[1], sys.argv[2]
W = int(sys.argv[3]) if len(sys.argv) > 3 else 720
H = int(sys.argv[4]) if len(sys.argv) > 4 else 720
SS = 2                                     # supersample
D = json.load(open(src)); M = D['meta']; F = D['frames']
x0, y0, x1, y1 = M['bb']; pad = 60
sc = min(W * SS / (x1 - x0 + pad * 2), (H * SS - 120 * SS) / (y1 - y0 + pad * 2))
ox = W * SS / 2 - (x0 + x1) / 2 * sc; oy = (H * SS + 40 * SS) / 2 - (y0 + y1) / 2 * sc
T = lambda p: (int(p[0] * sc + ox), int(p[1] * sc + oy))
FONT = os.path.join(os.path.dirname(__import__('matplotlib').__file__), 'mpl-data/fonts/ttf/DejaVuSansMono.ttf')
FB = FONT.replace('Mono.ttf', 'Mono-Bold.ttf')
f_big = ImageFont.truetype(FB, 30); f_sm = ImageFont.truetype(FONT, 12); f_md = ImageFont.truetype(FB, 15); f_tiny = ImageFont.truetype(FONT, 10)

def glow(img, r, k=1.0):
    return cv2.GaussianBlur(img, (0, 0), r) * k

# ---------- static layer ----------
yy, xx = np.mgrid[0:H * SS, 0:W * SS].astype(np.float32)
cx, cy = W * SS / 2, (H * SS + 40 * SS) / 2
rr = np.sqrt(((xx - cx) / (W * SS * .62)) ** 2 + ((yy - cy) / (H * SS * .62)) ** 2)
bg = np.zeros((H * SS, W * SS, 3), np.float32)
bg[..., 0] = 7 + 14 * np.clip(1 - rr, 0, 1) ** 2; bg[..., 1] = 8 + 16 * np.clip(1 - rr, 0, 1) ** 2; bg[..., 2] = 20 + 34 * np.clip(1 - rr, 0, 1) ** 2   # RGB

def poly(img, pts, col, th, closed=False):
    cv2.polylines(img, [np.array([T(p) for p in pts], np.int32)], closed, col, th, cv2.LINE_AA)

lane = np.zeros_like(bg); vein = np.zeros_like(bg); bord = np.zeros_like(bg)
for L in M['lanes']:
    (vein if L['k'] == 'vein' else lane)[:] = (vein if L['k'] == 'vein' else lane)
    poly(vein if L['k'] == 'vein' else lane, L['p'], (255, 255, 255), 2)
if M['border']:
    poly(bord, M['border'], (255, 255, 255), 3, True)
webl = glow(lane, 7 * SS / 2, .42) * np.array([.35, .42, 1.0]) * 0.9 + lane / 255 * np.array([70, 90, 190]) * .75
webl += glow(vein, 6 * SS / 2, .40) * np.array([.75, .45, 1.0]) * 0.9 + vein / 255 * np.array([140, 100, 235]) * .8
static = bg.copy()
static += glow(bord, 8 * SS / 2, .5) * np.array([.2, .9, 1.0]) + bord / 255 * np.array([70, 215, 255]) * .9
hub = np.zeros_like(bg); cv2.circle(hub, T((0, 0)), int(18 * SS), (255, 255, 255), -1)
static += glow(hub, 40 * SS / 2, .22) * np.array([.35, .55, 1.0])
hx, hy = T((0, 0)); dist = np.sqrt((xx - hx) ** 2 + (yy - hy) ** 2)
dmax = max(math.hypot(x1 - x0, y1 - y0) / 2 * sc, 1) * 0.62

# ---------- text layer ----------
def hud(frame_idx, st, n):
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.text((22, 16), M['name'] if M['name'] != 'THE WEB' else 'MURMUR  ·  THE WEB', font=f_big, fill=(235, 242, 255, 255))
    d.text((24, 54), 'collision-free bullet freeway · arteries + veins', font=f_sm, fill=(130, 160, 215, 255))
    items = [('VEHICLES', f"{st['veh']}"), ('AVG KM/H', f"{st['kmh']:.0f}"), ('COLLISIONS', '0'), ('MIN GAP', f"{M['minGap']:.1f} m")]
    x = W - 22
    for k, v in reversed(items):
        wv = d.textlength(v, font=f_md); wk = d.textlength(k, font=f_tiny); w = max(wv, wk)
        d.text((x - w, 20), v, font=f_md, fill=(120, 255, 190, 255) if k in ('COLLISIONS', 'MIN GAP') else (235, 242, 255, 255))
        d.text((x - w, 40), k, font=f_tiny, fill=(110, 135, 190, 255)); x -= w + 22
    # legend
    d.rectangle((24, H - 30, 38, H - 24), fill=(255, 55, 90, 255)); d.text((46, H - 36), 'flowing', font=f_sm, fill=(170, 185, 225, 255))
    d.rectangle((124, H - 30, 138, H - 24), fill=(40, 255, 150, 255)); d.text((146, H - 36), 'merging', font=f_sm, fill=(170, 185, 225, 255))
    d.rectangle((224, H - 30, 238, H - 24), fill=(185, 130, 255, 255)); d.text((246, H - 36), 'vein', font=f_sm, fill=(170, 185, 225, 255))
    return im

city_layer = None
if M['cities']:
    im = Image.new('RGBA', (W * SS, H * SS), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    fc = ImageFont.truetype(FONT, 11 * SS)
    for n, x, y in M['cities']:
        px, py = T((x, y)); r = 4 * SS
        d.ellipse((px - r, py - r, px + r, py + r), fill=(255, 225, 120, 255)); d.ellipse((px - r * 2, py - r * 2, px + r * 2, py + r * 2), outline=(255, 225, 120, 110), width=SS)
        d.text((px + 8 * SS, py - 7 * SS), n, font=fc, fill=(255, 238, 180, 235))
    city_layer = np.asarray(im).astype(np.float32)

# ---------- frames ----------
tmp = tempfile.mkdtemp(); acc = np.zeros_like(bg); trail = .78
palette = lambda g: np.array([255 - 215 * g, 55 + 200 * g, 90 + 60 * g], np.float32)   # red -> green
for i, fr in enumerate(F):
    live = np.zeros_like(bg)
    for x, y, a, g, v in fr['v']:
        c = palette(g) * .62; L = (14 + v * .75) * sc; w = max(2, int(2.6 * SS))
        ca, sa = math.cos(a), math.sin(a); p = T((x, y)); q = (int(p[0] - ca * L), int(p[1] - sa * L))
        cv2.line(live, q, p, tuple(float(t) for t in c), w, cv2.LINE_AA)
    acc = acc * trail + live
    front = (i / len(F)) * dmax * 1.25 - dmax * .12          # data-pulse travelling hub -> rim, restarts with the loop
    pulse = .72 + .95 * np.exp(-((dist - front) / (dmax * .09)) ** 2) + .35 * np.exp(-((dist - front + dmax * .35) / (dmax * .06)) ** 2)
    img = static + webl * pulse[..., None] + glow(acc, 4.2 * SS / 2, 1.1) + acc * .8
    core = np.zeros_like(bg)
    for x, y, a, g, v in fr['v']:
        p = T((x, y)); c = palette(g) * .55 + 115; cv2.circle(core, p, max(1, int(1.2 * SS)), tuple(float(t) for t in c), -1, cv2.LINE_AA)
    img += glow(core, 1.6 * SS / 2, 1.0) + core * .5
    if city_layer is not None:
        al = city_layer[..., 3:4] / 255.; img = img * (1 - al) + city_layer[..., :3] * al
    # vignette + 2x downsample
    img *= (1 - .45 * np.clip(rr - .55, 0, 1) ** 1.5)[..., None]
    img = np.clip(img, 0, 255).astype(np.uint8)
    pil = Image.fromarray(img).resize((W, H), Image.LANCZOS).convert('RGBA')
    pil.alpha_composite(hud(i, fr['st'], len(F)))
    pil.convert('RGB').save(f'{tmp}/f{i:04d}.png')
fps = 25
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(fps), '-i', f'{tmp}/f%04d.png', '-vf',
                'split[a][b];[a]palettegen=max_colors=200:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
                '-loop', '0', out], check=True)
shutil.copy(f'{tmp}/f{len(F) // 2:04d}.png', out.replace('.gif', '_still.png'))
shutil.rmtree(tmp)
print(out, os.path.getsize(out) // 1024, 'KB', f'{W}x{H}', len(F), 'frames')
