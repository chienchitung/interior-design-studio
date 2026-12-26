#!/usr/bin/env python3
"""
Phase 3 Part 1 — Multi-style Synthetic Taiwanese Floor-Plan Dataset Generator.

Generates CC0-owned, pixel-accurate training & benchmark data for floor-plan
understanding (walls, doors, windows, rooms, scale, and 2D furniture symbols)
across 5 realistic residential topologies and 5 real-world drawing styles.

Outputs under <out>:
  - images/<id>.png       Rendered 960x960 RGB floor plan
  - masks/<id>.png        1-channel semantic segmentation mask:
                            0=background, 1=wall, 2=door, 3=window, 4=room, 5=furniture
  - annotations/<id>.json Exact cm/px ground truth for walls, openings, rooms & furniture
  - dataset.json          Master manifest with deterministic train/val/test split

Usage:
  python3 scripts/learning/synthetic/generate_dataset.py --out /tmp/synth-plans --count 100 --seed 2026
"""

from __future__ import annotations

import argparse
import datetime
import json
import math
import random
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PIL import Image, ImageDraw, ImageFilter

STYLES = (
    "cad_clean",
    "cad_double_line",
    "agency_color",
    "pastel_promo",
    "scanned_noisy",
)

TOPOLOGIES = (
    "studio_1r",
    "apt_1br",
    "apt_2br",
    "apt_2br_l",
    "apt_3br_2bath",
)

# Semantic mask class IDs (aligned for Phase 3 Part 2 ONNX/PyTorch segmentation)
MASK_BG = 0
MASK_WALL = 1
MASK_DOOR = 2
MASK_WINDOW = 3
MASK_ROOM = 4
MASK_FURNITURE = 5


@dataclass
class WallCm:
    id: str
    x1: float
    y1: float
    x2: float
    y2: float
    thickness: float
    is_exterior: bool = False


@dataclass
class OpeningCm:
    id: str
    kind: str  # "door" | "window"
    cx: float
    cy: float
    span: float
    orientation: str  # "h" | "v"
    swing_dir: int = 1  # +1 or -1 perpendicular swing


@dataclass
class RoomCm:
    id: str
    name: str
    room_type: str
    polygon: List[Tuple[float, float]]


@dataclass
class FurnitureCm:
    kind: str
    room_id: str
    x1: float
    y1: float
    x2: float
    y2: float


@dataclass
class PlanSpec:
    topology: str
    walls: List[WallCm] = field(default_factory=list)
    openings: List[OpeningCm] = field(default_factory=list)
    rooms: List[RoomCm] = field(default_factory=list)
    furniture: List[FurnitureCm] = field(default_factory=list)


def rect_poly(x1: float, y1: float, x2: float, y2: float) -> List[Tuple[float, float]]:
    return [(x1, y1), (x2, y1), (x2, y2), (x1, y2)]


def poly_area_sqm(poly: List[Tuple[float, float]]) -> float:
    area = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        area += x1 * y2 - x2 * y1
    return round(abs(area) * 0.5 / 10000.0, 2)


def add_room_furniture(
    rng: random.Random,
    spec: PlanSpec,
    room_id: str,
    room_type: str,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
) -> None:
    """Places realistic, non-overlapping 2D furniture boxes inside a room rectangle (cm)."""
    pad = 22.0
    w = (x2 - x1) - 2 * pad
    h = (y2 - y1) - 2 * pad
    if w < 100 or h < 100:
        return

    if room_type in ("living", "combined"):
        # Sofa along top/left interior + coffee table + dining table if large
        sofa_w = min(rng.uniform(200, 250), w * 0.62)
        sofa_d = rng.uniform(82, 92)
        sx1 = x1 + pad + rng.uniform(10, max(12, w * 0.12))
        sy1 = y1 + pad + 8
        spec.furniture.append(FurnitureCm("living_sofa", room_id, sx1, sy1, sx1 + sofa_w, sy1 + sofa_d))
        if h > 240:
            tw = min(115.0, sofa_w * 0.5)
            td = 62.0
            tx1 = sx1 + (sofa_w - tw) * 0.5
            ty1 = sy1 + sofa_d + 44
            spec.furniture.append(FurnitureCm("living_coffee_table", room_id, tx1, ty1, tx1 + tw, ty1 + td))
        if w > 360 and h > 300:
            dw, dd = 140.0, 86.0
            dx2 = x2 - pad - 14
            dy2 = y2 - pad - 18
            spec.furniture.append(FurnitureCm("dining_set", room_id, dx2 - dw, dy2 - dd, dx2, dy2))
    elif room_type == "bedroom":
        bed_w = min(rng.uniform(155, 185), w * 0.62)
        bed_d = min(rng.uniform(195, 210), h * 0.65)
        bx1 = x1 + pad + (w - bed_w) * 0.5
        by1 = y1 + pad + 6
        spec.furniture.append(FurnitureCm("bedroom_bed", room_id, bx1, by1, bx1 + bed_w, by1 + bed_d))
        if w - bed_w > 95:
            spec.furniture.append(FurnitureCm("wardrobe", room_id, x2 - pad - 58, y1 + pad + 14, x2 - pad, y1 + pad + 144))
    elif room_type == "bathroom":
        spec.furniture.append(FurnitureCm("bath_toilet", room_id, x1 + pad, y1 + pad, x1 + pad + 42, y1 + pad + 68))
        if w > 145:
            spec.furniture.append(FurnitureCm("bath_vanity", room_id, x2 - pad - 76, y1 + pad, x2 - pad, y1 + pad + 48))
        if h > 190 and w > 155:
            spec.furniture.append(FurnitureCm("bath_tub", room_id, x1 + pad, y2 - pad - 74, x2 - pad, y2 - pad))
    elif room_type == "kitchen":
        spec.furniture.append(FurnitureCm("kitchen_hob", room_id, x1 + pad, y1 + pad, x1 + pad + 75, y1 + pad + 60))
        if w > 180:
            spec.furniture.append(FurnitureCm("kitchen_sink", room_id, x1 + pad + 82, y1 + pad, x1 + pad + 162, y1 + pad + 60))
    elif room_type == "office":
        spec.furniture.append(FurnitureCm("office_desk", room_id, x1 + pad + 10, y1 + pad + 6, x1 + pad + 135, y1 + pad + 72))


