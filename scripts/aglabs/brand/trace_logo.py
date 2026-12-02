"""AG LABS: trace Antonio's "tom CRM" artwork (two transparent PNGs, flat
and sticker, kept outside the repo) into compact SVG paths.

    uv run --with potracer --with pillow --with numpy \
      python3 scripts/aglabs/brand/trace_logo.py tom-crm.png tom-crm-sticker.png

Prints the LOGO constants for src/aglabs/brand.ts and writes the masters
public/brand/tom-crm.svg and tom-crm-sticker.svg. The flat art gives the
app wordmark (letters + the speech-bubble "o"); the sticker art gives the
sticker export. The SVGs are the masters now: rerun only for new art.
"""
import sys
import numpy as np
from PIL import Image, ImageFilter
import potrace

UP = 3  # trace at 3x, after a light blur, for smooth curves


def soft(path):
    a = np.asarray(Image.open(path).convert("RGBA")).astype(float)
    r, g, b, al = a[..., 0], a[..., 1], a[..., 2], a[..., 3] / 255.0
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    blue = np.clip(((b - np.maximum(r, g)) - 50) / 90, 0, 1)
    ink = np.clip((170 - lum) / 110, 0, 1) * al * (1 - blue)
    return {"ink": ink, "blue": blue * al, "halo": al}


def mask(s, thr):
    h, w = s.shape
    img = Image.fromarray((s * 255).astype(np.uint8), "L").resize((w * UP, h * UP), Image.BICUBIC)
    return np.asarray(img.filter(ImageFilter.GaussianBlur(2.0))) > thr * 255


def curves(m):
    out = []
    for c in potrace.Bitmap(m).trace(turdsize=60, turnpolicy=potrace.POTRACE_TURNPOLICY_MINORITY,
                                     alphamax=1.0, opticurve=True, opttolerance=0.2):
        pts = [("M", [(c.start_point.x / UP, c.start_point.y / UP)])]
        for s in c.segments:
            if s.is_corner:
                pts.append(("L", [(s.c.x / UP, s.c.y / UP)]))
                pts.append(("L", [(s.end_point.x / UP, s.end_point.y / UP)]))
            else:
                pts.append(("C", [(s.c1.x / UP, s.c1.y / UP), (s.c2.x / UP, s.c2.y / UP),
                                  (s.end_point.x / UP, s.end_point.y / UP)]))
        xs = [p[0] for _, ps in pts for p in ps]
        ys = [p[1] for _, ps in pts for p in ps]
        if min(xs) <= 1 and min(ys) <= 1 and max(xs) >= m.shape[1] / UP - 1:
            continue  # potrace's frame around the whole bitmap
        out.append(pts)
    return out


def bbox(groups):
    xs = [p[0] for g in groups for c in g for _, ps in c for p in ps]
    ys = [p[1] for g in groups for c in g for _, ps in c for p in ps]
    return min(xs), min(ys), max(xs), max(ys)


def num(v):
    s = f"{v:.1f}".rstrip("0").rstrip(".")
    if s in ("-0", ""):
        s = "0"
    if s.startswith("0."):
        s = s[1:]
    elif s.startswith("-0."):
        s = "-" + s[2:]
    return s


def join(nums):
    out = ""
    for n in nums:
        if out and not n.startswith("-") and not (n.startswith(".") and "." in out.split(" ")[-1].lstrip("-").split("-")[-1]):
            out += " "
        out += n
    return out


def compact(cs, x0, y0, k):
    d = []
    for c in cs:
        cur = None
        for cmd, ps in c:
            q = [(round((x - x0) * k, 1), round((y - y0) * k, 1)) for x, y in ps]
            if cmd == "M":
                d.append("M" + join([num(q[0][0]), num(q[0][1])]))
                start = cur = q[0]
                continue
            vals = []
            for x, y in q:
                vals += [num(x - cur[0]), num(y - cur[1])]
            d.append(cmd.lower() + join(vals))
            cur = q[-1]
        d.append("z")
    return "".join(d)


def main(flat, sticker):
    f = soft(flat)
    ink, blue, halo = curves(mask(f["ink"], 0.45)), curves(mask(f["blue"], 0.5)), curves(mask(f["halo"], 0.5))
    x0, y0, x1, y1 = bbox([ink, blue])
    k = 100 / (y1 - y0)
    w = round((x1 - x0) * k, 1)
    letters, bubble = compact(ink, x0, y0, k), compact(blue, x0, y0, k)
    print(f'  viewBox: "0 0 {num(w)} 100",')
    print(f'  letters: "{letters}",')
    print(f'  bubble: "{bubble}",')
    print(len(letters) + len(bubble), "chars", file=sys.stderr)
    # Flat art with its sticker edge, for files.
    hx0, hy0, hx1, hy1 = bbox([halo])
    kk = 100 / (hy1 - hy0)
    hw = round((hx1 - hx0) * kk, 1)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {num(hw)} 100">'
           f'<path fill="#fff" d="{compact(halo, hx0, hy0, kk)}"/>'
           f'<path fill="#121215" fill-rule="evenodd" d="{compact(ink, hx0, hy0, kk)}"/>'
           f'<path fill="#3018DD" fill-rule="evenodd" d="{compact(blue, hx0, hy0, kk)}"/></svg>')
    open("public/brand/tom-crm.svg", "w").write(svg)
    s = soft(sticker)
    sink, sblue, shalo = curves(mask(s["ink"], 0.45)), curves(mask(s["blue"], 0.5)), curves(mask(s["halo"], 0.5))
    hx0, hy0, hx1, hy1 = bbox([shalo])
    kk = 100 / (hy1 - hy0)
    hw = round((hx1 - hx0) * kk, 1)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {num(hw)} 100">'
           f'<path fill="#fff" d="{compact(shalo, hx0, hy0, kk)}"/>'
           f'<path fill="#0f0f10" fill-rule="evenodd" d="{compact(sink, hx0, hy0, kk)}"/>'
           f'<path fill="#3821F9" fill-rule="evenodd" d="{compact(sblue, hx0, hy0, kk)}"/></svg>')
    open("public/brand/tom-crm-sticker.svg", "w").write(svg)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
