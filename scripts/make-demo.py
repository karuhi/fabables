#!/usr/bin/env python3
"""スクショ用のデモライブラリを作る。

形はすべてこのスクリプトで生成するので、権利の心配なく公開できる。
普段の ~/Fabables と DB には触れない。作ったフォルダを FABABLES_HOME に渡して起動する。

    python3 scripts/make-demo.py              # → build/demo
    python3 scripts/make-demo.py --en         # 英語版 README のスクショ用（モデル名・タグなどを英語に）
    FABABLES_HOME="$PWD/build/demo" npm --prefix desktop run app
"""
import math
import os
import random
import re
import shutil
import sqlite3
import struct
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARGS = [a for a in sys.argv[1:] if a != "--en"]
ENGLISH = "--en" in sys.argv[1:]
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(REPO, "build", "demo")
LIB = os.path.join(OUT, "library")
DAY = 86400 * 1000
NOW = int(time.time() * 1000)
rng = random.Random(7)

# ---------- メッシュ ----------


def ring(n, r_of, z, twist=0.0):
    return [(r_of(a) * math.cos(a + twist), r_of(a) * math.sin(a + twist), z)
            for a in (2 * math.pi * i / n for i in range(n))]


def strip(a, b, closed=True):
    """リング a → b の側面（外向き）"""
    tris = []
    n = len(a)
    for i in range(n if closed else n - 1):
        j = (i + 1) % n
        tris += [(a[i], a[j], b[j]), (a[i], b[j], b[i])]
    return tris


def cap(r, up):
    c = tuple(sum(p[k] for p in r) / len(r) for k in range(3))
    n = len(r)
    return [(c, r[i], r[(i + 1) % n]) if up else (c, r[(i + 1) % n], r[i]) for i in range(n)]


def loft(rings):
    tris = []
    for a, b in zip(rings, rings[1:]):
        tris += strip(a, b)
    return tris + cap(rings[0], False) + cap(rings[-1], True)


def vessel(h, r_fn, wall=2.0, bottom=2.0, n=96, layers=48, twist=0.0):
    """r_fn(t, a) の外形で、底と壁のある器（t は 0〜1 の高さ）"""
    outer, inner = [], []
    for k in range(layers + 1):
        t = k / layers
        tw = twist * t
        outer.append(ring(n, lambda a: r_fn(t, a), h * t, tw))
        zi = bottom + (h - bottom) * t
        ti = zi / h
        inner.append(ring(n, lambda a: max(r_fn(ti, a) - wall, 1), zi, twist * ti))
    tris = []
    for a, b in zip(outer, outer[1:]):
        tris += strip(a, b)
    for a, b in zip(inner, inner[1:]):
        tris += strip(b, a)
    tris += strip(outer[-1], inner[-1])  # 縁
    tris += cap(outer[0], False) + cap(inner[0], True)
    return tris


def triangulate(poly):
    """単純多角形（反時計回り）の耳切り"""
    idx = list(range(len(poly)))
    out = []

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    def inside(p, a, b, c):
        return cross(a, b, p) >= 0 and cross(b, c, p) >= 0 and cross(c, a, p) >= 0

    guard = 0
    while len(idx) > 3 and guard < 10000:
        guard += 1
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if cross(a, b, c) <= 0:
                continue
            if any(inside(poly[m], a, b, c) for m in idx if m not in (i0, i1, i2)):
                continue
            out.append((i0, i1, i2))
            idx.pop(k)
            break
    out.append(tuple(idx))
    return out


def area(poly):
    return sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1]
               for i in range(len(poly))) / 2


def extrude(poly, h, z0=0.0, plane="xy"):
    """2D 多角形を押し出す。plane='xz' なら y 方向へ押し出す（側面の形から作る部品）"""
    if area(poly) < 0:
        poly = poly[::-1]

    def P(u, v, w):
        return (u, v, w) if plane == "xy" else (u, w, v)

    lo = [P(x, y, z0) for x, y in poly]
    hi = [P(x, y, z0 + h) for x, y in poly]
    tris = strip(lo, hi)
    for i, j, k in triangulate(poly):
        tris += [(lo[i], lo[k], lo[j]), (hi[i], hi[j], hi[k])]
    if plane == "xz":  # 軸の入れ替えで向きが反転する
        tris = [(a, c, b) for a, b, c in tris]
    return tris