def build_topology(rng: random.Random, topology: str) -> PlanSpec:
    """Synthesizes a watertight multi-room Taiwanese apartment layout in centimeters."""
    ext_t = rng.uniform(15.0, 21.0)
    int_t = rng.uniform(10.0, 14.0)
    door_w = rng.uniform(82.0, 92.0)
    entry_w = rng.uniform(92.0, 104.0)
    win_w = rng.uniform(130.0, 190.0)
    spec = PlanSpec(topology=topology)

    if topology == "studio_1r":
        w = rng.uniform(520, 640)
        h = rng.uniform(420, 520)
        bath_w = rng.uniform(165, 215)
        bath_h = rng.uniform(195, 240)
        # Exterior perimeter
        spec.walls = [
            WallCm("w_top", 0, 0, w, 0, ext_t, True),
            WallCm("w_bot", 0, h, w, h, ext_t, True),
            WallCm("w_left", 0, 0, 0, h, ext_t, True),
            WallCm("w_right", w, 0, w, h, ext_t, True),
            # Bath corner partition (top-right)
            WallCm("w_bath_l", w - bath_w, 0, w - bath_w, bath_h, int_t),
            WallCm("w_bath_b", w - bath_w, bath_h, w, bath_h, int_t),
        ]
        spec.openings = [
            OpeningCm("o_entry", "door", w * 0.28, h, entry_w, "h", -1),
            OpeningCm("o_bath", "door", w - bath_w, bath_h * 0.62, door_w * 0.9, "v", -1),
            OpeningCm("o_win1", "window", (w - bath_w) * 0.48, 0, min(win_w, (w - bath_w) * 0.55), "h"),
            OpeningCm("o_win2", "window", 0, h * 0.48, min(win_w, h * 0.42), "v"),
        ]
        spec.rooms = [
            RoomCm("r_studio", "套房起居區", "combined", [(0, 0), (w - bath_w, 0), (w - bath_w, bath_h), (w, bath_h), (w, h), (0, h)]),
            RoomCm("r_bath", "衛浴", "bathroom", rect_poly(w - bath_w, 0, w, bath_h)),
        ]
        add_room_furniture(rng, spec, "r_studio", "combined", 0, 0, w - bath_w, h)
        add_room_furniture(rng, spec, "r_bath", "bathroom", w - bath_w, 0, w, bath_h)

    elif topology == "apt_1br":
        living_w = rng.uniform(340, 440)
        bed_w = rng.uniform(300, 380)
        w = living_w + bed_w
        h = rng.uniform(460, 580)
        bath_h = rng.uniform(180, 225)
        spec.walls = [
            WallCm("w_top", 0, 0, w, 0, ext_t, True),
            WallCm("w_bot", 0, h, w, h, ext_t, True),
            WallCm("w_left", 0, 0, 0, h, ext_t, True),
            WallCm("w_right", w, 0, w, h, ext_t, True),
            WallCm("w_mid", living_w, 0, living_w, h, int_t),
            WallCm("w_bath", living_w, h - bath_h, w, h - bath_h, int_t),
        ]
        spec.openings = [
            OpeningCm("o_entry", "door", living_w * 0.36, h, entry_w, "h", -1),
            OpeningCm("o_bed", "door", living_w, (h - bath_h) * 0.55, door_w, "v", 1),
            OpeningCm("o_bath", "door", living_w, h - bath_h * 0.50, door_w * 0.88, "v", 1),
            OpeningCm("o_win_l", "window", living_w * 0.50, 0, min(win_w, living_w * 0.52), "h"),
            OpeningCm("o_win_b", "window", living_w + bed_w * 0.52, 0, min(win_w, bed_w * 0.52), "h"),
        ]
        spec.rooms = [
            RoomCm("r_living", "客餐廚空間", "combined", rect_poly(0, 0, living_w, h)),
            RoomCm("r_bed", "主臥室", "bedroom", rect_poly(living_w, 0, w, h - bath_h)),
            RoomCm("r_bath", "衛浴", "bathroom", rect_poly(living_w, h - bath_h, w, h)),
        ]
        add_room_furniture(rng, spec, "r_living", "combined", 0, 0, living_w, h)
        add_room_furniture(rng, spec, "r_bed", "bedroom", living_w, 0, w, h - bath_h)
        add_room_furniture(rng, spec, "r_bath", "bathroom", living_w, h - bath_h, w, h)

    elif topology == "apt_2br":
        living_w = rng.uniform(360, 460)
        right_w = rng.uniform(310, 390)
        w = living_w + right_w
        bed1_h = rng.uniform(290, 360)
        bath_h = rng.uniform(170, 215)
        bed2_h = rng.uniform(250, 310)
        h = bed1_h + bath_h + bed2_h
        spec.walls = [
            WallCm("w_top", 0, 0, w, 0, ext_t, True),
            WallCm("w_bot", 0, h, w, h, ext_t, True),
            WallCm("w_left", 0, 0, 0, h, ext_t, True),
            WallCm("w_right", w, 0, w, h, ext_t, True),
            WallCm("w_mid", living_w, 0, living_w, h, int_t),
            WallCm("w_r1", living_w, bed1_h, w, bed1_h, int_t),
            WallCm("w_r2", living_w, bed1_h + bath_h, w, bed1_h + bath_h, int_t),
        ]
        spec.openings = [
            OpeningCm("o_entry", "door", living_w * 0.38, h, entry_w, "h", -1),
            OpeningCm("o_bed1", "door", living_w, bed1_h * 0.55, door_w, "v", 1),
            OpeningCm("o_bath", "door", living_w, bed1_h + bath_h * 0.50, door_w * 0.88, "v", 1),
            OpeningCm("o_bed2", "door", living_w, bed1_h + bath_h + bed2_h * 0.48, door_w, "v", 1),
            OpeningCm("o_win1", "window", living_w * 0.50, 0, min(win_w, living_w * 0.52), "h"),
            OpeningCm("o_win2", "window", living_w + right_w * 0.50, 0, min(win_w, right_w * 0.52), "h"),
            OpeningCm("o_win3", "window", w, bed1_h + bath_h + bed2_h * 0.50, min(win_w * 0.85, bed2_h * 0.50), "v"),
        ]
        spec.rooms = [
            RoomCm("r_living", "客餐廚空間", "combined", rect_poly(0, 0, living_w, h)),
            RoomCm("r_master", "主臥室", "bedroom", rect_poly(living_w, 0, w, bed1_h)),
            RoomCm("r_bath", "衛浴", "bathroom", rect_poly(living_w, bed1_h, w, bed1_h + bath_h)),
            RoomCm("r_bed2", "次臥室", "bedroom", rect_poly(living_w, bed1_h + bath_h, w, h)),
        ]
        add_room_furniture(rng, spec, "r_living", "combined", 0, 0, living_w, h)
        add_room_furniture(rng, spec, "r_master", "bedroom", living_w, 0, w, bed1_h)
        add_room_furniture(rng, spec, "r_bath", "bathroom", living_w, bed1_h, w, bed1_h + bath_h)
        add_room_furniture(rng, spec, "r_bed2", "bedroom", living_w, bed1_h + bath_h, w, h)

    elif topology == "apt_2br_l":
        # Non-rectangular L-shaped Taiwanese apartment with notched corner balcony cutout
        left_w = rng.uniform(350, 440)
        right_w = rng.uniform(320, 400)
        top_h = rng.uniform(320, 380)
        bot_h = rng.uniform(280, 340)
        w = left_w + right_w
        h = top_h + bot_h
        bath_w = rng.uniform(175, 220)
        # Cutout is bottom-right notch (left_w + bath_w .. w, top_h .. h)
        notch_x = left_w + bath_w
        spec.walls = [
            WallCm("w_top", 0, 0, w, 0, ext_t, True),
            WallCm("w_left", 0, 0, 0, h, ext_t, True),
            WallCm("w_bot_l", 0, h, notch_x, h, ext_t, True),
            WallCm("w_notch_v", notch_x, top_h, notch_x, h, ext_t, True),
            WallCm("w_notch_h", notch_x, top_h, w, top_h, ext_t, True),
            WallCm("w_right_t", w, 0, w, top_h, ext_t, True),
            # Interior walls
            WallCm("w_mid", left_w, 0, left_w, h, int_t),
            WallCm("w_bath_t", left_w, top_h, notch_x, top_h, int_t),
            WallCm("w_bed2_h", 0, top_h, left_w, top_h, int_t),
        ]
        spec.openings = [
            OpeningCm("o_entry", "door", left_w * 0.45, h, entry_w, "h", -1),
            OpeningCm("o_master", "door", left_w, top_h * 0.62, door_w, "v", 1),
            OpeningCm("o_bath", "door", left_w, top_h + bot_h * 0.48, door_w * 0.88, "v", 1),
            OpeningCm("o_bed2", "door", left_w * 0.68, top_h, door_w, "h", 1),
            OpeningCm("o_win1", "window", left_w * 0.48, 0, min(win_w, left_w * 0.50), "h"),
            OpeningCm("o_win2", "window", left_w + right_w * 0.52, 0, min(win_w, right_w * 0.50), "h"),
        ]
        spec.rooms = [
            RoomCm("r_living", "客廳", "living", rect_poly(0, 0, left_w, top_h)),
            RoomCm("r_master", "主臥室", "bedroom", rect_poly(left_w, 0, w, top_h)),
            RoomCm("r_bed2", "書房兼次臥", "office", rect_poly(0, top_h, left_w, h)),
            RoomCm("r_bath", "衛浴", "bathroom", rect_poly(left_w, top_h, notch_x, h)),
        ]
        add_room_furniture(rng, spec, "r_living", "living", 0, 0, left_w, top_h)
        add_room_furniture(rng, spec, "r_master", "bedroom", left_w, 0, w, top_h)
        add_room_furniture(rng, spec, "r_bed2", "office", 0, top_h, left_w, h)
        add_room_furniture(rng, spec, "r_bath", "bathroom", left_w, top_h, notch_x, h)

    else:  # apt_3br_2bath
        c1 = rng.uniform(330, 410)
        c2 = rng.uniform(250, 310)
        c3 = rng.uniform(310, 380)
        w = c1 + c2 + c3
        r1 = rng.uniform(300, 360)
        r2 = rng.uniform(270, 330)
        h = r1 + r2
        spec.walls = [
            WallCm("w_top", 0, 0, w, 0, ext_t, True),
            WallCm("w_bot", 0, h, w, h, ext_t, True),
            WallCm("w_left", 0, 0, 0, h, ext_t, True),
            WallCm("w_right", w, 0, w, h, ext_t, True),
            WallCm("w_v1", c1, 0, c1, h, int_t),
            WallCm("w_v2", c1 + c2, 0, c1 + c2, h, int_t),
            WallCm("w_h_left", 0, r1, c1, r1, int_t),
            WallCm("w_h_right", c1 + c2, r1, w, r1, int_t),
        ]
        spec.openings = [
            OpeningCm("o_entry", "door", c1 + c2 * 0.50, h, entry_w, "h", -1),
            OpeningCm("o_living", "door", c1, r1 * 0.55, door_w, "v", -1),
            OpeningCm("o_kitch", "door", c1, r1 + r2 * 0.50, door_w, "v", -1),
            OpeningCm("o_master", "door", c1 + c2, r1 * 0.52, door_w, "v", 1),
            OpeningCm("o_bed2", "door", c1 + c2, r1 + r2 * 0.52, door_w, "v", 1),
            OpeningCm("o_win1", "window", c1 * 0.50, 0, min(win_w, c1 * 0.50), "h"),
            OpeningCm("o_win2", "window", c1 + c2 * 0.50, 0, min(win_w * 0.85, c2 * 0.55), "h"),
            OpeningCm("o_win3", "window", c1 + c2 + c3 * 0.50, 0, min(win_w, c3 * 0.50), "h"),
        ]
        spec.rooms = [
            RoomCm("r_living", "客廳", "living", rect_poly(0, 0, c1, r1)),
            RoomCm("r_kitchen", "廚房", "kitchen", rect_poly(0, r1, c1, h)),
            RoomCm("r_dining", "餐聽與廊道", "combined", rect_poly(c1, 0, c1 + c2, h)),
            RoomCm("r_master", "主臥室", "bedroom", rect_poly(c1 + c2, 0, w, r1)),
            RoomCm("r_bed2", "次臥室", "bedroom", rect_poly(c1 + c2, r1, w, h)),
        ]
        add_room_furniture(rng, spec, "r_living", "living", 0, 0, c1, r1)
        add_room_furniture(rng, spec, "r_kitchen", "kitchen", 0, r1, c1, h)
        add_room_furniture(rng, spec, "r_master", "bedroom", c1 + c2, 0, w, r1)
        add_room_furniture(rng, spec, "r_bed2", "bedroom", c1 + c2, r1, w, h)

    return spec


