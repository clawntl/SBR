# Small helpers for the docs' SVG diagrams: one look for all of them.
import re
from xml.sax.saxutils import escape
FONT = 'font-family="Segoe UI, system-ui, -apple-system, Helvetica, Arial, sans-serif"'
INK, MUTED, LINE = "#1f2328", "#57606a", "#d0d7de"
COL = {  # stroke, fill
    "blue": ("#0969da", "#ddf4ff"), "green": ("#1a7f37", "#dafbe1"), "orange": ("#bc4c00", "#fff1e5"),
    "purple": ("#8250df", "#fbefff"), "grey": ("#57606a", "#f6f8fa"), "red": ("#cf222e", "#ffebe9"),
    "yellow": ("#9a6700", "#fff8c5"),
}
import os
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "docs", "images", "")

def rich(t, size):
    """Text with subscripts written x_{ref} and superscripts x^{2}, in one text element (so nothing after them can
    drift into them). dy moves the baseline and the next piece moves it back."""
    out, pos, shift = [], 0, 0.0
    for m in re.finditer(r"([_^])\{([^}]*)\}", t):
        if m.start() > pos:
            out.append(f'<tspan dy="{-shift:g}">{escape(t[pos:m.start()])}</tspan>' if shift else escape(t[pos:m.start()]))
            shift = 0.0
        d = round(size * (0.3 if m.group(1) == "_" else -0.4), 1)
        out.append(f'<tspan dy="{d - shift:g}" font-size="{size * 0.72:.1f}">{escape(m.group(2))}</tspan>')
        shift = d
        pos = m.end()
    if pos < len(t) or shift:
        out.append(f'<tspan dy="{-shift:g}">{escape(t[pos:])}</tspan>' if shift else escape(t[pos:]))
    return "".join(out)

class Svg:
    def __init__(s, w, h, title, sub=None):
        s.w, s.h, s.parts = w, h, []
        s.parts.append(f'<rect x="1" y="1" width="{w-2}" height="{h-2}" rx="14" fill="#ffffff" stroke="{LINE}"/>')
        s.text(26, 40, title, 20, INK, 700)
        if sub: s.text(26, 63, sub, 14, MUTED)
    def add(s, x): s.parts.append(x)
    def text(s, x, y, t, size=14, col=INK, weight=400, anchor="start", italic=False):
        st = ' font-style="italic"' if italic else ""
        s.add(f'<text x="{x}" y="{y}" font-size="{size}" fill="{col}" font-weight="{weight}" text-anchor="{anchor}"{st}>{rich(t, size)}</text>')
    def box(s, x, y, w, h, title, lines=(), col="blue", dashed=False, align="middle", size=15, rx=10):
        st, fl = COL[col]
        d = ' stroke-dasharray="6 4"' if dashed else ""
        s.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fl}" stroke="{st}" stroke-width="1.6"{d}/>')
        n = (1 if title else 0) + len(lines)
        lh = 20 if any("_{" in l for l in lines) else 18
        y0 = y + h / 2 - (n - 1) * lh / 2 + 5
        tx = x + w / 2 if align == "middle" else x + 14
        i = 0
        if title:
            s.text(tx, y0, title, size, st if col != "grey" else INK, 650, align); i = 1
        for k, l in enumerate(lines):
            s.text(tx, y0 + (i + k) * lh, l, 13, MUTED, 400, align)
    def group(s, x, y, w, h, label, col="grey"):
        st, fl = COL[col]
        s.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="14" fill="none" stroke="{st}" stroke-width="1.4" stroke-dasharray="7 5"/>')
        s.text(x + 14, y + 22, label, 13.5, st, 650)
    def arrow(s, pts, col="blue", both=False, dashed=False, width=2, head=True):
        st = COL[col][0] if col in COL else col
        d = "M" + "L".join(f"{x} {y}" for x, y in pts)
        da = ' stroke-dasharray="6 5"' if dashed else ""
        m = f' marker-end="url(#h-{col})"' if head else ""
        ms = f' marker-start="url(#h-{col})"' if both else ""
        s.add(f'<path d="{d}" fill="none" stroke="{st}" stroke-width="{width}" stroke-linejoin="round"{da}{m}{ms}/>')
    def circle(s, x, y, r, col="blue", label=None):
        st, fl = COL[col]
        s.add(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fl}" stroke="{st}" stroke-width="2"/>')
        if label: s.text(x, y + 6, label, 17, st, 700, "middle")
    def legend(s, x, y, items):
        for name, col, kind in items:
            st = COL[col][0]
            if kind == "line":
                s.add(f'<path d="M{x} {y-5}h26" stroke="{st}" stroke-width="2.4"/>')
            else:
                s.add(f'<rect x="{x}" y="{y-13}" width="22" height="16" rx="4" fill="{COL[col][1]}" stroke="{st}" stroke-width="1.5"/>')
            s.text(x + 34, y, name, 13, MUTED)
            x += 34 + len(name) * 6.6 + 30
    def save(s, name):
        defs = "".join(f'<marker id="h-{k}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0.8L9 5L0 9.2z" fill="{v[0]}"/></marker>' for k, v in COL.items())
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s.w} {s.h}" width="{s.w}" {FONT}><defs>{defs}</defs>\n' + "\n".join(s.parts) + "\n</svg>\n"
        open(OUT + name, "w", encoding="utf-8", newline="\n").write(svg)
