# Builds public/aglabs/plush/<file>.webp (384 px, grey) for the Pelúcia finish.
#   uv run --with numpy --with pillow --with scipy python scripts/aglabs/avatar/bodies.py \
#     <bloub>/src/plush/assets <bubble.png> <bubble.json> public/aglabs/plush
# bloub's grey bodies are cleaned at the rim: fibres that stray from the body are
# dropped and the fringe takes the body's local tone, so tinted avatars keep a soft
# edge with no pale halo. The speech bubble is open-bot-avatar's "chat" rendered
# with its fluffy material (front view, no eyes, grey), relit like bloub's bodies:
# their shading is fitted on all 13 shapes (brightness by distance to the edge and
# the edge's facing, lit from above) and laid under the bubble's own fibres, whose
# contrast is brought to bloub's.
import json, os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter

SRC, BUBBLE_PNG, BUBBLE_JSON, OUT = sys.argv[1:5]
FILES = ['squircle', 'cercle', 'galet', 'capsule', 'triangle', 'hexagone', 'nuage', 'carre',
         'losange', 'pentagone', 'fantome', 'meduse', 'poulpe']
# Must match avatar_data.py: our units = (oba - O) * S; bodies are framed on [-158, 158].
S, O, HALF = 2.37, (50.0, 50.3), 158.0


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def clean(g, a):
    env = gaussian_filter(a, 4.0)
    a1 = a * smoothstep(0.22, 0.55, env)
    w = gaussian_filter(a1 * a1, 6.0)
    local = gaussian_filter(g * a1 * a1, 6.0) / np.maximum(w, 1e-6)
    return local + (g - local) * np.clip(a1, 0, 1) ** 1.5, a1


def save(g, a, name):
    # premultiplied 2x2 box: exact half size, no ringing at the rim
    h, w = a.shape
    r = np.dstack([g * a, g * a, g * a, a]).reshape(h // 2, 2, w // 2, 2, 4).mean(axis=(1, 3))
    al = r[..., 3]
    col = np.where(al > 1e-4, r[..., 0] / np.maximum(al, 1e-4), 0)
    rgba = np.round(np.clip(np.dstack([col, col, col, al]), 0, 1) * 255).astype(np.uint8)
    Image.fromarray(rgba, 'RGBA').save(f'{OUT}/{name}.webp', 'WEBP', quality=86, method=6, exact=True)


def geometry(a):
    """Distance to the edge in body radii (inside > 0) and the edge's outward facing, y down."""
    inside = a > 0.5
    sdf = distance_transform_edt(inside) - distance_transform_edt(~inside)
    radius = np.sqrt(inside.sum() / np.pi)
    gy, gx = np.gradient(gaussian_filter(sdf, 4))
    return sdf / radius, -gy / (np.hypot(gx, gy) + 1e-9)


BINS = np.linspace(0, 0.7, 71)


def fit_light(bodies):
    """Per distance bin: grey = a + b * facing up + c * facing^2, over every bloub body."""
    rows = [[] for _ in range(len(BINS) - 1)]
    band = []
    for g, a in bodies:
        dn, ny = geometry(a)
        low = gaussian_filter(g * a, 6) / np.maximum(gaussian_filter(a, 6), 1e-3)
        idx = np.digitize(dn, BINS) - 1
        solid = a > 0.9
        for i in range(len(rows)):
            m = solid & (idx == i)
            if m.sum() > 30:
                rows[i].append((low[m], ny[m]))
        band.append((g - gaussian_filter(g, 6))[dn > 0.15].std())
    coef = []
    for r in rows:
        lum = np.concatenate([x[0] for x in r])
        ny = np.concatenate([x[1] for x in r])
        coef.append(np.linalg.lstsq(np.stack([np.ones_like(ny), -ny, ny * ny], 1), lum, rcond=None)[0])
    return np.array(coef), float(np.mean(band))


def relight(g, a, coef, band):
    dn, ny = geometry(a)
    centers = (BINS[:-1] + BINS[1:]) / 2
    d = np.clip(dn, centers[0], centers[-1])
    ca, cb, cc = (np.interp(d, centers, coef[:, i]) for i in range(3))
    low = gaussian_filter(g * a, 6) / np.maximum(gaussian_filter(a, 6), 1e-3)
    detail = g - low
    k = band / detail[dn > 0.15].std()
    return np.clip(ca + cb * -ny + cc * ny * ny + k * detail, 0, 1)


def grey(path):
    im = np.array(Image.open(path).convert('RGBA')).astype(np.float64) / 255
    return im[..., 0], im[..., 3]


os.makedirs(OUT, exist_ok=True)
bodies = [grey(f'{SRC}/forme-{f}.webp') for f in FILES]
for f, body in zip(FILES, bodies):
    save(*clean(*body), f)
coef, band = fit_light(bodies)

meta = json.load(open(BUBBLE_JSON))
src = np.array(Image.open(BUBBLE_PNG).convert('RGBA')).astype(np.float64) / 255
src[..., :3] *= src[..., 3:4]
n = src.shape[0]
T = 768
px = n / (2 * meta['radius'])
k = px * (2 * HALF) / (T * S)
cx = (-HALF / S + O[0] - (meta['cx'] - meta['radius'])) * px
cy = (-HALF / S + O[1] - (meta['cy'] - meta['radius'])) * px
ch = [np.array(Image.fromarray(src[..., i].astype(np.float32), 'F').transform(
    (T, T), Image.AFFINE, (k, 0, cx, 0, k, cy), resample=Image.BICUBIC, fillcolor=0)) for i in range(4)]
a = np.clip(ch[3], 0, 1)
g = np.where(a > 1e-4, ch[0] / np.maximum(a, 1e-4), 0)
save(*clean(relight(g, a, coef, band), a), 'balao')
print('ok')
