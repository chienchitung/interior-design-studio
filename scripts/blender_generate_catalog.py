#!/usr/bin/env python3
"""
Blender 4.x studio-grade procedural furniture generator for Interior Design Studio.

Generates all 12 P0 + P1 hero Scandinavian furniture & lighting assets as normalized
dual-LOD `.glb` files (`<kind>.high.glb` + `<kind>.mobile.glb`) and registers them in
`public/models/furniture/manifest.json`.

Coordinate convention (Blender Z-up -> glTF Y-up: (x, y, z) -> (x, z, -y)):
  - Blender +Y  ==  glTF -Z
  - Blender -Y  ==  glTF +Z
  - Blender +Z  ==  glTF +Y (up)

Usage:
  blender --background --python scripts/blender_generate_catalog.py -- --tier all
  blender --background --python scripts/blender_generate_catalog.py -- --tier p0
  blender --background --python scripts/blender_generate_catalog.py -- --tier p1
"""

from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import sys
from pathlib import Path
from typing import Callable, Dict, List, Tuple

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Scene & Material Helpers
# ---------------------------------------------------------------------------

def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(
    name: str,
    rgba: Tuple[float, float, float, float],
    roughness: float = 0.6,
    metallic: float = 0.0,
    coat: float = 0.0,
    emission: Tuple[float, float, float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
        elif "Clearcoat" in bsdf.inputs:
            bsdf.inputs["Clearcoat"].default_value = coat
        if emission and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def palette_materials() -> Dict[str, bpy.types.Material]:
    """Creates semantic Blender materials that auto-sync with DesignStyle in Three.js."""
    return {
        "fabric": make_material("mat_fabric", (0.86, 0.82, 0.76, 1.0), roughness=0.88, metallic=0.0),
        "accent": make_material("mat_accent", (0.43, 0.51, 0.45, 1.0), roughness=0.84, metallic=0.0),
        "wood": make_material("mat_wood", (0.78, 0.63, 0.45, 1.0), roughness=0.56, metallic=0.02),
        "metal": make_material("mat_metal", (0.81, 0.70, 0.49, 1.0), roughness=0.28, metallic=0.84),
        "ceramic": make_material("mat_ceramic", (0.96, 0.95, 0.93, 1.0), roughness=0.14, metallic=0.02, coat=0.75),
        "foliage": make_material("mat_foliage", (0.28, 0.43, 0.26, 1.0), roughness=0.68, metallic=0.0),
        # Non-semantic preserved materials (stay realistic across all styles)
        "linen": make_material("studio_linen_white", (0.95, 0.93, 0.89, 1.0), roughness=0.90, metallic=0.0),
        "linen_warm": make_material("studio_linen_warm", (0.91, 0.88, 0.82, 1.0), roughness=0.88, metallic=0.0),
        "dark": make_material("studio_charcoal", (0.14, 0.15, 0.17, 1.0), roughness=0.45, metallic=0.12),
        "screen": make_material("studio_screen", (0.06, 0.08, 0.11, 1.0), roughness=0.08, metallic=0.15, coat=0.8),
        "soil": make_material("studio_soil", (0.22, 0.17, 0.13, 1.0), roughness=0.95, metallic=0.0),
        "shade": make_material("studio_lamp_shade", (0.96, 0.93, 0.86, 1.0), roughness=0.72, metallic=0.0, emission=(1.0, 0.90, 0.74), emission_strength=0.35),
        "glow": make_material("studio_bulb_glow", (1.0, 0.95, 0.84, 1.0), roughness=0.25, emission=(1.0, 0.88, 0.66), emission_strength=1.8),
        "chrome": make_material("studio_chrome", (0.86, 0.88, 0.90, 1.0), roughness=0.16, metallic=0.92),
        "tub_inner": make_material("studio_tub_inner", (0.91, 0.93, 0.95, 1.0), roughness=0.18, metallic=0.02, coat=0.7),
        "wood_dark": make_material("studio_trunk_wood", (0.36, 0.27, 0.19, 1.0), roughness=0.82, metallic=0.0),
    }


def shade_smooth(obj: bpy.types.Object) -> None:
    if obj.type != "MESH":
        return
    mesh = obj.data
    if hasattr(mesh, "polygons"):
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        mesh.update()


def assign_mat(obj: bpy.types.Object, mat: bpy.types.Material) -> None:
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def apply_modifiers(obj: bpy.types.Object) -> None:
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        try:
            bpy.ops.object.modifier_apply(modifier=mod.name)
        except RuntimeError:
            pass


def add_beveled_box(
    name: str,
    size: Tuple[float, float, float],
    loc: Tuple[float, float, float],
    mat: bpy.types.Material,
    bevel: float = 0.015,
    bevel_segs: int = 3,
    subsurf: int = 0,
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0.0005:
        b = obj.modifiers.new("Bevel", "BEVEL")
        b.width = min(bevel, min(size) * 0.42)
        b.segments = bevel_segs
        b.limit_method = "NONE"
    if subsurf > 0:
        s = obj.modifiers.new("Subsurf", "SUBSURF")
        s.levels = subsurf
        s.render_levels = subsurf
    apply_modifiers(obj)
    shade_smooth(obj)
    assign_mat(obj, mat)
    return obj


def add_plush_cushion(
    name: str,
    size: Tuple[float, float, float],
    loc: Tuple[float, float, float],
    mat: bpy.types.Material,
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    puff: float = 0.14,
    wrinkle_amp: float = 0.008,
    subdiv_cuts: int = 4,
) -> bpy.types.Object:
    """Creates a genuinely plush, subdivided, organically contoured pillow/cushion."""
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=subdiv_cuts, use_grid_fill=True)

    for v in bm.verts:
        nx, ny, nz = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0  # -1..1
        # Soft pillowed crown bulge strongest in center, pinched neatly along seams
        r2 = min(1.0, (nx * nx + ny * ny) * 0.5)
        bulge = 1.0 + puff * (1.0 - r2)
        # Subtle corner rounding
        corner = 1.0 - 0.12 * (nx * nx * ny * ny)
        # Multi-frequency organic fabric wrinkle
        wrinkle = (
            math.sin(nx * 5.2 + ny * 3.1) * 0.55
            + math.cos(ny * 6.8 - nx * 2.4) * 0.45
        ) * wrinkle_amp * (1.0 - 0.5 * abs(nx)) * (1.0 - 0.5 * abs(ny))
        x = v.co.x * sx * corner
        y = v.co.y * sy * corner
        z = v.co.z * sz * bulge + wrinkle * (1.0 if nz >= 0 else -0.4)
        v.co = Vector((x, y, z))

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    s = obj.modifiers.new("Subsurf", "SUBSURF")
    s.levels = 1
    s.render_levels = 1
    apply_modifiers(obj)
    shade_smooth(obj)
    assign_mat(obj, mat)
    return obj


def add_tapered_cylinder(
    name: str,
    r_bottom: float,
    r_top: float,
    height: float,
    loc: Tuple[float, float, float],
    mat: bpy.types.Material,
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    verts: int = 20,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cone_add(
        vertices=verts,
        radius1=r_bottom,
        radius2=r_top,
        depth=height,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    shade_smooth(obj)
    assign_mat(obj, mat)
    return obj


def add_curve_tube(
    name: str,
    points: List[Tuple[float, float, float]],
    radius: float,
    mat: bpy.types.Material,
    resolution: int = 12,
    bevel_res: int = 6,
    cyclic: bool = False,
    radii: List[float] | None = None,
) -> bpy.types.Object:
    """Sweeps a smooth 3D NURBS/Catmull spline into a real circular mesh tube."""
    curve_data = bpy.data.curves.new(name=name + "_Curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.resolution_u = resolution
    curve_data.bevel_depth = radius
    curve_data.bevel_resolution = bevel_res
    curve_data.use_fill_caps = True

    spline = curve_data.splines.new(type="NURBS")
    spline.points.add(len(points) - 1)
    for idx, pt in enumerate(points):
        spline.points[idx].co = (pt[0], pt[1], pt[2], 1.0)
        if radii and idx < len(radii):
            spline.points[idx].radius = radii[idx]
    spline.use_endpoint_u = not cyclic
    spline.use_cyclic_u = cyclic
    spline.order_u = min(4, len(points))

    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(obj)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")
    mesh_obj = bpy.context.active_object
    shade_smooth(mesh_obj)
    assign_mat(mesh_obj, mat)
    return mesh_obj


def add_lathe_object(
    name: str,
    profile_rz: List[Tuple[float, float]],
    loc: Tuple[float, float, float],
    mat: bpy.types.Material,
    segments: int = 36,
    scale_xy: Tuple[float, float] = (1.0, 1.0),
    flutes: int = 0,
    flute_depth: float = 0.0,
) -> bpy.types.Object:
    """Revolves a 2D (radius, z) profile into a smooth lathed ceramic/metal vessel."""
    bm = bmesh.new()
    rings: List[List[bmesh.types.BMVert]] = []
    for r, z in profile_rz:
        ring = []
        for s in range(segments):
            a = (s / segments) * math.tau
            flute_mod = 1.0 + (math.cos(a * flutes) * flute_depth if flutes > 0 else 0.0)
            x = math.cos(a) * r * flute_mod * scale_xy[0]
            y = math.sin(a) * r * flute_mod * scale_xy[1]
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    # Cap bottom if open
    if profile_rz[0][0] > 0.001:
        bm.faces.new(list(reversed(rings[0])))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    shade_smooth(obj)
    assign_mat(obj, mat)
    return obj


# ---------------------------------------------------------------------------
# P0 Asset Builders (6 Hero Organic Assets)
# ---------------------------------------------------------------------------

def build_living_sofa(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian 3-seater fabric sofa (2.34m x 0.90m x 0.84m).
    Backrest at Blender -Y (= glTF +Z), seats face Blender +Y (= glTF -Z).
    """
    # Solid-oak recessed plinth frame
    add_beveled_box("SofaPlinth", (2.18, 0.78, 0.075), (0.0, -0.02, 0.145), mats["wood"], bevel=0.014)

    # 4 splayed tapered Scandinavian oak legs + center support leg
    leg_specs = [
        (-0.98, 0.30, -0.10, 0.10),
        (0.98, 0.30, -0.10, -0.10),
        (-0.98, -0.34, 0.10, 0.10),
        (0.98, -0.34, 0.10, -0.10),
    ]
    for i, (lx, ly, rx, ry) in enumerate(leg_specs):
        add_tapered_cylinder(f"SofaLeg_{i}", 0.018, 0.030, 0.145, (lx, ly, 0.070), mats["wood"], rot=(rx, ry, 0.0))
    add_tapered_cylinder("SofaLeg_Center", 0.016, 0.022, 0.135, (0.0, -0.02, 0.068), mats["wood"])

    # Upholstered base deck
    add_beveled_box("SofaDeck", (2.22, 0.82, 0.13), (0.0, -0.02, 0.24), mats["fabric"], bevel=0.032, subsurf=1)

    # Soft contoured armrests (left & right)
    for side in (-1, 1):
        add_plush_cushion(
            f"SofaArm_{side}",
            (0.19, 0.84, 0.44),
            (side * 1.07, -0.02, 0.44),
            mats["fabric"],
            puff=0.10,
            wrinkle_amp=0.004,
            subdiv_cuts=3,
        )

    # Upholstered back shell (at -Y)
    add_beveled_box("SofaBackShell", (2.20, 0.15, 0.56), (0.0, -0.36, 0.52), mats["fabric"], bevel=0.04, subsurf=1)

    # 3 plush seat cushions with gentle seating crown & fabric wrinkles
    for idx, cx in enumerate((-0.65, 0.0, 0.65)):
        add_plush_cushion(
            f"SeatCushion_{idx}",
            (0.635, 0.72, 0.16),
            (cx, 0.04, 0.385),
            mats["fabric"],
            puff=0.16,
            wrinkle_amp=0.007,
            subdiv_cuts=4,
        )

    # 3 plush angled backrest cushions
    for idx, cx in enumerate((-0.65, 0.0, 0.65)):
        add_plush_cushion(
            f"BackCushion_{idx}",
            (0.625, 0.19, 0.44),
            (cx, -0.25, 0.62),
            mats["fabric"],
            rot=(-0.16, 0.0, 0.0),
            puff=0.18,
            wrinkle_amp=0.009,
            subdiv_cuts=4,
        )

    # 2 decorative accent throw pillows + 1 cream linen bolster pillow
    add_plush_cushion(
        "ThrowPillow_L", (0.39, 0.14, 0.37), (-0.732, -0.052, 0.63),
        mats["accent"], rot=(-0.24, 0.08, 0.32), puff=0.26, wrinkle_amp=0.011, subdiv_cuts=4,
    )
    add_plush_cushion(
        "ThrowPillow_R", (0.39, 0.14, 0.37), (0.705, -0.052, 0.63),
        mats["accent"], rot=(-0.22, -0.08, -0.30), puff=0.26, wrinkle_amp=0.011, subdiv_cuts=4,
    )
    add_plush_cushion(
        "ThrowPillow_Mid", (0.35, 0.13, 0.33), (-0.40, 0.036, 0.615),
        mats["linen_warm"], rot=(-0.26, 0.05, 0.14), puff=0.24, wrinkle_amp=0.009, subdiv_cuts=3,
    )

    # Casually draped throw blanket over the right armrest (sculpted cloth sheet)
    bm = bmesh.new()
    def smooth(t):
        t = max(0.0, min(1.0, t))
        return t * t * (3.0 - 2.0 * t)

    nx_seg, ny_seg = 16, 22
    verts_grid: List[List[bmesh.types.BMVert]] = []
    for j in range(ny_seg + 1):
        t = j / ny_seg  # drapes from seat side over arm to outside floor-side
        row = []
        for i in range(nx_seg + 1):
            u = i / nx_seg  # front-to-back along arm
            y = -0.18 + u * 0.46 + math.sin(t * math.pi * 2.0) * 0.018
            # Parametric arch over right armrest (x ~ 0.88 .. 1.18)
            if t < 0.32:
                s = t / 0.32
                x = 0.86 + s * 0.15
                z = 0.47 + math.sin(s * math.pi * 0.5) * 0.21
            elif t < 0.58:
                s = (t - 0.32) / 0.26
                x = 1.01 + s * 0.16
                z = 0.68 - (s * s) * 0.05
            else:
                s = (t - 0.58) / 0.42
                x = 1.175 + math.sin(s * math.pi) * 0.014
                z = 0.63 - s * 0.38
            fold = math.sin(u * math.pi * 5.0 + t * 3.0) * 0.007
            # Clear the puffed armrest, with the outer hem falling beyond the crown.
            z += smooth((z - 0.47) / 0.13) * (0.028 + 0.044 * smooth((x - 1.05) / 0.12))
            row.append(bm.verts.new((x + fold * 0.5, y, z + fold)))
        verts_grid.append(row)
    for j in range(ny_seg):
        for i in range(nx_seg):
            bm.faces.new((verts_grid[j][i], verts_grid[j][i + 1], verts_grid[j + 1][i + 1], verts_grid[j + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new("ThrowBlanket")
    bm.to_mesh(mesh)
    bm.free()
    blanket = bpy.data.objects.new("ThrowBlanket", mesh)
    bpy.context.collection.objects.link(blanket)
    sol = blanket.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.012
    sub = blanket.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = 1
    apply_modifiers(blanket)
    shade_smooth(blanket)
    assign_mat(blanket, mats["accent"])


def build_bedroom_bed(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian solid-oak & upholstered queen bed (1.66m x 2.12m x 1.04m).
    Headboard at Blender +Y (= glTF -Z), foot of bed at Blender -Y (= glTF +Z).
    """
    # Solid-oak bed frame with beveled perimeter rails
    add_beveled_box("BedFrame", (1.60, 2.02, 0.17), (0.0, -0.02, 0.21), mats["wood"], bevel=0.018)
    for i, (lx, ly) in enumerate(((-0.72, -0.94), (0.72, -0.94), (-0.72, 0.90), (0.72, 0.90))):
        add_tapered_cylinder(f"BedLeg_{i}", 0.020, 0.032, 0.14, (lx, ly, 0.07), mats["wood"])

    # Upholstered Nordic headboard with 3 cushioned vertical channel panels (at +Y)
    add_beveled_box("HeadboardBase", (1.66, 0.11, 0.96), (0.0, 0.97, 0.56), mats["wood"], bevel=0.022)
    for idx, hx in enumerate((-0.51, 0.0, 0.51)):
        add_plush_cushion(
            f"HeadboardPanel_{idx}",
            (0.49, 0.085, 0.72),
            (hx, 0.91, 0.65),
            mats["fabric"],
            puff=0.14,
            wrinkle_amp=0.003,
            subdiv_cuts=3,
        )

    # Thick plush mattress with rounded corners
    add_plush_cushion(
        "Mattress", (1.52, 1.92, 0.23), (0.0, -0.02, 0.39),
        mats["linen"], puff=0.06, wrinkle_amp=0.003, subdiv_cuts=4,
    )

    # Organically draped duvet covering lower 72% of bed with folded top cuff & realistic cloth wrinkles
    bm = bmesh.new()
    nx_seg, ny_seg = 24, 28
    grid: List[List[bmesh.types.BMVert]] = []
    for j in range(ny_seg + 1):
        v = j / ny_seg  # 0 = foot (-Y), 1 = folded top cuff near pillows (+Y)
        row = []
        for i in range(nx_seg + 1):
            u = i / nx_seg  # 0 = left, 1 = right
            x_base = (u - 0.5) * 1.66
            y_base = -1.03 + v * 1.48

            # Drop smoothly over left/right and foot edges of mattress
            edge_x = max(0.0, abs(x_base) - 0.73) / 0.10
            edge_y = max(0.0, -0.94 - y_base) / 0.09
            drop = min(1.0, math.hypot(edge_x, edge_y))
            z_base = 0.545 - (drop * drop) * 0.22

            # Soft folded cuff ridge near top edge (v > 0.85)
            cuff = math.exp(-((v - 0.92) / 0.07) ** 2) * 0.036
            # Natural multi-wave comforter puff & organic wrinkles
            wrinkle = (
                math.sin(u * 13.0 + v * 5.0) * 0.009
                + math.cos(v * 11.0 - u * 7.0) * 0.008
                + math.sin((u + v) * 21.0) * 0.004
            ) * (1.0 - 0.6 * drop)
            puff = math.sin(u * math.pi) * math.sin(v * math.pi) * 0.032

            row.append(bm.verts.new((x_base, y_base, z_base + cuff + puff + wrinkle)))
        grid.append(row)
    for j in range(ny_seg):
        for i in range(nx_seg):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new("BedDuvet")
    bm.to_mesh(mesh)
    bm.free()
    duvet = bpy.data.objects.new("BedDuvet", mesh)
    bpy.context.collection.objects.link(duvet)
    sol = duvet.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.032
    sub = duvet.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = 1
    apply_modifiers(duvet)
    shade_smooth(duvet)
    assign_mat(duvet, mats["linen_warm"])

    # Accent knitted bed runner draped across the foot of the bed
    add_plush_cushion(
        "BedRunner", (1.62, 0.44, 0.045), (0.0, -0.68, 0.58),
        mats["accent"], puff=0.14, wrinkle_amp=0.008, subdiv_cuts=4,
    )

    # 2 plump sleeping pillows + 2 angled accent cushions near headboard (+Y)
    for side in (-1, 1):
        add_plush_cushion(
            f"SleepPillow_{side}", (0.60, 0.40, 0.16), (side * 0.37, 0.68, 0.58),
            mats["linen"], rot=(0.12, 0.0, side * -0.04), puff=0.28, wrinkle_amp=0.010, subdiv_cuts=4,
        )
        add_plush_cushion(
            f"AccentPillow_{side}", (0.38, 0.14, 0.34), (side * 0.32, 0.50, 0.70),
            mats["accent"], rot=(0.30, 0.0, side * -0.14), puff=0.25, wrinkle_amp=0.010, subdiv_cuts=4,
        )


def build_wishbone_chair(
    prefix: str,
    loc: Tuple[float, float, float],
    yaw: float,
    mats: Dict[str, bpy.types.Material],
) -> None:
    """Builds a sculpted Scandinavian bentwood wishbone dining chair at (loc, yaw)."""
    parent = bpy.data.objects.new(prefix + "_Pivot", None)
    bpy.context.collection.objects.link(parent)
    parent.location = loc
    parent.rotation_euler = (0.0, 0.0, yaw)

    created: List[bpy.types.Object] = []

    # Woven / upholstered contoured seat pad
    seat = add_plush_cushion(
        prefix + "_Seat", (0.43, 0.41, 0.046), (0.0, 0.0, 0.45),
        mats["fabric"], puff=0.16, wrinkle_amp=0.003, subdiv_cuts=3,
    )
    created.append(seat)

    # Slim wood seat apron rails
    apron = add_beveled_box(prefix + "_Apron", (0.42, 0.40, 0.032), (0.0, 0.0, 0.42), mats["wood"], bevel=0.008)
    created.append(apron)

    # 4 splayed tapered wooden legs (rear legs gently angled back)
    legs = [
        (-0.19, 0.18, 0.06, 0.05),
        (0.19, 0.18, 0.06, -0.05),
        (-0.20, -0.19, -0.09, 0.05),
        (0.20, -0.19, -0.09, -0.05),
    ]
    for i, (lx, ly, rx, ry) in enumerate(legs):
        leg = add_tapered_cylinder(f"{prefix}_Leg_{i}", 0.011, 0.016, 0.44, (lx, ly, 0.215), mats["wood"], rot=(rx, ry, 0.0), verts=14)
        created.append(leg)

    # Iconic curved steam-bent wishbone armrest & backrest rail (wraps around -Y back)
    back_arc = add_curve_tube(
        prefix + "_BackArc",
        [
            (-0.23, 0.14, 0.67),
            (-0.25, -0.04, 0.72),
            (-0.18, -0.22, 0.78),
            (0.0, -0.26, 0.80),
            (0.18, -0.22, 0.78),
            (0.25, -0.04, 0.72),
            (0.23, 0.14, 0.67),
        ],
        radius=0.017,
        mat=mats["wood"],
        resolution=10,
        bevel_res=5,
    )
    created.append(back_arc)

    # Left/right vertical posts supporting the curved rail + central Y-shaped wishbone splat
    for side in (-1, 1):
        post = add_curve_tube(
            f"{prefix}_Post_{side}",
            [(side * 0.19, 0.15, 0.43), (side * 0.22, 0.14, 0.67)],
            radius=0.012,
            mat=mats["wood"],
            resolution=6,
            bevel_res=4,
        )
        created.append(post)
        y_branch = add_curve_tube(
            f"{prefix}_YBranch_{side}",
            [(0.0, -0.20, 0.44), (0.0, -0.22, 0.58), (side * 0.085, -0.245, 0.79)],
            radius=0.011,
            mat=mats["wood"],
            resolution=8,
            bevel_res=4,
        )
        created.append(y_branch)

    # Bake local transform into world coordinates and remove pivot empty
    rot_m = Euler((0.0, 0.0, yaw), "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation(Vector(loc))
    xform = trans_m @ rot_m
    for o in created:
        o.matrix_world = xform @ o.matrix_world
    bpy.data.objects.remove(parent, do_unlink=True)


def build_dining_set(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian solid-oak bevelled dining table + 4 bentwood wishbone chairs.
    Long axis along X (~1.42m x 1.50m overall envelope with chairs).
    """
    # Bevelled solid oak tabletop with soft rounded corners
    add_beveled_box("DiningTop", (1.36, 0.86, 0.042), (0.0, 0.0, 0.745), mats["wood"], bevel=0.018, bevel_segs=4)
    # Recessed under-frame apron
    add_beveled_box("DiningApron", (1.16, 0.66, 0.055), (0.0, 0.0, 0.695), mats["wood"], bevel=0.008)

    # 4 gracefully splayed solid oak legs
    for i, (lx, ly, rx, ry) in enumerate((
        (-0.56, 0.33, 0.07, -0.07),
        (0.56, 0.33, 0.07, 0.07),
        (-0.56, -0.33, -0.07, -0.07),
        (0.56, -0.33, -0.07, 0.07),
    )):
        add_tapered_cylinder(f"TableLeg_{i}", 0.020, 0.032, 0.73, (lx, ly, 0.365), mats["wood"], rot=(rx, ry, 0.0), verts=18)

    # Subtle ceramic fruit bowl centerpiece on table
    add_lathe_object(
        "TableBowl",
        [(0.05, 0.0), (0.11, 0.02), (0.135, 0.06), (0.125, 0.068), (0.10, 0.026), (0.04, 0.012)],
        (0.0, 0.0, 0.766),
        mats["ceramic"],
        segments=28,
    )

    # 4 Scandinavian wishbone chairs tucked neatly along the two long sides (±Y)
    build_wishbone_chair("Chair_N1", (-0.34, 0.54, 0.0), math.pi, mats)
    build_wishbone_chair("Chair_N2", (0.34, 0.54, 0.0), math.pi, mats)
    build_wishbone_chair("Chair_S1", (-0.34, -0.54, 0.0), 0.0, mats)
    build_wishbone_chair("Chair_S2", (0.34, -0.54, 0.0), 0.0, mats)


def build_plant(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Architectural Fiddle-Leaf Fig (琴葉榕) in a fluted matte ceramic planter (~0.62m x 0.62m x 1.38m).
    """
    # Fluted ceramic planter pot
    add_lathe_object(
        "PlanterPot",
        [
            (0.145, 0.0),
            (0.175, 0.14),
            (0.185, 0.31),
            (0.182, 0.345),
            (0.165, 0.345),
            (0.160, 0.28),
        ],
        (0.0, 0.0, 0.0),
        mats["ceramic"],
        segments=40,
        flutes=20,
        flute_depth=0.025,
    )
    # Soil mound
    add_tapered_cylinder("PlanterSoil", 0.162, 0.155, 0.03, (0.0, 0.0, 0.315), mats["soil"], verts=24)

    # 3 organic curved wooden trunks
    trunks = [
        [(0.0, 0.0, 0.30), (0.02, 0.01, 0.55), (-0.02, 0.03, 0.85), (0.01, -0.02, 1.18)],
        [(-0.02, 0.01, 0.32), (-0.07, 0.05, 0.58), (-0.13, 0.08, 0.86)],
        [(0.02, -0.01, 0.32), (0.08, -0.05, 0.54), (0.14, -0.09, 0.80)],
    ]
    for idx, pts in enumerate(trunks):
        add_curve_tube(
            f"PlantTrunk_{idx}", pts, radius=0.014, mat=mats["wood_dark"],
            resolution=8, bevel_res=5, radii=[1.2, 0.95, 0.72, 0.5][: len(pts)],
        )

    # 24 sculpted arched violin-shaped fiddle-leaf fig leaves arranged phyllotactically
    golden_angle = 2.399963
    leaf_anchors = [
        (0.01, -0.01, 1.18, 0.22),
        (-0.01, 0.02, 1.08, 0.25),
        (0.00, 0.02, 0.96, 0.27),
        (-0.02, 0.03, 0.84, 0.26),
        (-0.12, 0.07, 0.86, 0.24),
        (-0.09, 0.05, 0.72, 0.24),
        (0.13, -0.08, 0.80, 0.24),
        (0.09, -0.05, 0.66, 0.23),
    ]
    leaf_idx = 0
    for ax, ay, az, base_len in leaf_anchors:
        for k in range(3):
            yaw = leaf_idx * golden_angle
            pitch = 0.25 + (k * 0.22)
            l_len = base_len * (0.86 + 0.14 * ((leaf_idx % 3) / 2.0))
            l_wid = l_len * 0.62

            bm = bmesh.new()
            u_segs, v_segs = 5, 7
            grid: List[List[bmesh.types.BMVert]] = []
            for j in range(v_segs + 1):
                v = j / v_segs  # 0 = petiole base, 1 = leaf tip
                # Fiddle-leaf violin silhouette width curve
                width_profile = math.sin(v * math.pi) * (0.72 + 0.35 * math.sin(v * math.pi * 2.0 - 0.8))
                width_profile = max(0.04, width_profile)
                # Graceful downward arch along length
                z_arch = math.sin(v * math.pi * 0.85) * 0.042 - (v * v) * 0.055
                row = []
                for i in range(u_segs + 1):
                    u = (i / u_segs) * 2.0 - 1.0  # -1..1 across width
                    lx = u * l_wid * 0.5 * width_profile
                    ly = v * l_len
                    # V-cupped midrib + undulating ruffled margin
                    cup = abs(u) * 0.016 * width_profile + math.sin(v * 14.0) * 0.006 * abs(u)
                    row.append(bm.verts.new((lx, ly, z_arch + cup)))
                grid.append(row)
            for j in range(v_segs):
                for i in range(u_segs):
                    bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
            mesh = bpy.data.meshes.new(f"Leaf_{leaf_idx}")
            bm.to_mesh(mesh)
            bm.free()
            leaf_obj = bpy.data.objects.new(f"Leaf_{leaf_idx}", mesh)
            bpy.context.collection.objects.link(leaf_obj)
            leaf_obj.location = (ax, ay, az + (k - 1) * 0.035)
            leaf_obj.rotation_euler = (-pitch, 0.0, yaw)
            sol = leaf_obj.modifiers.new("Solidify", "SOLIDIFY")
            sol.thickness = 0.004
            apply_modifiers(leaf_obj)
            shade_smooth(leaf_obj)
            assign_mat(leaf_obj, mats["foliage"])
            leaf_idx += 1


def build_bath_tub(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Freestanding sculptural Scandinavian oval soaking tub (1.56m x 0.78m x 0.60m)
    with rolled rim & floor-mounted brushed brass gooseneck filler on Blender +Y (= glTF -Z).
    """
    # Continuous double-walled oval soaking tub profile (outer wall -> rolled rim -> inner basin)
    profile = [
        (0.52, 0.00),
        (0.62, 0.04),
        (0.71, 0.18),
        (0.76, 0.38),
        (0.78, 0.55),
        (0.77, 0.585),
        (0.74, 0.595),
        (0.71, 0.580),
        (0.68, 0.42),
        (0.60, 0.16),
        (0.46, 0.075),
        (0.02, 0.070),
    ]
    add_lathe_object(
        "SoakingTubShell", profile, (0.0, 0.0, 0.0), mats["ceramic"],
        segments=48, scale_xy=(1.0, 0.50),
    )

    # Polished drain ring inside floor of tub + overflow slot
    add_tapered_cylinder("TubDrain", 0.028, 0.028, 0.008, (0.0, 0.0, 0.075), mats["metal"], verts=20)

    # Floor-mounted brushed brass freestanding filler faucet on +Y side (= glTF -Z)
    fy = 0.435
    add_tapered_cylinder("FillerBase", 0.055, 0.048, 0.024, (0.0, fy, 0.012), mats["metal"], verts=24)
    add_curve_tube(
        "FillerGooseneck",
        [
            (0.0, fy, 0.02),
            (0.0, fy, 0.45),
            (0.0, fy, 0.84),
            (0.0, fy - 0.05, 0.92),
            (0.0, fy - 0.15, 0.90),
            (0.0, fy - 0.21, 0.81),
            (0.0, fy - 0.22, 0.75),
        ],
        radius=0.016,
        mat=mats["metal"],
        resolution=12,
        bevel_res=6,
    )
    # Slim lever handle on side of filler column
    add_curve_tube(
        "FillerLever",
        [(0.018, fy, 0.72), (0.095, fy, 0.75)],
        radius=0.008,
        mat=mats["metal"],
        resolution=6,
        bevel_res=4,
    )


def build_bath_toilet(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Modern sculpted one-piece ceramic toilet (0.39m x 0.68m x 0.78m).
    Cistern tank at Blender +Y (= glTF -Z), contoured bowl extends toward Blender -Y (= glTF +Z).
    """
    # Rounded one-piece cistern tank (+Y)
    add_beveled_box("ToiletCistern", (0.37, 0.19, 0.75), (0.0, 0.23, 0.375), mats["ceramic"], bevel=0.042, bevel_segs=4, subsurf=1)
    # Recessed dual-flush chrome button on top of cistern
    add_tapered_cylinder("FlushRing", 0.032, 0.032, 0.012, (0.0, 0.23, 0.752), mats["chrome"], verts=24)

    # Smooth skirted lower body connecting cistern to bowl
    add_lathe_object(
        "ToiletSkirt",
        [(0.16, 0.0), (0.17, 0.14), (0.185, 0.30), (0.195, 0.39), (0.17, 0.40), (0.13, 0.28), (0.02, 0.22)],
        (0.0, -0.07, 0.0),
        mats["ceramic"],
        segments=36,
        scale_xy=(0.94, 1.38),
    )

    # Contoured wrap-over soft-close seat & lid
    add_lathe_object(
        "ToiletSeatRim",
        [(0.190, 0.0), (0.196, 0.014), (0.192, 0.028), (0.145, 0.028), (0.145, 0.0)],
        (0.0, -0.08, 0.395),
        mats["ceramic"],
        segments=36,
        scale_xy=(0.95, 1.35),
    )
    add_plush_cushion(
        "ToiletLid", (0.365, 0.47, 0.030), (0.0, -0.075, 0.435),
        mats["ceramic"], puff=0.14, wrinkle_amp=0.0, subdiv_cuts=3,
    )


# ---------------------------------------------------------------------------
# P1 Asset Builders (6 High-Impact Atmosphere & Functional Assets)
# ---------------------------------------------------------------------------

def build_curtains(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Floor-to-ceiling pleated linen/sheer curtains with slim architectural rod (2.10m x 0.16m x 2.24m).
    Rod along X, panels hang down Z with realistic sinusoidal cloth drapery folds.
    """
    # Architectural ceiling/wall rod & finials
    add_tapered_cylinder("CurtainRod", 0.011, 0.011, 2.16, (0.0, 0.0, 2.21), mats["metal"], rot=(0.0, math.pi / 2, 0.0), verts=16)
    for side in (-1, 1):
        add_tapered_cylinder(f"CurtainFinial_{side}", 0.020, 0.020, 0.028, (side * 1.09, 0.0, 2.21), mats["metal"], rot=(0.0, math.pi / 2, 0.0), verts=16)

    # Twin organically pleated drapery panels (left & right with soft center opening)
    for panel_idx, (x0, x1) in enumerate(((-1.02, -0.18), (0.18, 1.02))):
        bm = bmesh.new()
        nx_seg, nz_seg = 36, 18
        grid: List[List[bmesh.types.BMVert]] = []
        width = x1 - x0
        for j in range(nz_seg + 1):
            v = j / nz_seg  # 0 = hem near floor (z=0.02), 1 = top heading (z=2.19)
            z = 0.02 + v * 2.17
            # Subtle flare & softer waves toward bottom hem due to gravity
            flare = 1.0 + (1.0 - v) * 0.08
            amp = 0.042 + (1.0 - v) * 0.018
            row = []
            for i in range(nx_seg + 1):
                u = i / nx_seg
                cx = (x0 + x1) * 0.5
                x = cx + (u - 0.5) * width * flare
                pleat_phase = u * math.tau * 5.5 + panel_idx * 1.1
                y = math.sin(pleat_phase) * amp + math.sin(pleat_phase * 2.0 + v * 2.5) * 0.008 * (1.0 - v)
                row.append(bm.verts.new((x, y, z)))
            grid.append(row)
        for j in range(nz_seg):
            for i in range(nx_seg):
                bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        mesh = bpy.data.meshes.new(f"CurtainPanel_{panel_idx}")
        bm.to_mesh(mesh)
        bm.free()
        panel = bpy.data.objects.new(f"CurtainPanel_{panel_idx}", mesh)
        bpy.context.collection.objects.link(panel)
        sol = panel.modifiers.new("Solidify", "SOLIDIFY")
        sol.thickness = 0.007
        apply_modifiers(panel)
        shade_smooth(panel)
        assign_mat(panel, mats["linen"])


def build_office_desk(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian bevelled-oak desk + sculpted molded-shell swivel desk chair + sleek monitor.
    Desk along X, monitor at Blender +Y (= glTF -Z), chair at Blender -Y (= glTF +Z) facing +Y.
    """
    # Bevelled solid oak tabletop + 2 slim under-desk drawers
    add_beveled_box("DeskTop", (1.36, 0.64, 0.036), (0.0, 0.16, 0.745), mats["wood"], bevel=0.014, bevel_segs=3)
    add_beveled_box("DeskApron", (1.22, 0.52, 0.085), (0.0, 0.16, 0.685), mats["wood"], bevel=0.008)
    for side in (-1, 1):
        add_beveled_box(f"DrawerFront_{side}", (0.56, 0.016, 0.072), (side * 0.30, -0.105, 0.685), mats["wood"], bevel=0.004)
        add_beveled_box(f"DrawerPull_{side}", (0.11, 0.016, 0.012), (side * 0.30, -0.116, 0.685), mats["metal"], bevel=0.003)

    # 4 splayed tapered oak desk legs
    for i, (lx, ly, rx, ry) in enumerate((
        (-0.58, 0.41, 0.07, -0.07),
        (0.58, 0.41, 0.07, 0.07),
        (-0.58, -0.09, -0.07, -0.07),
        (0.58, -0.09, -0.07, 0.07),
    )):
        add_tapered_cylinder(f"DeskLeg_{i}", 0.017, 0.028, 0.72, (lx, ly, 0.36), mats["wood"], rot=(rx, ry, 0.0), verts=16)

    # Felt desk mat + slim curved architectural monitor + brushed aluminum stand
    add_beveled_box("DeskMat", (0.72, 0.34, 0.005), (0.0, 0.06, 0.765), mats["accent"], bevel=0.002)
    add_beveled_box("MonitorBase", (0.20, 0.14, 0.012), (0.0, 0.34, 0.769), mats["metal"], bevel=0.004)
    add_beveled_box("MonitorNeck", (0.042, 0.026, 0.18), (0.0, 0.37, 0.86), mats["metal"], bevel=0.006, rot=(-0.12, 0.0, 0.0))
    add_beveled_box("MonitorBody", (0.62, 0.022, 0.35), (0.0, 0.34, 1.05), mats["dark"], bevel=0.008)
    add_beveled_box("MonitorScreen", (0.59, 0.008, 0.32), (0.0, 0.326, 1.05), mats["screen"], bevel=0.002)
    # Compact keyboard
    add_beveled_box("Keyboard", (0.31, 0.11, 0.012), (-0.04, 0.08, 0.774), mats["ceramic"], bevel=0.004)

    # Sculptural Scandinavian molded-shell desk chair on 5-star swivel base at -Y (facing +Y)
    cy = -0.44
    add_tapered_cylinder("ChairColumn", 0.024, 0.022, 0.35, (0.0, cy, 0.24), mats["metal"], verts=16)
    for k in range(5):
        a = (k / 5.0) * math.tau
        add_curve_tube(
            f"ChairStarLeg_{k}",
            [(0.0, cy, 0.09), (math.cos(a) * 0.26, cy + math.sin(a) * 0.26, 0.045)],
            radius=0.014,
            mat=mats["metal"],
            resolution=5,
            bevel_res=4,
        )
        add_tapered_cylinder(f"ChairCaster_{k}", 0.022, 0.022, 0.038, (math.cos(a) * 0.26, cy + math.sin(a) * 0.26, 0.022), mats["dark"], verts=12)

    # Upholstered contoured seat + curved wraparound shell backrest
    add_plush_cushion("DeskChairSeat", (0.48, 0.45, 0.075), (0.0, cy, 0.445), mats["fabric"], puff=0.18, wrinkle_amp=0.004, subdiv_cuts=3)
    add_curve_tube(
        "DeskChairBackShell",
        [
            (-0.24, cy + 0.12, 0.62),
            (-0.25, cy - 0.08, 0.72),
            (-0.16, cy - 0.22, 0.84),
            (0.0, cy - 0.25, 0.87),
            (0.16, cy - 0.22, 0.84),
            (0.25, cy - 0.08, 0.72),
            (0.24, cy + 0.12, 0.62),
        ],
        radius=0.036,
        mat=mats["fabric"],
        resolution=12,
        bevel_res=6,
    )
    add_plush_cushion(
        "DeskChairLumbar", (0.38, 0.07, 0.34), (0.0, cy - 0.21, 0.68),
        mats["fabric"], rot=(0.14, 0.0, 0.0), puff=0.18, wrinkle_amp=0.004, subdiv_cuts=3,
    )


def build_living_coffee_table(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Nordic circular double-tier bevelled oak coffee table (0.94m x 0.94m x 0.40m)
    with splayed tapered legs and sculpted ceramic tray + sculptural bowl.
    """
    # Chamfered round upper tabletop (lathed for clean architectural bevel)
    add_lathe_object(
        "CoffeeTop",
        [(0.455, 0.348), (0.470, 0.358), (0.470, 0.376), (0.458, 0.386), (0.0, 0.386)],
        (0.0, 0.0, 0.0),
        mats["wood"],
        segments=48,
    )
    # Floating lower round slatted/bevelled shelf
    add_lathe_object(
        "CoffeeLower",
        [(0.32, 0.145), (0.335, 0.153), (0.335, 0.168), (0.322, 0.175), (0.0, 0.175)],
        (0.0, 0.0, 0.0),
        mats["wood"],
        segments=40,
    )
    # 4 gracefully splayed solid oak legs with brass foot ferrules
    for i in range(4):
        a = i * (math.pi / 2.0) + math.pi / 4.0
        ca, sa = math.cos(a), math.sin(a)
        add_curve_tube(
            f"CoffeeLeg_{i}",
            [(ca * 0.29, sa * 0.29, 0.36), (ca * 0.35, sa * 0.35, 0.045)],
            radius=0.017,
            mat=mats["wood"],
            resolution=6,
            bevel_res=5,
            radii=[1.1, 0.78],
        )
        add_tapered_cylinder(f"CoffeeFoot_{i}", 0.013, 0.015, 0.048, (ca * 0.352, sa * 0.352, 0.024), mats["metal"], verts=14)

    # Ceramic tray + minimalist coffee-table book + small vessel
    add_lathe_object(
        "CoffeeTray",
        [(0.14, 0.0), (0.165, 0.008), (0.168, 0.022), (0.158, 0.024), (0.145, 0.010), (0.0, 0.008)],
        (-0.11, 0.06, 0.386),
        mats["ceramic"],
        segments=32,
    )
    add_lathe_object(
        "CoffeeMug",
        [(0.036, 0.0), (0.042, 0.055), (0.040, 0.088), (0.034, 0.088), (0.032, 0.012)],
        (-0.14, 0.09, 0.394),
        mats["accent"],
        segments=22,
    )
    add_beveled_box("CoffeeBook", (0.24, 0.18, 0.024), (0.15, -0.09, 0.398), mats["linen_warm"], bevel=0.004, rot=(0.0, 0.0, 0.28))


def build_floor_lamp(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian curved brass arc floor lamp with travertine/ceramic base and pleated fabric shade.
    """
    # Weighted round stone/ceramic pedestal base + brass collar
    add_lathe_object(
        "LampBase",
        [(0.16, 0.0), (0.165, 0.016), (0.155, 0.042), (0.135, 0.048), (0.0, 0.048)],
        (0.0, 0.0, 0.0),
        mats["ceramic"],
        segments=36,
    )
    add_tapered_cylinder("LampCollar", 0.028, 0.022, 0.05, (0.0, 0.0, 0.07), mats["metal"], verts=20)

    # Gracefully arched brass stem curving softly forward
    add_curve_tube(
        "LampArcStem",
        [
            (0.0, 0.0, 0.08),
            (0.0, -0.02, 0.72),
            (0.0, -0.03, 1.38),
            (0.0, 0.08, 1.66),
            (0.0, 0.26, 1.70),
            (0.0, 0.33, 1.61),
        ],
        radius=0.011,
        mat=mats["metal"],
        resolution=16,
        bevel_res=6,
    )

    # Pleated conical linen lampshade hanging cleanly from arc tip
    add_lathe_object(
        "LampShade",
        [
            (0.22, 1.36),
            (0.18, 1.49),
            (0.125, 1.60),
            (0.118, 1.60),
            (0.172, 1.49),
            (0.212, 1.36),
        ],
        (0.0, 0.33, 0.0),
        mats["shade"],
        segments=48,
        flutes=24,
        flute_depth=0.032,
    )
    # Warm glowing bulb diffuser inside shade
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=12, radius=0.042, location=(0.0, 0.33, 1.50))
    bulb = bpy.context.active_object
    bulb.name = "LampBulb"
    shade_smooth(bulb)
    assign_mat(bulb, mats["glow"])


def build_table_lamp(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Nordic fluted ceramic & brass mushroom/pleated table lamp (0.28m x 0.28m x 0.38m).
    """
    add_lathe_object(
        "TableLampBase",
        [(0.072, 0.0), (0.088, 0.06), (0.084, 0.14), (0.056, 0.195), (0.036, 0.21)],
        (0.0, 0.0, 0.0),
        mats["ceramic"],
        segments=36,
        flutes=18,
        flute_depth=0.035,
    )
    add_tapered_cylinder("TableLampNeck", 0.022, 0.018, 0.045, (0.0, 0.0, 0.225), mats["metal"], verts=20)
    add_lathe_object(
        "TableLampShade",
        [
            (0.145, 0.205),
            (0.138, 0.285),
            (0.105, 0.355),
            (0.065, 0.375),
            (0.058, 0.372),
            (0.100, 0.350),
            (0.130, 0.285),
            (0.138, 0.205),
        ],
        (0.0, 0.0, 0.0),
        mats["shade"],
        segments=42,
        flutes=22,
        flute_depth=0.026,
    )
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.032, location=(0.0, 0.0, 0.285))
    bulb = bpy.context.active_object
    bulb.name = "TableLampBulb"
    shade_smooth(bulb)
    assign_mat(bulb, mats["glow"])


def build_pendant_light(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Iconic Scandinavian PH5-inspired multi-tier layered spun-metal pendant chandelier
    (0.48m diameter x 0.52m total drop). Grounded at z=0 with canopy at top (z=0.52m).
    """
    # Brass ceiling canopy & braided cord down to lamp body
    add_lathe_object(
        "PendantCanopy",
        [(0.062, 0.52), (0.058, 0.495), (0.022, 0.485), (0.012, 0.485)],
        (0.0, 0.0, 0.0),
        mats["metal"],
        segments=28,
    )
    add_tapered_cylinder("PendantCord", 0.005, 0.005, 0.26, (0.0, 0.0, 0.37), mats["metal"], verts=12)

    # Top trumpet neck
    add_lathe_object(
        "PendantTrumpet",
        [(0.042, 0.27), (0.055, 0.23), (0.088, 0.19), (0.080, 0.19), (0.048, 0.23)],
        (0.0, 0.0, 0.0),
        mats["ceramic"],
        segments=36,
    )
    # Main wide flared upper shade (PH5 signature silhouette)
    add_lathe_object(
        "PendantMainShade",
        [
            (0.242, 0.115),
            (0.225, 0.145),
            (0.165, 0.185),
            (0.085, 0.205),
            (0.082, 0.198),
            (0.160, 0.178),
            (0.218, 0.140),
            (0.234, 0.115),
        ],
        (0.0, 0.0, 0.0),
        mats["ceramic"],
        segments=48,
    )
    # Middle reflective accent tier
    add_lathe_object(
        "PendantMidShade",
        [
            (0.152, 0.070),
            (0.132, 0.105),
            (0.095, 0.120),
            (0.090, 0.114),
            (0.126, 0.100),
            (0.145, 0.070),
        ],
        (0.0, 0.0, 0.0),
        mats["accent"],
        segments=40,
    )
    # Lower inverted cup & brass rim ring
    add_lathe_object(
        "PendantLowerBowl",
        [
            (0.020, 0.005),
            (0.075, 0.020),
            (0.108, 0.050),
            (0.100, 0.054),
            (0.068, 0.026),
            (0.018, 0.012),
        ],
        (0.0, 0.0, 0.0),
        mats["ceramic"],
        segments=36,
    )
    # Glowing frosted diffuser core
    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=0.068, location=(0.0, 0.0, 0.092))
    core = bpy.context.active_object
    core.name = "PendantGlowCore"
    core.scale = (1.0, 1.0, 0.68)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    shade_smooth(core)
    assign_mat(core, mats["glow"])


# ---------------------------------------------------------------------------
# Normalization, Dual-LOD Export & Manifest Registration
# ---------------------------------------------------------------------------

CATALOG_SPECS: List[Tuple[str, str, str, Callable[[Dict[str, bpy.types.Material]], None], int, int]] = [
    # (tier, kind, label, builder_fn, high_tris_budget, mobile_tris_budget)
    ("p0", "living_sofa", "北歐布藝三人沙發", build_living_sofa, 24000, 5500),
    ("p0", "bedroom_bed", "北歐實木雙人床組", build_bedroom_bed, 24000, 5500),
    ("p0", "dining_set", "北歐曲木餐桌椅組", build_dining_set, 26000, 6500),
    ("p0", "plant", "大型落地琴葉榕盆栽", build_plant, 18000, 5000),
    ("p0", "bath_tub", "獨立式橢圓浴缸", build_bath_tub, 16000, 4200),
    ("p0", "bath_toilet", "一體式陶瓷馬桶", build_bath_toilet, 14000, 3800),
    ("p1", "curtains", "自然垂墜落地窗簾", build_curtains, 16000, 4500),
    ("p1", "office_desk", "北歐書桌與曲木單椅", build_office_desk, 20000, 5500),
    ("p1", "living_coffee_table", "北歐圓形雙層茶几", build_living_coffee_table, 14000, 3800),
    ("p1", "floor_lamp", "北歐弧形落地燈", build_floor_lamp, 14000, 3800),
    ("p1", "table_lamp", "北歐褶皺陶瓷檯燈", build_table_lamp, 12000, 3200),
    ("p1", "pendant_light", "北歐 PH5 多層吊燈", build_pendant_light, 12000, 3500),
]


def mesh_objects() -> List[bpy.types.Object]:
    return [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]


def count_triangles(objs: List[bpy.types.Object]) -> int:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in objs:
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
        eval_obj.to_mesh_clear()
    return total


def normalize_and_measure() -> Dict[str, float]:
    objs = mesh_objects()
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    mins = Vector((float("inf"), float("inf"), float("inf")))
    maxs = Vector((float("-inf"), float("-inf"), float("-inf")))
    for obj in objs:
        for corner in obj.bound_box:
            pt = obj.matrix_world @ Vector(corner)
            mins.x = min(mins.x, pt.x)
            mins.y = min(mins.y, pt.y)
            mins.z = min(mins.z, pt.z)
            maxs.x = max(maxs.x, pt.x)
            maxs.y = max(maxs.y, pt.y)
            maxs.z = max(maxs.z, pt.z)

    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    min_z = mins.z
    for obj in objs:
        obj.location.x -= cx
        obj.location.y -= cy
        obj.location.z -= min_z
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    size = maxs - mins
    return {
        "width": round(size.x * 100.0, 1),
        "depth": round(size.y * 100.0, 1),
        "height": round(size.z * 100.0, 1),
    }


def decimate_scene(max_tris: int) -> int:
    objs = mesh_objects()
    current = count_triangles(objs)
    if current <= max_tris or current <= 0:
        return current
    ratio = max(0.14, min(0.95, max_tris / float(current)))
    for obj in objs:
        if len(obj.data.polygons) < 40:
            continue
        mod = obj.modifiers.new(name="StudioLOD", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return count_triangles(mesh_objects())


def export_glb(filepath: Path) -> bool:
    filepath.parent.mkdir(parents=True, exist_ok=True)
    # Try Draco compression first; fall back cleanly if distro Blender lacks libextern_draco.so
    for use_draco in (True, False):
        try:
            bpy.ops.export_scene.gltf(
                filepath=str(filepath),
                export_format="GLB",
                use_selection=False,
                export_apply=True,
                export_yup=True,
                export_materials="EXPORT",
                export_draco_mesh_compression_enable=use_draco,
                export_draco_mesh_compression_level=6,
                export_draco_position_quantization=14,
                export_draco_normal_quantization=10,
                export_draco_texcoord_quantization=12,
            )
            if filepath.exists() and filepath.stat().st_size > 256:
                return use_draco
        except Exception:
            if not use_draco:
                raise
    return False


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--tier", choices=["all", "p0", "p1"], default="all")
    parser.add_argument("--out", default="public/models/furniture")
    args = parser.parse_args(argv)

    out_dir = Path(args.out).resolve()
    manifest_path = out_dir / "manifest.json"
    manifest: Dict[str, object] = {
        "version": 1,
        "updatedAt": datetime.date.today().isoformat(),
        "assets": {},
    }
    if manifest_path.exists():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
            if isinstance(existing.get("assets"), dict):
                manifest["assets"] = existing["assets"]
        except Exception:
            pass

    assets = manifest["assets"]
    assert isinstance(assets, dict)

    for tier, kind, label, builder, high_budget, mobile_budget in CATALOG_SPECS:
        if args.tier != "all" and tier != args.tier:
            continue
        clear_scene()
        mats = palette_materials()
        builder(mats)
        dims = normalize_and_measure()

        high_tris = decimate_scene(high_budget)
        high_file = f"{kind}.high.glb"
        draco_used = export_glb(out_dir / high_file)
        high_kb = round((out_dir / high_file).stat().st_size / 1024.0, 1)

        mobile_tris = decimate_scene(mobile_budget)
        mobile_file = f"{kind}.mobile.glb"
        export_glb(out_dir / mobile_file)
        mobile_kb = round((out_dir / mobile_file).stat().st_size / 1024.0, 1)

        assets[kind] = {
            "kind": kind,
            "label": label,
            "lodHighUrl": high_file,
            "lodMobileUrl": mobile_file,
            "dimensionsCm": dims,
            "triangles": {"high": high_tris, "mobile": mobile_tris},
            "license": "CC0",
            "source": "Blender 4.0 Studio Procedural Asset",
        }
        print(
            f"[{tier.upper()}] {kind:20s} | {dims} | "
            f"high={high_tris:5d} tris ({high_kb:5.1f} KB) | "
            f"mobile={mobile_tris:4d} tris ({mobile_kb:5.1f} KB) | draco={draco_used}"
        )

    manifest["updatedAt"] = datetime.date.today().isoformat()
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Updated manifest: {manifest_path} ({len(assets)} assets)")


if __name__ == "__main__":
    main()