def ring_extrude(outer, inner, h, z0=0.0):
    """同じ点数の外周と内周の間を押し出す（穴あき）"""
    lo_o = [(x, y, z0) for x, y in outer]
    hi_o = [(x, y, z0 + h) for x, y in outer]
    lo_i = [(x, y, z0) for x, y in inner]
    hi_i = [(x, y, z0 + h) for x, y in inner]
    return strip(lo_o, hi_o) + strip(hi_i, lo_i) + strip(hi_o, hi_i) + strip(lo_i, lo_o)


def box(x0, y0, z0, x1, y1, z1):
    return extrude([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], z1 - z0, z0)


def circle(r, n=64, phase=0.0):
    return [(r * math.cos(phase + 2 * math.pi * i / n), r * math.sin(phase + 2 * math.pi * i / n)) for i in range(n)]


def gear(teeth, module, n_per=8):
    ro, rr = module * (teeth + 2) / 2, module * (teeth - 2.5) / 2
    pts = []
    for i in range(teeth * n_per):
        f = (i % n_per) / n_per
        # 台形の歯：谷 → 斜面 → 歯先 → 斜面
        s = 0 if f < 0.2 else (f - 0.2) / 0.15 if f < 0.35 else 1 if f < 0.65 else (0.8 - f) / 0.15 if f < 0.8 else 0
        r = rr + (ro - rr) * s
        a = 2 * math.pi * i / (teeth * n_per)
        pts.append((r * math.cos(a), r * math.sin(a)))
    return pts


def write_stl(path, tris, name="fabables-demo"):
    with open(path, "wb") as f:
        f.write(name.encode().ljust(80, b"\0"))
        f.write(struct.pack("<I", len(tris)))
        for a, b, c in tris:
            u = [b[k] - a[k] for k in range(3)]
            v = [c[k] - a[k] for k in range(3)]
            nx, ny, nz = u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]
            l = math.sqrt(nx * nx + ny * ny + nz * nz) or 1
            f.write(struct.pack("<12fH", nx / l, ny / l, nz / l, *a, *b, *c, 0))


def write_obj(path, tris):
    with open(path, "w") as f:
        f.write("# Fabables demo\n")
        for t in tris:
            for p in t:
                f.write("v %.4f %.4f %.4f\n" % p)
        for i in range(len(tris)):
            f.write("f %d %d %d\n" % (3 * i + 1, 3 * i + 2, 3 * i + 3))


# ---------- 形 ----------


def hex_cup():
    return vessel(100, lambda t, a: 38 / math.cos(((a + math.pi / 6) % (math.pi / 3)) - math.pi / 6), n=6 * 16, layers=2)


def twist_vase(twist=math.pi / 3):
    return vessel(170, lambda t, a: (34 + 16 * math.sin(math.pi * t * 1.1) - 8 * t) * (1 + 0.08 * math.cos(7 * a)),
                  wall=1.2, bottom=1.6, n=140, layers=80, twist=twist)


def lamp_shade():
    return vessel(140, lambda t, a: (70 - 25 * t) * (1 + 0.12 * abs(math.cos(6 * a))), wall=1.4, n=180, layers=60, twist=math.pi / 4)


def planter():
    return vessel(80, lambda t, a: 46 - 10 * t + (4 if t > 0.86 else 0) + 1.2 * math.cos(24 * a), wall=2.4, bottom=3, n=192, layers=40) \
        + vessel(12, lambda t, a: 38 - 4 * t, wall=3, bottom=2, n=96, layers=2)


def bowl():
    return vessel(55, lambda t, a: 30 + 45 * math.sin(math.pi / 2 * t) ** 0.8, wall=2, bottom=2.4, n=160, layers=50)


def spur_gear():
    return ring_extrude(gear(24, 2.0), circle(4, 24 * 8), 8)


def gear_pair():
    small = [(x + 34, y) for x, y in gear(10, 2.0)]
    return ring_extrude(gear(24, 2.0), circle(4, 24 * 8), 8) + ring_extrude(small, [(x + 34, y) for x, y in circle(3, 80)], 8)