def transform_point(
    x: float, y: float, max_x: float, max_y: float, rot_deg: int, flip_x: bool
) -> Tuple[float, float]:
    if flip_x:
        x = max_x - x
    if rot_deg == 90:
        return (max_y - y, x)
    if rot_deg == 180:
        return (max_x - x, max_y - y)
    if rot_deg == 270:
        return (y, max_x - x)
    return (x, y)


def transform_spec(spec: PlanSpec, rot_deg: int, flip_x: bool) -> PlanSpec:
    xs = [w.x1 for w in spec.walls] + [w.x2 for w in spec.walls]
    ys = [w.y1 for w in spec.walls] + [w.y2 for w in spec.walls]
    max_x, max_y = max(xs), max(ys)

    def tp(x: float, y: float) -> Tuple[float, float]:
        return transform_point(x, y, max_x, max_y, rot_deg, flip_x)

    out = PlanSpec(topology=spec.topology)
    for w in spec.walls:
        p1, p2 = tp(w.x1, w.y1), tp(w.x2, w.y2)
        out.walls.append(WallCm(w.id, p1[0], p1[1], p2[0], p2[1], w.thickness, w.is_exterior))
    for o in spec.openings:
        c = tp(o.cx, o.cy)
        ori = o.orientation if rot_deg in (0, 180) else ("v" if o.orientation == "h" else "h")
        out.openings.append(OpeningCm(o.id, o.kind, c[0], c[1], o.span, ori, o.swing_dir))
    for r in spec.rooms:
        out.rooms.append(RoomCm(r.id, r.name, r.room_type, [tp(x, y) for x, y in r.polygon]))
    for f in spec.furniture:
        corners = [tp(f.x1, f.y1), tp(f.x2, f.y1), tp(f.x2, f.y2), tp(f.x1, f.y2)]
        fx1 = min(p[0] for p in corners)
        fy1 = min(p[1] for p in corners)
        fx2 = max(p[0] for p in corners)
        fy2 = max(p[1] for p in corners)
        out.furniture.append(FurnitureCm(f.kind, f.room_id, fx1, fy1, fx2, fy2))
    return out


def style_palette(style: str) -> Dict[str, Tuple[int, int, int]]:
    if style == "cad_clean":
        return {
            "bg": (255, 255, 255),
            "wall_fill": (18, 18, 20),
            "wall_stroke": (12, 12, 14),
            "window_fill": (178, 182, 188),
            "window_line": (50, 52, 56),
            "door_arc": (96, 98, 102),
            "furn_fill": (244, 244, 244),
            "furn_stroke": (120, 122, 126),
            "dim_line": (62, 64, 68),
            "room_living": (255, 255, 255),
            "room_bedroom": (255, 255, 255),
            "room_bath": (255, 255, 255),
            "room_kitchen": (255, 255, 255),
        }
    if style == "cad_double_line":
        return {
            "bg": (255, 255, 255),
            "wall_fill": (248, 248, 248),
            "wall_stroke": (22, 22, 24),
            "window_fill": (210, 214, 218),
            "window_line": (42, 44, 48),
            "door_arc": (110, 112, 118),
            "furn_fill": (250, 250, 250),
            "furn_stroke": (132, 134, 138),
            "dim_line": (72, 74, 78),
            "room_living": (255, 255, 255),
            "room_bedroom": (255, 255, 255),
            "room_bath": (255, 255, 255),
            "room_kitchen": (255, 255, 255),
        }
    if style == "agency_color":
        return {
            "bg": (250, 249, 246),
            "wall_fill": (48, 52, 58),
            "wall_stroke": (32, 35, 40),
            "window_fill": (182, 208, 224),
            "window_line": (68, 86, 102),
            "door_arc": (118, 112, 104),
            "furn_fill": (232, 224, 212),
            "furn_stroke": (124, 116, 106),
            "dim_line": (82, 82, 86),
            "room_living": (244, 236, 222),
            "room_bedroom": (240, 232, 216),
            "room_bath": (226, 236, 240),
            "room_kitchen": (236, 236, 230),
        }
    if style == "pastel_promo":
        return {
            "bg": (252, 249, 245),
            "wall_fill": (98, 96, 94),
            "wall_stroke": (76, 74, 72),
            "window_fill": (205, 218, 226),
            "window_line": (112, 116, 120),
            "door_arc": (146, 140, 134),
            "furn_fill": (236, 228, 222),
            "furn_stroke": (148, 140, 136),
            "dim_line": (110, 108, 106),
            "room_living": (247, 239, 232),
            "room_bedroom": (245, 234, 230),
            "room_bath": (232, 240, 238),
            "room_kitchen": (242, 240, 234),
        }
    # scanned_noisy
    return {
        "bg": (243, 238, 226),
        "wall_fill": (38, 36, 34),
        "wall_stroke": (28, 26, 24),
        "window_fill": (176, 174, 168),
        "window_line": (72, 70, 66),
        "door_arc": (116, 112, 106),
        "furn_fill": (235, 230, 218),
        "furn_stroke": (122, 118, 110),
        "dim_line": (78, 76, 72),
        "room_living": (243, 238, 226),
        "room_bedroom": (243, 238, 226),
        "room_bath": (240, 236, 224),
        "room_kitchen": (241, 237, 225),
    }