def knob():
    outer = [(r * math.cos(a), r * math.sin(a)) for a, r in
             ((2 * math.pi * i / 240, 15 + 0.9 * ((i // 5) % 2)) for i in range(240))]
    inner = [(min(3 * math.cos(a), 2), 3 * math.sin(a)) for a in (2 * math.pi * i / 240 for i in range(240))]  # D カット
    return ring_extrude(outer, inner, 18) + extrude(circle(14, 120), 3, 18)


def cable_clip():
    arc_o = [(9 * math.cos(a), 9 * math.sin(a) + 9) for a in (math.radians(-60 + 300 * i / 40) for i in range(41))]
    arc_i = [(6.5 * math.cos(a), 6.5 * math.sin(a) + 9) for a in (math.radians(240 - 300 * i / 40) for i in range(41))]
    base = box(-14, -10, 0, 14, 10, 2.4)
    clip = extrude(arc_o + arc_i, 10, plane="xz")
    return base + [tuple((p[0], p[1] - 5, p[2] + 2.4) for p in t) for t in clip]


def phone_stand():
    prof = [(0, 0), (90, 0), (90, 6), (22, 6), (22, 14), (30, 16), (30, 22), (14, 20), (60, 95), (54, 98), (4, 10), (0, 10)]
    return extrude(prof, 70, -35, plane="xz")


def headphone_hook():
    arc = lambda r, a0, a1: [(26 + r * math.cos(math.radians(a0 + (a1 - a0) * i / 24)),
                              50 + r * math.sin(math.radians(a0 + (a1 - a0) * i / 24))) for i in range(25)]
    prof = [(6, 80), (40, 80), (40, 86), (0, 86)] + arc(26, 180, 360) + [(52, 62), (46, 62)] + arc(20, 360, 180)
    return extrude(prof, 24, -12, plane="xz")


def coaster():
    def hexr(r, n=96):
        f = lambda a: r / math.cos(((a + math.pi / 6) % (math.pi / 3)) - math.pi / 6)
        return [(f(a) * math.cos(a), f(a) * math.sin(a)) for a in (2 * math.pi * i / n for i in range(n))]

    tris = extrude(hexr(52), 3) + ring_extrude(hexr(52), hexr(47), 2.5, 3)
    for gx in range(-3, 4):
        for gy in range(-3, 4):
            cx, cy = gx * 13 + (gy % 2) * 6.5, gy * 11.3
            if math.hypot(cx, cy) < 38:
                tris += extrude([(cx + 5 * math.cos(math.pi / 3 * i + math.pi / 6), cy + 5 * math.sin(math.pi / 3 * i + math.pi / 6)) for i in range(6)], 1.2, 3)
    return tris


def desk_tray():
    t = box(0, 0, 0, 180, 90, 2)
    t += box(0, 0, 0, 180, 2, 28) + box(0, 88, 0, 180, 90, 28) + box(0, 0, 0, 2, 90, 28) + box(178, 0, 0, 180, 90, 28)
    t += box(60, 0, 0, 62, 90, 24) + box(120, 0, 0, 122, 90, 24) + box(120, 44, 0, 180, 46, 20)
    return t


def sd_holder():
    t = box(0, 0, 0, 90, 40, 18)
    for i in range(8):
        t += box(6 + i * 10.5, 8, 18, 8.5 + i * 10.5, 32, 19)  # 仕切りの縁
    return t


def spool_holder():
    return vessel(60, lambda t, a: 26 - 6 * t if t > 0.1 else 50, wall=3, bottom=4, n=128, layers=30) \
        + ring_extrude(circle(50, 128), circle(28, 128), 6)


def dice_tray():
    return vessel(30, lambda t, a: 70 / math.cos(((a + math.pi / 8) % (math.pi / 4)) - math.pi / 8), wall=3, bottom=3, n=8 * 12, layers=6)


# ---------- ライブラリ ----------

# (名前, 形, 拡張子, 色, タグ, コレクション, 状態, 評価, 日前, 推奨設定, メモ, G-Code[(名前, 時間, g)])
MODELS = [
    ("ツイストベース", twist_vase, "stl", "#4F8A8B", ["インテリア", "花瓶", "スパイラル"], ["インテリア"], "printed", 5, 3,
     ("0.4mm", "0.2mm", "0%", "1", "PLA", "なし"), "スパイラルモードで一筆書き。マット系 PLA だと積層が目立たない。",
     [("twist_vase_0.2mm_PLA.gcode", "2h 41m 12s", "48.20")]),
    ("六角ペン立て", hex_cup, "stl", "#E07A5F", ["デスク", "収納"], ["デスク周り"], "printed", 4, 10,
     ("0.4mm", "0.2mm", "15%", "3", "PLA", "なし"), "", [("hex_cup_0.2mm.gcode", "3h 05m 40s", "61.03")]),
    ("平歯車 m2 24T", spur_gear, "stl", "#3D5A80", ["機構", "ギア"], ["機構の実験"], "sliced", None, 14,
     ("0.4mm", "0.16mm", "40%", "4", "PETG", "なし"), "穴は 8mm 軸に圧入。", [("spur_gear_24t_petg.gcode", "0h 38m 10s", "7.84")]),
    ("ギアセット 24T + 10T", gear_pair, "3mf_stl", "#3D5A80", ["機構", "gear"], ["機構の実験"], "todo", None, 15,
     ("0.4mm", "0.16mm", "40%", "4", "PETG", "なし"), "", []),
    ("ケーブルクリップ", cable_clip, "stl", "#81B29A", ["デスク", "ケーブル"], ["デスク周り", "ケーブル整理"], "printed", 4, 21,
     ("0.4mm", "0.2mm", "100%", "2", "PETG", "なし"), "10 個まとめて印刷。", [("cable_clip_x10.gcode", "1h 12m 33s", "14.60")]),
    ("スマホスタンド", phone_stand, "stl", "#F2CC8F", ["デスク", "ガジェット"], ["デスク周り", "ギフト候補"], "printed", 5, 26,
     ("0.4mm", "0.2mm", "20%", "3", "PLA", "なし"), "横向きで印刷するとサポート不要。", [("phone_stand_0.2mm.gcode", "4h 18m 02s", "86.41")]),
    ("ランプシェード", lamp_shade, "stl", "#F4F1DE", ["インテリア", "照明"], ["インテリア"], "sliced", None, 30,
     ("0.4mm", "0.2mm", "0%", "1", "PLA", "なし"), "E26 の電球用。白の PLA で光がきれいに透ける。", [("lamp_shade_vase.gcode", "3h 52m 47s", "72.15")]),
    ("多肉植物の鉢", planter, "stl", "#C0603C", ["植物", "インテリア", "planter"], ["インテリア", "ギフト候補"], "printed", 4, 38,
     ("0.4mm", "0.2mm", "15%", "3", "PETG", "なし"), "受け皿つき。底の水抜き穴はあとでドリルで開ける。",
     [("planter_petg.gcode", "5h 20m 15s", "112.90")]),
    ("ヘッドホンハンガー", headphone_hook, "stl", "#3D405B", ["デスク", "ガジェット", "フック"], ["デスク周り"], "todo", None, 44,
     ("0.4mm", "0.2mm", "30%", "4", "PETG", "なし"), "", []),
    ("六角コースター", coaster, "stl", "#6D597A", ["キッチン", "ギフト"], ["ギフト候補"], "printed", 3, 52,
     ("0.4mm", "0.2mm", "20%", "2", "PLA", "なし"), "途中で色替えすると模様が映える。", [("coaster_colorswap.gcode", "1h 03m 50s", "21.08")]),
    ("デスクトレー", desk_tray, "stl", "#98C1D9", ["デスク", "収納"], ["デスク周り"], "sliced", None, 60,
     ("0.4mm", "0.24mm", "15%", "2", "PLA", "なし"), "", [("desk_tray_0.24mm.gcode", "6h 44m 09s", "138.77")]),
    ("つまみ（ローレット）", knob, "obj", "#2B2D42", ["機構", "パーツ"], ["機構の実験"], "printed", 4, 67,
     ("0.4mm", "0.12mm", "50%", "4", "PLA", "なし"), "D カット 6mm 軸用。", [("knob_0.12mm.gcode", "0h 52m 21s", "6.12")]),
    ("SD カードホルダー", sd_holder, "stl", "#EE6C4D", ["収納", "ガジェット"], ["デスク周り"], "todo", None, 75,
     ("0.4mm", "0.2mm", "15%", "3", "PLA", "なし"), "", []),
    ("スプールホルダー", spool_holder, "stl", "#5E548E", ["プリンター", "パーツ"], [], "printed", 5, 88,
     ("0.4mm", "0.24mm", "25%", "4", "PETG", "なし"), "", [("spool_holder_petg.gcode", "3h 30m 00s", "74.50")]),
    ("ボウル", bowl, "stl", "#A3B18A", ["キッチン", "インテリア"], ["インテリア"], "todo", None, 96,
     ("0.4mm", "0.2mm", "15%", "3", "PLA", "なし"), "", []),
    ("ダイストレー", dice_tray, "stl", "#9A031E", ["ゲーム", "収納"], ["ギフト候補"], "sliced", None, 104,
     ("0.4mm", "0.2mm", "15%", "3", "PLA", "なし"), "", [("dice_tray_0.2mm.gcode", "2h 08m 26s", "44.32")]),
]

COLLECTIONS = [("デスク周り", None), ("ケーブル整理", "デスク周り"), ("インテリア", None), ("ギフト候補", None), ("機構の実験", None)]
PRINTERS = [("リビングの 1 号機", "0.4mm", 12.0, "造形サイズ 220 × 220 × 220 mm"), ("作業部屋の 2 号機", "0.4mm", 18.0, "造形サイズ 256 × 256 × 256 mm")]
FILAMENTS = [  # (ブランド, 素材, 色名, hex, スプール, 密度)
    ("Basic", "PLA", "マットホワイト", "#F2F0EB", 1000, 1.24),
    ("Basic", "PLA", "テラコッタ", "#C0603C", 1000, 1.24),
    ("Basic", "PLA", "セージグリーン", "#A3B18A", 1000, 1.24),
    ("Tough", "PETG", "ネイビー", "#3D5A80", 1000, 1.27),
    ("Tough", "PETG", "クリア", "#DDE7EE", 1000, 1.27),
    ("Basic", "PLA", "チャコール", "#2B2D42", 250, 1.24),
]

# --en のときの置き換え（データの日本語 → 英語）
EN = {
    "ツイストベース": "Twist vase", "六角ペン立て": "Hex pen cup", "平歯車 m2 24T": "Spur gear m2 24T", "ギアセット 24T + 10T": "Gear set 24T + 10T",
    "ケーブルクリップ": "Cable clip", "スマホスタンド": "Phone stand", "ランプシェード": "Lamp shade", "多肉植物の鉢": "Succulent planter",
    "ヘッドホンハンガー": "Headphone hanger", "六角コースター": "Hex coaster", "デスクトレー": "Desk tray", "つまみ（ローレット）": "Knurled knob",
    "SD カードホルダー": "SD card holder", "スプールホルダー": "Spool holder", "ボウル": "Bowl", "ダイストレー": "Dice tray",
    "インテリア": "interior", "花瓶": "vase", "スパイラル": "spiral", "デスク": "desk", "収納": "storage", "機構": "mechanism", "ギア": "gears",
    "ケーブル": "cable", "ガジェット": "gadget", "照明": "lighting", "植物": "plants", "フック": "hook", "キッチン": "kitchen", "ギフト": "gift",
    "パーツ": "parts", "プリンター": "printer", "ゲーム": "games",
    "デスク周り": "Desk setup", "ケーブル整理": "Cable management", "ギフト候補": "Gift ideas", "機構の実験": "Mechanism experiments",
    "リビングの 1 号機": "Living room #1", "作業部屋の 2 号機": "Workshop #2",
    "造形サイズ 220 × 220 × 220 mm": "Build volume 220 × 220 × 220 mm", "造形サイズ 256 × 256 × 256 mm": "Build volume 256 × 256 × 256 mm",
    "マットホワイト": "Matte white", "テラコッタ": "Terracotta", "セージグリーン": "Sage green", "ネイビー": "Navy", "クリア": "Clear", "チャコール": "Charcoal",
    "なし": "None",
    "スパイラルモードで一筆書き。マット系 PLA だと積層が目立たない。": "Printed in spiral (vase) mode. Matte PLA hides the layer lines.",
    "穴は 8mm 軸に圧入。": "The bore is a press fit for an 8 mm shaft.",
    "10 個まとめて印刷。": "Printed 10 at once.",
    "横向きで印刷するとサポート不要。": "Print it on its side and no supports are needed.",
    "E26 の電球用。白の PLA で光がきれいに透ける。": "For an E26 bulb. White PLA diffuses the light nicely.",
    "受け皿つき。底の水抜き穴はあとでドリルで開ける。": "Comes with a saucer. Drill the drainage hole afterwards.",
    "途中で色替えすると模様が映える。": "A color change partway through makes the pattern pop.",
    "D カット 6mm 軸用。": "For a 6 mm D-shaft.",
    "1 層目が剥がれた": "First layer came loose", "途中でノズル詰まり": "Nozzle clogged midway", "反りで角が浮いた": "Corners lifted from warping",
    "ねじりを強くした版。": "Version with a stronger twist.",
}


def L(v):
    """--en なら EN で置き換える（タプル・リストの中も）。"""
    if not ENGLISH:
        return v
    if isinstance(v, str):
        return EN.get(v, v)
    if isinstance(v, (list, tuple)):
        return type(v)(L(x) for x in v)
    return v


MODELS, COLLECTIONS, PRINTERS, FILAMENTS = L(MODELS), L(COLLECTIONS), L(PRINTERS), L(FILAMENTS)


def folder(name):
    return re.sub(r'[/\\:*?"<>|]', "-", name)[:80]


def secs(t):
    h, m, s = (int(x) for x in re.findall(r"\d+", t))
    return h * 3600 + m * 60 + s


def write_gcode(path, time_s, grams, layer):
    with open(path, "w") as f:
        f.write("; generated by Fabables demo (not a real print)\n")
        f.write(f"; estimated printing time (normal mode) = {time_s}\n")
        f.write(f"; total filament weight [g] : {grams}\n")
        f.write(f"; layer_height = {layer.rstrip('m')}\n")
        f.write("G28\nG90\nM83\n")
        for i in range(400):
            f.write(f"G1 X{100 + 30 * math.cos(i / 10):.3f} Y{100 + 30 * math.sin(i / 10):.3f} E0.0321\n")
        f.write("M84\n")


def main():
    if os.path.exists(OUT):
        shutil.rmtree(OUT)
    os.makedirs(LIB)
    schema = re.search(r'const SCHEMA: &str = r#"(.*?)"#;', open(os.path.join(REPO, "desktop/src-tauri/src/db.rs")).read(), re.S).group(1)
    db = sqlite3.connect(os.path.join(OUT, "fabables.sqlite"))
    db.executescript(schema)
    c = db.cursor()

    def ins(table, **kw):
        c.execute(f"INSERT INTO {table} ({','.join(kw)}) VALUES ({','.join('?' * len(kw))})", list(kw.values()))
        return c.lastrowid

    tag_ids, col_ids = {}, {}
    for name, parent in COLLECTIONS:
        col_ids[name] = ins("collections", name=name, created_at=NOW - 120 * DAY, parent_id=col_ids.get(parent))
    printer_ids = [ins("printers", name=n, nozzle=z, volumetric_speed=v, notes=no, created_at=NOW - 200 * DAY) for n, z, v, no in PRINTERS]
    fil_ids = [ins("filaments", brand=b, material=m, color_name=cn, color_hex=hx, spool_grams=sg, remaining_grams=sg,
                   density=d, created_at=NOW - 150 * DAY) for b, m, cn, hx, sg, d in FILAMENTS]
    used = {f: 0.0 for f in fil_ids}

    model_ids = {}
    for (name, shape, ext, color, tags, cols, status, rating, ago, rec, notes, gcodes) in MODELS:
        fn = folder(name)
        os.makedirs(os.path.join(LIB, fn, "models"))
        created = NOW - ago * DAY - rng.randint(0, 8) * 3600 * 1000
        printed_at = created + rng.randint(1, 3) * DAY if status == "printed" else None
        mid = ins("models", name=name, designer="", notes=notes, nozzle=rec[0], layer_height=rec[1], infill=rec[2], perimeters=rec[3],
                  material=rec[4], supports=rec[5], folder_name=fn, created_at=created, status=status, printed_at=printed_at,
                  rating=rating, preview_color=color)
        model_ids[name] = mid
        tris = shape()
        base = re.sub(r"[^0-9a-z]+", "_", shape.__name__)
        files = []
        if ext == "obj":
            files.append(f"{base}.obj")
            write_obj(os.path.join(LIB, fn, "models", files[-1]), tris)
        else:
            files.append(f"{base}.stl")
            write_stl(os.path.join(LIB, fn, "models", files[-1]), tris)
        for f in files:
            ins("files", model_id=mid, file_name=f, kind="model", size=os.path.getsize(os.path.join(LIB, fn, "models", f)), added_at=created)
        gids = []
        if gcodes:
            os.makedirs(os.path.join(LIB, fn, "gcode"))
        for gname, t, g in gcodes:
            p = os.path.join(LIB, fn, "gcode", gname)
            write_gcode(p, t, g, rec[1])
            gids.append((ins("files", model_id=mid, file_name=gname, kind="gcode", size=os.path.getsize(p), added_at=created + 3600 * 1000,
                             print_time=t, filament=f"{g} g"), t, g))
        for t in tags:
            if t not in tag_ids:
                tag_ids[t] = ins("tags", name=t, created_at=created)
            ins("model_tags", model_id=mid, tag_id=tag_ids[t])
        for col in cols:
            ins("collection_models", collection_id=col_ids[col], model_id=mid)
        # 印刷記録（印刷済みは 1〜3 回、たまに失敗）
        if status == "printed" and gids:
            gid, t, g = gids[0]
            fil = rng.choice([fid for fid, f in zip(fil_ids, FILAMENTS) if f[1] == rec[4]])
            n = rng.choice([1, 1, 2, 3])
            for k in range(n):
                ok = not (k == 0 and n > 1 and rng.random() < 0.6)
                frac = 1.0 if ok else rng.uniform(0.15, 0.5)
                grams = round(float(g) * frac, 1)
                used[fil] += grams
                ins("records", date=printed_at + k * DAY // 2, model_id=mid, gcode_id=gid, printer_id=rng.choice(printer_ids), filament_id=fil,
                    grams=grams, seconds=int(secs(t) * frac), succeeded=1 if ok else 0,
                    note="" if ok else L(rng.choice(["1 層目が剥がれた", "途中でノズル詰まり", "反りで角が浮いた"])))

    # バージョン（派生）: ツイストベースの v2
    p = model_ids[L("ツイストベース")]
    fn = folder(L("ツイストベース") + " v2")
    os.makedirs(os.path.join(LIB, fn, "models"))
    write_stl(os.path.join(LIB, fn, "models", "twist_vase_v2.stl"), twist_vase(math.pi * 0.9))
    v2 = ins("models", name=L("ツイストベース"), designer="", notes=L("ねじりを強くした版。"), nozzle="0.4mm", layer_height="0.2mm", infill="0%",
             perimeters="1", material="PLA", supports=L("なし"), folder_name=fn, created_at=NOW - 1 * DAY, status="todo", rating=None,
             preview_color="#2A9D8F", parent_id=p, version_label="v2")
    ins("files", model_id=v2, file_name="twist_vase_v2.stl", kind="model", size=os.path.getsize(os.path.join(LIB, fn, "models", "twist_vase_v2.stl")), added_at=NOW - DAY)
    for t in L(["インテリア", "花瓶"]):
        ins("model_tags", model_id=v2, tag_id=tag_ids[t])
    ins("collection_models", collection_id=col_ids[L("インテリア")], model_id=v2)

    # 重複の例: コースターを別名でもう一度取り込んだ
    fn = folder("hex coaster (copy)")
    os.makedirs(os.path.join(LIB, fn, "models"))
    shutil.copy(os.path.join(LIB, folder(L("六角コースター")), "models", "coaster.stl"), os.path.join(LIB, fn, "models", "coaster.stl"))
    dup = ins("models", name="hex coaster (copy)", folder_name=fn, created_at=NOW - 2 * DAY, status="todo", preview_color="#6D597A")
    ins("files", model_id=dup, file_name="coaster.stl", kind="model", size=os.path.getsize(os.path.join(LIB, fn, "models", "coaster.stl")), added_at=NOW - 2 * DAY)

    for fid, g in used.items():
        c.execute("UPDATE filaments SET remaining_grams = spool_grams - ? WHERE id = ?", (round(g, 1), fid))
    db.commit()
    db.close()
    print(f"demo library: {OUT}")
    print(f'run: FABABLES_HOME="{OUT}" npm --prefix desktop run app')


if __name__ == "__main__":
    main()