def draw_furniture_symbol(
    draw: ImageDraw.ImageDraw,
    mask_draw: ImageDraw.ImageDraw,
    f_kind: str,
    bbox: Tuple[float, float, float, float],
    pal: Dict[str, Tuple[int, int, int]],
) -> None:
    x1, y1, x2, y2 = bbox
    w, h = x2 - x1, y2 - y1
    fill = pal["furn_fill"]
    stroke = pal["furn_stroke"]
    draw.rectangle([x1, y1, x2, y2], fill=fill, outline=stroke, width=2)
    mask_draw.rectangle([x1, y1, x2, y2], fill=MASK_FURNITURE)

    if f_kind == "bedroom_bed":
        # Draw twin pillows + duvet fold line
        pw, ph = w * 0.36, min(h * 0.20, 24)
        draw.rectangle([x1 + w * 0.09, y1 + 6, x1 + w * 0.09 + pw, y1 + 6 + ph], outline=stroke, width=1)
        draw.rectangle([x2 - w * 0.09 - pw, y1 + 6, x2 - w * 0.09, y1 + 6 + ph], outline=stroke, width=1)
        draw.line([(x1 + 3, y1 + h * 0.38), (x2 - 3, y1 + h * 0.38)], fill=stroke, width=1)
    elif f_kind == "living_sofa":
        # Seat cushion dividers + backrest line
        draw.line([(x1 + 3, y1 + h * 0.25), (x2 - 3, y1 + h * 0.25)], fill=stroke, width=1)
        draw.line([(x1 + w / 3, y1 + h * 0.25), (x1 + w / 3, y2 - 2)], fill=stroke, width=1)
        draw.line([(x1 + 2 * w / 3, y1 + h * 0.25), (x1 + 2 * w / 3, y2 - 2)], fill=stroke, width=1)
    elif f_kind == "bath_toilet":
        draw.rectangle([x1 + 2, y1 + 2, x2 - 2, y1 + h * 0.30], outline=stroke, width=1)
        draw.ellipse([x1 + 3, y1 + h * 0.32, x2 - 3, y2 - 2], outline=stroke, width=1)
    elif f_kind == "bath_tub":
        draw.rounded_rectangle([x1 + 6, y1 + 6, x2 - 6, y2 - 6], radius=12, outline=stroke, width=1)
    elif f_kind == "kitchen_hob":
        # 2x2 stove burners
        r = min(w, h) * 0.14
        for cx in (x1 + w * 0.30, x1 + w * 0.70):
            for cy in (y1 + h * 0.32, y1 + h * 0.68):
                draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=stroke, width=1)


def render_plan(
    rng: random.Random,
    spec: PlanSpec,
    plan_id: str,
    split: str,
    style: str,
    img_size: int,
    rot_deg: int,
) -> Tuple[Image.Image, Image.Image, dict]:
    pal = style_palette(style)
    xs = [w.x1 for w in spec.walls] + [w.x2 for w in spec.walls]
    ys = [w.y1 for w in spec.walls] + [w.y2 for w in spec.walls]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    span_x = max(1.0, max_x - min_x)
    span_y = max(1.0, max_y - min_y)
    long_side_cm = max(span_x, span_y)

    margin = int(img_size * rng.uniform(0.11, 0.16))
    usable = img_size - 2 * margin
    px_per_cm = usable / long_side_cm
    cm_per_px = 1.0 / px_per_cm

    off_x = (img_size - span_x * px_per_cm) * 0.5 - min_x * px_per_cm
    off_y = (img_size - span_y * px_per_cm) * 0.5 - min_y * px_per_cm

    def to_px(x: float, y: float) -> Tuple[float, float]:
        return (x * px_per_cm + off_x, y * px_per_cm + off_y)

    img = Image.new("RGB", (img_size, img_size), pal["bg"])
    draw = ImageDraw.Draw(img)
    mask = Image.new("L", (img_size, img_size), MASK_BG)
    mask_draw = ImageDraw.Draw(mask)

    # 1. Room interior fills
    rooms_gt = []
    for r in spec.rooms:
        poly_px = [to_px(x, y) for x, y in r.polygon]
        fill_key = (
            "room_bath"
            if r.room_type == "bathroom"
            else "room_kitchen"
            if r.room_type == "kitchen"
            else "room_bedroom"
            if r.room_type == "bedroom"
            else "room_living"
        )
        draw.polygon(poly_px, fill=pal[fill_key])
        mask_draw.polygon(poly_px, fill=MASK_ROOM)
        rooms_gt.append(
            {
                "id": r.id,
                "name": r.name,
                "type": r.room_type,
                "polygonPx": [{"x": round(p[0], 1), "y": round(p[1], 1)} for p in poly_px],
                "areaSqM": poly_area_sqm(r.polygon),
            }
        )

    # 2. Furniture 2D symbols (drawn before walls so walls stay crisp and dominant)
    furn_gt = []
    include_furn = style in ("agency_color", "pastel_promo") or rng.random() < 0.72
    if include_furn:
        for f in spec.furniture:
            p1 = to_px(f.x1, f.y1)
            p2 = to_px(f.x2, f.y2)
            bbox = (min(p1[0], p2[0]), min(p1[1], p2[1]), max(p1[0], p2[0]), max(p1[1], p2[1]))
            draw_furniture_symbol(draw, mask_draw, f.kind, bbox, pal)
            furn_gt.append(
                {
                    "kind": f.kind,
                    "roomId": f.room_id,
                    "bboxPx": [round(v, 1) for v in bbox],
                }
            )

    # 3. Walls (solid or double-line CAD)
    walls_gt = []
    for w in spec.walls:
        p1 = to_px(w.x1, w.y1)
        p2 = to_px(w.x2, w.y2)
        t_px = max(5.0, w.thickness * px_per_cm)
        half = t_px * 0.5
        if abs(p1[1] - p2[1]) < 1.0:
            x_a, x_b = min(p1[0], p2[0]) - half, max(p1[0], p2[0]) + half
            y_a, y_b = p1[1] - half, p1[1] + half
        else:
            x_a, x_b = p1[0] - half, p1[0] + half
            y_a, y_b = min(p1[1], p2[1]) - half, max(p1[1], p2[1]) + half

        if style == "cad_double_line":
            draw.rectangle([x_a, y_a, x_b, y_b], fill=pal["wall_fill"], outline=pal["wall_stroke"], width=2)
        else:
            draw.rectangle([x_a, y_a, x_b, y_b], fill=pal["wall_fill"])
        mask_draw.rectangle([x_a, y_a, x_b, y_b], fill=MASK_WALL)
        walls_gt.append(
            {
                "id": w.id,
                "x1Px": round(p1[0], 1),
                "y1Px": round(p1[1], 1),
                "x2Px": round(p2[0], 1),
                "y2Px": round(p2[1], 1),
                "thicknessPx": round(t_px, 1),
                "isExterior": w.is_exterior,
            }
        )

    # 4. Openings (carve clean wall gaps, render window double glazing or door swing arcs)
    openings_gt = []
    for o in spec.openings:
        cx, cy = to_px(o.cx, o.cy)
        span_px = o.span * px_per_cm
        half = span_px * 0.5
        cut_half = max(9.0, 22.0 * px_per_cm * 0.6)

        if o.orientation == "h":
            gap_rect = [cx - half, cy - cut_half, cx + half, cy + cut_half]
        else:
            gap_rect = [cx - cut_half, cy - half, cx + cut_half, cy + half]

        if o.kind == "door":
            # Clear wall gap cleanly to background color so jambs stay sharp
            draw.rectangle(gap_rect, fill=pal["bg"])
            mask_draw.rectangle(gap_rect, fill=MASK_DOOR)
            # Draw architectural jamb caps + slender door leaf & swing quarter-arc
            if o.orientation == "h":
                hx, hy = cx - half, cy
                draw.line([(hx, hy), (hx, hy + o.swing_dir * span_px * 0.92)], fill=pal["door_arc"], width=2)
                arc_box = [hx - span_px * 0.92, hy - span_px * 0.92, hx + span_px * 0.92, hy + span_px * 0.92]
                draw.arc(arc_box, start=0 if o.swing_dir > 0 else 270, end=90 if o.swing_dir > 0 else 360, fill=pal["door_arc"], width=1)
            else:
                hx, hy = cx, cy - half
                draw.line([(hx, hy), (hx + o.swing_dir * span_px * 0.92, hy)], fill=pal["door_arc"], width=2)
                arc_box = [hx - span_px * 0.92, hy - span_px * 0.92, hx + span_px * 0.92, hy + span_px * 0.92]
                draw.arc(arc_box, start=0 if o.swing_dir > 0 else 90, end=90 if o.swing_dir > 0 else 180, fill=pal["door_arc"], width=1)
        else:
            # Window: clear gap then draw recessed sill + twin glazing panes
            draw.rectangle(gap_rect, fill=pal["window_fill"])
            mask_draw.rectangle(gap_rect, fill=MASK_WINDOW)
            if o.orientation == "h":
                draw.rectangle([cx - half, cy - 4, cx + half, cy + 4], fill=pal["bg"], outline=pal["window_line"], width=1)
                draw.line([(cx - half, cy), (cx + half, cy)], fill=pal["window_line"], width=1)
            else:
                draw.rectangle([cx - 4, cy - half, cx + 4, cy + half], fill=pal["bg"], outline=pal["window_line"], width=1)
                draw.line([(cx, cy - half), (cx, cy + half)], fill=pal["window_line"], width=1)

        openings_gt.append(
            {
                "id": o.id,
                "type": o.kind,
                "centerXPx": round(cx, 1),
                "centerYPx": round(cy, 1),
                "spanPx": round(span_px, 1),
                "orientation": o.orientation,
            }
        )

    # 5. Optional outer architectural dimension chain line (bottom rail with tick marks)
    has_dim_chain = style in ("cad_clean", "cad_double_line") and rng.random() < 0.65
    if has_dim_chain:
        bx1, by2 = to_px(min_x, max_y)
        bx2, _ = to_px(max_x, max_y)
        rail_y = min(img_size - 24, by2 + 34)
        draw.line([(bx1, rail_y), (bx2, rail_y)], fill=pal["dim_line"], width=1)
        for tx in (bx1, (bx1 + bx2) * 0.5, bx2):
            draw.line([(tx, rail_y - 6), (tx, rail_y + 6)], fill=pal["dim_line"], width=1)

    # 6. Scanned/photographed realism degradation (subtle blur + grain noise)
    if style == "scanned_noisy":
        img = img.filter(ImageFilter.GaussianBlur(radius=0.55))
        px = img.load()
        for _ in range(int(img_size * img_size * 0.035)):
            nx = rng.randrange(img_size)
            ny = rng.randrange(img_size)
            delta = rng.randint(-18, 18)
            r, g, b = px[nx, ny]
            px[nx, ny] = (
                max(0, min(255, r + delta)),
                max(0, min(255, g + delta)),
                max(0, min(255, b + delta)),
            )

    annotation = {
        "id": plan_id,
        "split": split,
        "style": style,
        "topology": spec.topology,
        "widthPx": img_size,
        "heightPx": img_size,
        "cmPerPixel": round(cm_per_px, 5),
        "longSideCm": round(long_side_cm, 1),
        "hasDimensionChain": has_dim_chain,
        "rotationDeg": rot_deg,
        "walls": walls_gt,
        "openings": openings_gt,
        "rooms": rooms_gt,
        "furniture": furn_gt,
    }
    return img, mask, annotation


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate synthetic multi-style Taiwanese floor-plan dataset.")
    parser.add_argument("--out", required=True, help="Output directory for images/, masks/, annotations/, dataset.json")
    parser.add_argument("--count", type=int, default=100, help="Number of synthetic plans to generate")
    parser.add_argument("--seed", type=int, default=2026, help="Deterministic RNG seed")
    parser.add_argument("--size", type=int, default=960, help="Square image resolution in pixels")
    args = parser.parse_args()

    out_dir = Path(args.out).resolve()
    (out_dir / "images").mkdir(parents=True, exist_ok=True)
    (out_dir / "masks").mkdir(parents=True, exist_ok=True)
    (out_dir / "annotations").mkdir(parents=True, exist_ok=True)

    rng = random.Random(args.seed)
    items = []

    for idx in range(args.count):
        style = STYLES[idx % len(STYLES)]
        topology = TOPOLOGIES[(idx // len(STYLES)) % len(TOPOLOGIES)]
        # Deterministic 70 / 15 / 15 split stratified across styles & topologies
        bucket = idx % 20
        split = "test" if bucket >= 17 else "val" if bucket >= 14 else "train"
        rot_deg = rng.choice([0, 90, 180, 270])
        flip_x = rng.random() < 0.5

        base_spec = build_topology(rng, topology)
        spec = transform_spec(base_spec, rot_deg, flip_x)
        plan_id = f"plan_{idx + 1:04d}_{style}_{topology}"

        img, mask, ann = render_plan(rng, spec, plan_id, split, style, args.size, rot_deg)
        img.save(out_dir / "images" / f"{plan_id}.png", optimize=True)
        mask.save(out_dir / "masks" / f"{plan_id}.png", optimize=True)
        (out_dir / "annotations" / f"{plan_id}.json").write_text(
            json.dumps(ann, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        items.append(
            {
                "id": plan_id,
                "split": split,
                "style": style,
                "topology": topology,
                "image": f"images/{plan_id}.png",
                "mask": f"masks/{plan_id}.png",
                "annotation": f"annotations/{plan_id}.json",
            }
        )

    manifest = {
        "version": 1,
        "license": "CC0-1.0",
        "generatedAt": datetime.date.today().isoformat(),
        "seed": args.seed,
        "sizePx": args.size,
        "count": len(items),
        "maskClasses": {
            "0": "background",
            "1": "wall",
            "2": "door",
            "3": "window",
            "4": "room",
            "5": "furniture",
        },
        "items": items,
    }
    (out_dir / "dataset.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Generated {len(items)} synthetic floor plans in {out_dir} (seed={args.seed})")


if __name__ == "__main__":
    main()
