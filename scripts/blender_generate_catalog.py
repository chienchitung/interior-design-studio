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
from mathutils.bvhtree import BVHTree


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
    alpha: float = 1.0,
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
        if alpha < 0.999 and "Alpha" in bsdf.inputs:
            bsdf.inputs["Alpha"].default_value = alpha
            if hasattr(mat, "blend_method"):
                mat.blend_method = "BLEND"
    return mat


def palette_materials() -> Dict[str, bpy.types.Material]:
    """Creates semantic Blender materials that auto-sync with DesignStyle in Three.js."""
    return {
        "fabric": make_material("mat_fabric", (0.86, 0.82, 0.76, 1.0), roughness=0.88, metallic=0.0),
        "accent": make_material("mat_accent", (0.43, 0.51, 0.45, 1.0), roughness=0.84, metallic=0.0),
        "wood": make_material("mat_wood", (0.78, 0.63, 0.45, 1.0), roughness=0.56, metallic=0.02),
        "cabinet": make_material("mat_cabinet", (0.80, 0.66, 0.49, 1.0), roughness=0.52, metallic=0.02),
        "metal": make_material("mat_metal", (0.81, 0.70, 0.49, 1.0), roughness=0.28, metallic=0.84),
        "ceramic": make_material("mat_ceramic", (0.96, 0.95, 0.93, 1.0), roughness=0.14, metallic=0.02, coat=0.75),
        "foliage": make_material("mat_foliage", (0.28, 0.43, 0.26, 1.0), roughness=0.68, metallic=0.0),
        # Non-semantic preserved materials (stay realistic across all styles)
        "linen": make_material("studio_linen_white", (0.95, 0.93, 0.89, 1.0), roughness=0.90, metallic=0.0),
        "linen_warm": make_material("studio_linen_warm", (0.90, 0.86, 0.79, 1.0), roughness=0.88, metallic=0.0),
        "dark": make_material("studio_charcoal", (0.14, 0.15, 0.17, 1.0), roughness=0.45, metallic=0.12),
        "screen": make_material("studio_screen", (0.06, 0.08, 0.11, 1.0), roughness=0.08, metallic=0.15, coat=0.8),
        "soil": make_material("studio_soil", (0.22, 0.17, 0.13, 1.0), roughness=0.95, metallic=0.0),
        "shade": make_material("studio_lamp_shade", (0.96, 0.93, 0.86, 1.0), roughness=0.72, metallic=0.0, emission=(1.0, 0.90, 0.74), emission_strength=0.35),
        "glow": make_material("studio_bulb_glow", (1.0, 0.95, 0.84, 1.0), roughness=0.25, emission=(1.0, 0.88, 0.66), emission_strength=1.8),
        "chrome": make_material("studio_chrome", (0.86, 0.88, 0.90, 1.0), roughness=0.16, metallic=0.92),
        "tub_inner": make_material("studio_tub_inner", (0.91, 0.93, 0.95, 1.0), roughness=0.18, metallic=0.02, coat=0.7),
        "wood_dark": make_material("studio_trunk_wood", (0.36, 0.27, 0.19, 1.0), roughness=0.82, metallic=0.0),
        "mirror": make_material("studio_mirror_glass", (0.86, 0.90, 0.93, 1.0), roughness=0.04, metallic=0.95),
        "mirror_glow": make_material("studio_mirror_glow", (1.0, 0.94, 0.84, 1.0), roughness=0.35, emission=(1.0, 0.89, 0.70), emission_strength=1.2),
        "clear_glass": make_material("studio_clear_glass", (0.82, 0.90, 0.93, 1.0), roughness=0.08, metallic=0.05, coat=0.9, alpha=0.28),
        "amber_glass": make_material("studio_amber_glass", (0.46, 0.25, 0.09, 1.0), roughness=0.12, metallic=0.05, coat=0.85, alpha=0.82),
        "terracotta": make_material("studio_terracotta", (0.72, 0.43, 0.31, 1.0), roughness=0.72, metallic=0.0),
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
    """Creates a plush, subdivided, organically contoured cushion."""
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=subdiv_cuts, use_grid_fill=True)

    for v in bm.verts:
        nx, ny, nz = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0
        r2 = min(1.0, (nx * nx + ny * ny) * 0.5)
        bulge = 1.0 + puff * (1.0 - r2)
        corner = 1.0 - 0.12 * (nx * nx * ny * ny)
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


def _rounded_rect_loop(
    hx: float,
    hy: float,
    corner_r: float,
    z_val: float,
    axis: str = "z",
    samples_per_corner: int = 4,
) -> List[Tuple[float, float, float]]:
    """Generates a closed rounded-rectangle loop for stitched upholstery piping welts."""
    r = min(corner_r, hx * 0.45, hy * 0.45)
    pts_2d: List[Tuple[float, float]] = []
    corners = [
        (hx - r, hy - r, 0.0, math.pi * 0.5),
        (-hx + r, hy - r, math.pi * 0.5, math.pi),
        (-hx + r, -hy + r, math.pi, math.pi * 1.5),
        (hx - r, -hy + r, math.pi * 1.5, math.tau),
    ]
    for cx, cy, a0, a1 in corners:
        for k in range(samples_per_corner):
            a = a0 + (a1 - a0) * (k / float(samples_per_corner))
            pts_2d.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    if axis == "y":
        return [(u, z_val, v) for (u, v) in pts_2d]
    return [(u, v, z_val) for (u, v) in pts_2d]


def add_tailored_cushion(
    name: str,
    size: Tuple[float, float, float],
    loc: Tuple[float, float, float],
    mat: bpy.types.Material,
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    puff: float = 0.14,
    seam_pinch: float = 0.06,
    wrinkle_amp: float = 0.006,
    subdiv_cuts: int = 5,
    piping: bool = True,
    piping_radius: float = 0.008,
    piping_axis: str = "z",
) -> bpy.types.Object:
    """
    Creates a studio-tailored Scandinavian upholstery cushion with subtle top crown,
    stitched perimeter edge pinch, organic corner tension gathers, and optional
    raised tubular piping welts along the upper and lower seams.
    """
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=subdiv_cuts, use_grid_fill=True)

    for v in bm.verts:
        nx, ny, nz = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0
        if piping_axis == "y":
            u, w, thick = nx, nz, ny
        else:
            u, w, thick = nx, ny, nz

        r2 = min(1.0, (u * u + w * w) * 0.5)
        crown = 1.0 + puff * (1.0 - r2) * (1.0 - 0.18 * (u * u * w * w))
        # Subtle tailored inward pinch right near the top/bottom seam edges + crisp corner round
        edge_band = math.exp(-((abs(thick) - 0.86) / 0.18) ** 2)
        perimeter = max(abs(u), abs(w))
        pinch = 1.0 - seam_pinch * edge_band * (perimeter ** 3)
        corner_round = 1.0 - 0.075 * (u * u * w * w)
        # Fine tension folds radiating gently from corners
        corner_gather = (
            math.sin((abs(u) + abs(w)) * 9.0) * 0.45
            + math.cos(u * 6.5 - w * 5.2) * 0.55
        ) * wrinkle_amp * (0.35 + 0.65 * (1.0 - r2))

        if piping_axis == "y":
            x = v.co.x * sx * corner_round * pinch
            z = v.co.z * sz * corner_round * pinch
            y = v.co.y * sy * crown + corner_gather * (1.0 if thick >= 0 else -0.45)
        else:
            x = v.co.x * sx * corner_round * pinch
            y = v.co.y * sy * corner_round * pinch
            z = v.co.z * sz * crown + corner_gather * (1.0 if thick >= 0 else -0.45)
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

    if piping:
        rot_m = Euler(rot, "XYZ").to_matrix().to_4x4()
        trans_m = Matrix.Translation(Vector(loc))
        xform = trans_m @ rot_m
        if piping_axis == "y":
            hx, hy, half_t = sx * 0.478, sz * 0.478, sy * 0.46
        else:
            hx, hy, half_t = sx * 0.478, sy * 0.478, sz * 0.46
        for sign_idx, sign in enumerate((-1.0, 1.0)):
            pts_local = _rounded_rect_loop(hx, hy, min(hx, hy) * 0.16, sign * half_t, axis=piping_axis, samples_per_corner=3)
            pts_world = [tuple(xform @ Vector(p)) for p in pts_local]
            add_curve_tube(
                f"{name}_Piping_{sign_idx}",
                pts_world,
                radius=piping_radius,
                mat=mat,
                resolution=4,
                bevel_res=3,
                cyclic=True,
            )

    return obj


def add_pinched_pillow(
    name: str,
    size: Tuple[float, float, float],
    loc: Tuple[float, float, float],
    mat: bpy.types.Material,
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    karate_chop: float = 0.12,
    wrinkle_amp: float = 0.010,
    piping: bool = True,
    flat_axis: str = "y",
) -> bpy.types.Object:
    """
    Creates a realistic knife-edge pinched pillow/throw cushion:
    - Front & back faces converge cleanly into a thin stitched equatorial seam (no boxy sidewalls!)
    - Subtle pulled-out 'dog-ear' corners with radial corner fabric creases
    - Optional soft top 'karate-chop' indentation like real styled interior photography
    - Optional fine stitched perimeter piping welt
    """
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=6, use_grid_fill=True)

    for v in bm.verts:
        nx, ny, nz = v.co.x * 2.0, v.co.y * 2.0, v.co.z * 2.0
        if flat_axis == "y":
            u, w, t = nx, nz, ny  # u = width, w = height, t = thickness
            su, sw, st = sx, sz, sy
        else:
            u, w, t = nx, ny, nz
            su, sw, st = sx, sy, sz

        # Distance toward the rectangular stitched perimeter (0 at center, 1 at seam)
        edge_dist = max(abs(u), abs(w))
        r_radial = min(1.0, math.hypot(u, w) / 1.414)
        # Knife-edge pinched profile: plump in the middle, razor-thin stitched seam along edges
        seam_profile = max(0.06, (1.0 - (edge_dist ** 2.15)) ** 0.62)
        # Gentle waist pull inward along the mid-edges so the 4 corners read as crisp pillow ears
        ear_pull = 1.0 - 0.085 * (1.0 - abs(u)) * (abs(w) ** 2) - 0.085 * (1.0 - abs(w)) * (abs(u) ** 2)
        # Interior-stylist soft top karate-chop dent on the upper edge (+w)
        chop = 0.0
        if karate_chop > 0.0 and w > 0.15:
            chop = karate_chop * math.exp(-((u / 0.42) ** 2)) * ((w - 0.15) / 0.85) ** 1.6

        # Radial corner tension creases + subtle cloth ripples
        corner_crease = (
            math.sin((u * w) * 14.0) * 0.45
            + math.cos(u * 8.5 + w * 7.2) * 0.35
            + math.sin((u - w) * 11.0) * 0.20
        ) * wrinkle_amp * (0.25 + 0.75 * r_radial) * (1.0 - 0.65 * (edge_dist ** 3))

        u_out = (u * 0.5) * su * ear_pull
        w_out = (w * 0.5) * sw * ear_pull - chop * (sw * 0.28)
        t_out = (t * 0.5) * st * (seam_profile * 1.18) + corner_crease * (1.0 if t >= 0 else -0.6)

        if flat_axis == "y":
            v.co = Vector((u_out, t_out, w_out))
        else:
            v.co = Vector((u_out, w_out, t_out))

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

    if piping:
        rot_m = Euler(rot, "XYZ").to_matrix().to_4x4()
        trans_m = Matrix.Translation(Vector(loc))
        xform = trans_m @ rot_m
        su, sw = (sx, sz) if flat_axis == "y" else (sx, sy)
        # Trace the pinched equatorial perimeter including dog-ear waist curve & karate chop
        pts_world: List[Tuple[float, float, float]] = []
        steps = 36
        for k in range(steps):
            a = (k / float(steps)) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            # Map circle onto rounded square perimeter
            m = max(abs(ca), abs(sa), 1e-4)
            u = ca / m
            w = sa / m
            ear_pull = 1.0 - 0.085 * (1.0 - abs(u)) * (abs(w) ** 2) - 0.085 * (1.0 - abs(w)) * (abs(u) ** 2)
            chop = 0.0
            if karate_chop > 0.0 and w > 0.15:
                chop = karate_chop * math.exp(-((u / 0.42) ** 2)) * ((w - 0.15) / 0.85) ** 1.6
            u_out = (u * 0.5) * su * ear_pull * 0.99
            w_out = (w * 0.5) * sw * ear_pull * 0.99 - chop * (sw * 0.28)
            p_local = Vector((u_out, 0.0, w_out)) if flat_axis == "y" else Vector((u_out, w_out, 0.0))
            pts_world.append(tuple(xform @ p_local))
        add_curve_tube(
            f"{name}_Seam",
            pts_world,
            radius=0.0055,
            mat=mat,
            resolution=3,
            bevel_res=3,
            cyclic=True,
        )

    return obj


def simulate_cloth_drape(
    name: str,
    colliders: List[bpy.types.Object],
    mat: bpy.types.Material,
    grid_nx: int,
    grid_ny: int,
    size_x: float,
    size_y: float,
    start_loc: Tuple[float, float, float],
    start_rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    frames: int = 24,
    thickness: float = 0.020,
    bending: float = 1.6,
    floor_stop_z: float = 0.14,
    asymmetry: float = 0.010,
) -> bpy.types.Object:
    """
    Runs a genuine headless Blender 4.0 Cloth physics simulation over the given collider
    meshes, producing authentic gravity folds, corner pleats, and contoured drapes, then
    bakes the settled frame cleanly into a solidified, smooth mesh.
    """
    added_col_mods: List[Tuple[bpy.types.Object, str]] = []
    for col_obj in colliders:
        has_col = any(m.type == "COLLISION" for m in col_obj.modifiers)
        if not has_col:
            m = col_obj.modifiers.new(name="_TempClothCol", type="COLLISION")
            col_obj.collision.thickness_outer = 0.014
            col_obj.collision.cloth_friction = 14.0
            added_col_mods.append((col_obj, m.name))

    # Temporary invisible floor stopper so hanging cloth settles cleanly above legs/floor
    bpy.ops.mesh.primitive_plane_add(size=4.5, location=(start_loc[0], start_loc[1], floor_stop_z))
    floor_stop = bpy.context.active_object
    floor_stop.name = "_TempClothFloor"
    floor_stop.modifiers.new(name="_TempFloorCol", type="COLLISION")
    floor_stop.collision.thickness_outer = 0.012
    floor_stop.collision.cloth_friction = 20.0

    # Build subdivided cloth sheet with tiny asymmetric ripples so real pleats emerge naturally
    bm = bmesh.new()
    verts_grid: List[List[bmesh.types.BMVert]] = []
    for j in range(grid_ny + 1):
        v = j / float(grid_ny)
        row: List[bmesh.types.BMVert] = []
        for i in range(grid_nx + 1):
            u = i / float(grid_nx)
            lx = (u - 0.5) * size_x
            ly = (v - 0.5) * size_y
            lz = (
                math.sin(u * 9.5 + v * 4.2) * 0.55
                + math.cos(v * 8.1 - u * 5.7) * 0.45
            ) * asymmetry
            row.append(bm.verts.new((lx, ly, lz)))
        verts_grid.append(row)
    for j in range(grid_ny):
        for i in range(grid_nx):
            bm.faces.new((
                verts_grid[j][i],
                verts_grid[j][i + 1],
                verts_grid[j + 1][i + 1],
                verts_grid[j + 1][i],
            ))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    sim_mesh = bpy.data.meshes.new(name + "_SimMesh")
    bm.to_mesh(sim_mesh)
    bm.free()

    sim_obj = bpy.data.objects.new(name + "_Sim", sim_mesh)
    bpy.context.collection.objects.link(sim_obj)
    sim_obj.location = start_loc
    sim_obj.rotation_euler = start_rot

    cloth_mod = sim_obj.modifiers.new(name="Cloth", type="CLOTH")
    cloth_mod.settings.quality = 6
    cloth_mod.settings.mass = 0.45
    cloth_mod.settings.air_damping = 1.5
    cloth_mod.settings.tension_stiffness = 14.0
    cloth_mod.settings.compression_stiffness = 14.0
    cloth_mod.settings.shear_stiffness = 10.0
    cloth_mod.settings.bending_stiffness = bending
    cloth_mod.collision_settings.use_collision = True
    cloth_mod.collision_settings.distance_min = 0.012
    cloth_mod.collision_settings.friction = 12.0

    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = frames
    for frame in range(1, frames + 1):
        scene.frame_set(frame)

    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = sim_obj.evaluated_get(depsgraph)
    baked_mesh = bpy.data.meshes.new_from_object(eval_obj)
    baked_mesh.name = name

    # Transform baked vertices cleanly into world space so object origin sits cleanly at (0,0,0)
    baked_mesh.transform(sim_obj.matrix_world)

    # Clean up temporary simulation object, floor stopper, and collision modifiers
    bpy.data.objects.remove(sim_obj, do_unlink=True)
    bpy.data.objects.remove(floor_stop, do_unlink=True)
    for col_obj, mod_name in added_col_mods:
        mod = col_obj.modifiers.get(mod_name)
        if mod is not None:
            col_obj.modifiers.remove(mod)
    scene.frame_set(1)

    final_obj = bpy.data.objects.new(name, baked_mesh)
    bpy.context.collection.objects.link(final_obj)
    sol = final_obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = thickness
    sol.offset = 0.4
    sub = final_obj.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    apply_modifiers(final_obj)
    shade_smooth(final_obj)
    assign_mat(final_obj, mat)
    return final_obj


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
    Scandinavian 3-seater fabric sofa (2.34m x 0.90m x 0.86m) with tailored piped cushions,
    pinched knife-edge throw pillows, and a Blender Cloth-simulated draped throw blanket.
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
    deck = add_beveled_box("SofaDeck", (2.22, 0.82, 0.13), (0.0, -0.02, 0.24), mats["fabric"], bevel=0.028, subsurf=1)

    # Tailored contoured armrests with subtle inward upholstery seam
    arms: List[bpy.types.Object] = []
    for side in (-1, 1):
        arm = add_tailored_cushion(
            f"SofaArm_{side}",
            (0.19, 0.84, 0.44),
            (side * 1.07, -0.02, 0.44),
            mats["fabric"],
            puff=0.08,
            seam_pinch=0.04,
            wrinkle_amp=0.004,
            subdiv_cuts=4,
            piping=False,
        )
        arms.append(arm)

    # Upholstered back shell (at -Y)
    add_beveled_box("SofaBackShell", (2.20, 0.15, 0.56), (0.0, -0.36, 0.52), mats["fabric"], bevel=0.036, subsurf=1)

    # 3 tailored seat cushions with stitched perimeter piping & gentle seating crown
    seats: List[bpy.types.Object] = []
    for idx, cx in enumerate((-0.652, 0.0, 0.652)):
        seat = add_tailored_cushion(
            f"SeatCushion_{idx}",
            (0.630, 0.72, 0.162),
            (cx, 0.04, 0.388),
            mats["fabric"],
            puff=0.14,
            seam_pinch=0.06,
            wrinkle_amp=0.006,
            subdiv_cuts=5,
            piping=True,
            piping_radius=0.0085,
        )
        seats.append(seat)

    # 3 tailored angled backrest cushions leaning naturally BACK toward -Y back shell (+X rot moves +Z toward -Y)
    for idx, cx in enumerate((-0.652, 0.0, 0.652)):
        add_tailored_cushion(
            f"BackCushion_{idx}",
            (0.620, 0.19, 0.44),
            (cx, -0.255, 0.625),
            mats["fabric"],
            rot=(0.15, 0.0, 0.0),
            puff=0.16,
            seam_pinch=0.07,
            wrinkle_amp=0.008,
            subdiv_cuts=5,
            piping=True,
            piping_radius=0.008,
            piping_axis="y",
        )

    # Interior-stylist asymmetric 2+1 throw pillow composition:
    # +X rot reclines top (+Z) cleanly BACK against the -Y backrest; bottom sits firmly on seat cushion top (~0.47m)
    add_pinched_pillow(
        "ThrowPillow_L",
        (0.44, 0.145, 0.41),
        (-0.76, -0.095, 0.625),
        mats["accent"],
        rot=(0.28, 0.05, -0.42),
        karate_chop=0.13,
        wrinkle_amp=0.011,
        piping=True,
        flat_axis="y",
    )
    add_pinched_pillow(
        "ThrowPillow_Mid",
        (0.42, 0.125, 0.28),
        (-0.48, 0.025, 0.565),
        mats["linen_warm"],
        rot=(0.34, 0.04, -0.18),
        karate_chop=0.08,
        wrinkle_amp=0.009,
        piping=True,
        flat_axis="y",
    )
    add_pinched_pillow(
        "ThrowPillow_R",
        (0.42, 0.14, 0.40),
        (0.64, -0.10, 0.62),
        mats["accent"],
        rot=(0.27, -0.05, 0.36),
        karate_chop=0.12,
        wrinkle_amp=0.011,
        piping=True,
        flat_axis="y",
    )

    # Real Blender Cloth-simulated throw blanket casually draped over the front half of right armrest (+X)
    simulate_cloth_drape(
        name="ThrowBlanket",
        colliders=[arms[1], seats[2], deck],
        mat=mats["accent"],
        grid_nx=22,
        grid_ny=16,
        size_x=0.76,
        size_y=0.48,
        start_loc=(1.07, 0.11, 0.71),
        start_rot=(0.0, 0.12, 0.10),
        frames=22,
        thickness=0.011,
        bending=1.2,
        floor_stop_z=0.16,
    )


def build_bedroom_bed(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian solid-oak & upholstered queen bed (1.66m x 2.12m x 1.05m) with
    real Blender Cloth-simulated duvet, crisp folded-over white sheet cuff, naturally
    draped bed runner cascading down both sides, and boutique 2+2+1 layered pillows.
    Headboard at Blender +Y (= glTF -Z), foot of bed at Blender -Y (= glTF +Z).
    """
    # Solid-oak bed frame with beveled perimeter rails
    frame = add_beveled_box("BedFrame", (1.60, 2.02, 0.17), (0.0, -0.02, 0.21), mats["wood"], bevel=0.018)
    for i, (lx, ly) in enumerate(((-0.72, -0.94), (0.72, -0.94), (-0.72, 0.90), (0.72, 0.90))):
        add_tapered_cylinder(f"BedLeg_{i}", 0.020, 0.032, 0.14, (lx, ly, 0.07), mats["wood"])

    # Upholstered Nordic headboard with 3 tailored piped vertical channel panels (at +Y)
    add_beveled_box("HeadboardBase", (1.66, 0.11, 0.96), (0.0, 0.97, 0.56), mats["wood"], bevel=0.022)
    for idx, hx in enumerate((-0.51, 0.0, 0.51)):
        add_tailored_cushion(
            f"HeadboardPanel_{idx}",
            (0.49, 0.085, 0.72),
            (hx, 0.91, 0.65),
            mats["fabric"],
            puff=0.12,
            seam_pinch=0.05,
            wrinkle_amp=0.003,
            subdiv_cuts=4,
            piping=True,
            piping_radius=0.006,
            piping_axis="y",
        )

    # Tailored plush mattress with crisp fitted white linen sheet
    mattress = add_tailored_cushion(
        "Mattress",
        (1.52, 1.92, 0.23),
        (0.0, -0.02, 0.39),
        mats["linen"],
        puff=0.05,
        seam_pinch=0.03,
        wrinkle_amp=0.003,
        subdiv_cuts=4,
        piping=True,
        piping_radius=0.007,
    )

    # Real Blender Cloth-simulated fluffy duvet draping naturally over left, right, and foot edges
    duvet = simulate_cloth_drape(
        name="BedDuvet",
        colliders=[mattress, frame],
        mat=mats["linen_warm"],
        grid_nx=32,
        grid_ny=34,
        size_x=2.08,
        size_y=1.64,
        start_loc=(0.0, -0.26, 0.575),
        start_rot=(0.0, 0.0, 0.0),
        frames=24,
        thickness=0.034,
        bending=2.2,
        floor_stop_z=0.17,
        asymmetry=0.012,
    )

    # Layered crisp white folded-over top sheet cuff hugging the upper edge of the duvet
    simulate_cloth_drape(
        name="BedSheetCuff",
        colliders=[duvet, mattress, frame],
        mat=mats["linen"],
        grid_nx=30,
        grid_ny=10,
        size_x=2.06,
        size_y=0.34,
        start_loc=(0.0, 0.36, 0.635),
        start_rot=(0.0, 0.0, 0.0),
        frames=20,
        thickness=0.016,
        bending=1.5,
        floor_stop_z=0.22,
        asymmetry=0.008,
    )

    # Real Blender Cloth-simulated knitted bed runner draping cleanly OVER the duvet down BOTH sides
    simulate_cloth_drape(
        name="BedRunner",
        colliders=[duvet, mattress, frame],
        mat=mats["accent"],
        grid_nx=32,
        grid_ny=12,
        size_x=2.16,
        size_y=0.46,
        start_loc=(0.0, -0.66, 0.645),
        start_rot=(0.0, 0.0, 0.0),
        frames=24,
        thickness=0.015,
        bending=1.3,
        floor_stop_z=0.15,
        asymmetry=0.009,
    )

    # Boutique Scandinavian 2 + 2 + 1 layered pillow composition:
    # Headboard is at +Y, so NEGATIVE X rotation tilts top (+Z) cleanly BACK against the headboard!
    for side in (-1, 1):
        # Back layer: 2 crisp white Euro/king pillows propped upright against the upholstered headboard
        add_pinched_pillow(
            f"BackEuroPillow_{side}",
            (0.62, 0.16, 0.46),
            (side * 0.37, 0.76, 0.69),
            mats["linen"],
            rot=(-0.22, 0.0, side * 0.03),
            karate_chop=0.06,
            wrinkle_amp=0.009,
            piping=True,
            flat_axis="y",
        )
        # Mid layer: 2 warm oat-linen sleeping pillows reclining softly in front
        add_pinched_pillow(
            f"SleepPillow_{side}",
            (0.58, 0.15, 0.38),
            (side * 0.36, 0.60, 0.645),
            mats["linen_warm"],
            rot=(-0.34, 0.0, side * 0.06),
            karate_chop=0.08,
            wrinkle_amp=0.010,
            piping=True,
            flat_axis="y",
        )
    # Front hero accent: 1 centered sage lumbar bolster resting solidly against the mid pillows & sheet cuff
    add_pinched_pillow(
        "LumbarPillow_Center",
        (0.64, 0.14, 0.27),
        (0.015, 0.44, 0.60),
        mats["accent"],
        rot=(-0.40, 0.0, -0.04),
        karate_chop=0.09,
        wrinkle_amp=0.010,
        piping=True,
        flat_axis="y",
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

    # Slender warm-linen table runner + ceramic fruit bowl & fluted bud vase centerpiece
    add_beveled_box("TableRunner", (1.28, 0.28, 0.005), (0.0, 0.0, 0.768), mats["linen_warm"], bevel=0.002)
    add_lathe_object(
        "TableBowl",
        [(0.05, 0.0), (0.11, 0.02), (0.135, 0.06), (0.125, 0.068), (0.10, 0.026), (0.04, 0.012)],
        (-0.08, 0.01, 0.770),
        mats["ceramic"],
        segments=28,
    )
    add_lathe_object(
        "TableVase",
        [(0.032, 0.0), (0.054, 0.05), (0.048, 0.11), (0.026, 0.155), (0.030, 0.168), (0.022, 0.164)],
        (0.14, -0.02, 0.770),
        mats["ceramic"],
        segments=24,
        flutes=10,
        flute_depth=0.045,
    )

    # 4 Scandinavian wishbone chairs tucked along ±Y with subtle lived-in micro-angles (±3°–5°)
    build_wishbone_chair("Chair_N1", (-0.34, 0.54, 0.0), math.pi + 0.06, mats)
    build_wishbone_chair("Chair_N2", (0.34, 0.54, 0.0), math.pi - 0.05, mats)
    build_wishbone_chair("Chair_S1", (-0.34, -0.54, 0.0), -0.05, mats)
    build_wishbone_chair("Chair_S2", (0.34, -0.54, 0.0), 0.08, mats)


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

    # Scandinavian solid-oak spa bath caddy resting across rim with rolled towel & candle
    add_beveled_box("TubCaddy", (0.20, 0.76, 0.022), (0.26, 0.0, 0.604), mats["wood"], bevel=0.006)
    add_tapered_cylinder(
        "TubTowelRoll", 0.044, 0.044, 0.16,
        (0.25, -0.14, 0.655), mats["linen"], rot=(0.0, math.pi * 0.5, 0.12), verts=20,
    )
    add_lathe_object(
        "TubCandle",
        [(0.032, 0.0), (0.036, 0.045), (0.035, 0.072), (0.030, 0.072), (0.028, 0.012)],
        (0.27, 0.14, 0.615),
        mats["accent"],
        segments=20,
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
    # Compact keyboard + minimalist mouse + notebook + ceramic mug & brass pen cup
    add_beveled_box("Keyboard", (0.31, 0.11, 0.012), (-0.04, 0.08, 0.774), mats["ceramic"], bevel=0.004)
    add_beveled_box("DeskMouse", (0.056, 0.095, 0.022), (0.20, 0.07, 0.779), mats["ceramic"], bevel=0.010)
    add_beveled_box("DeskNotebook", (0.16, 0.22, 0.014), (-0.46, 0.11, 0.770), mats["linen_warm"], bevel=0.003, rot=(0.0, 0.0, -0.10))
    add_lathe_object(
        "DeskMug",
        [(0.032, 0.0), (0.038, 0.042), (0.037, 0.082), (0.032, 0.082), (0.028, 0.010)],
        (0.45, 0.08, 0.763),
        mats["ceramic"],
        segments=20,
    )
    add_lathe_object(
        "DeskPenCup",
        [(0.030, 0.0), (0.034, 0.095), (0.030, 0.098), (0.026, 0.010)],
        (0.50, 0.25, 0.763),
        mats["metal"],
        segments=20,
    )

    # Sculptural Scandinavian molded-shell desk chair on 5-star swivel base at -Y (facing +Y, slight casual swivel)
    cy = -0.44
    add_tapered_cylinder("ChairColumn", 0.024, 0.022, 0.35, (0.0, cy, 0.24), mats["metal"], verts=16)
    for k in range(5):
        a = (k / 5.0) * math.tau + 0.18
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
    chair_parts: List[bpy.types.Object] = []
    chair_parts.append(
        add_plush_cushion("DeskChairSeat", (0.48, 0.45, 0.075), (0.0, cy, 0.445), mats["fabric"], puff=0.18, wrinkle_amp=0.004, subdiv_cuts=3)
    )
    chair_parts.append(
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
    )
    chair_parts.append(
        add_plush_cushion(
            "DeskChairLumbar", (0.38, 0.07, 0.34), (0.0, cy - 0.21, 0.68),
            mats["fabric"], rot=(0.14, 0.0, 0.0), puff=0.18, wrinkle_amp=0.004, subdiv_cuts=3,
        )
    )
    # Casual 11-degree lived-in chair swivel around its column center (0, cy, 0)
    swivel_m = Matrix.Translation((0.0, cy, 0.0)) @ Euler((0.0, 0.0, 0.19), "XYZ").to_matrix().to_4x4() @ Matrix.Translation((0.0, -cy, 0.0))
    for part in chair_parts:
        part.matrix_world = swivel_m @ part.matrix_world


def build_living_coffee_table(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Nordic circular double-tier bevelled oak coffee table (0.94m x 0.94m x 0.40m)
    with splayed tapered legs and styled tray, stacked art books, ceramic bud vase, and lower shelf magazines.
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

    # Styled ceramic tray + scented candle vessel + sculptural bud vase
    add_lathe_object(
        "CoffeeTray",
        [(0.14, 0.0), (0.172, 0.008), (0.176, 0.022), (0.166, 0.024), (0.150, 0.010), (0.0, 0.008)],
        (-0.12, 0.07, 0.386),
        mats["ceramic"],
        segments=32,
    )
    add_lathe_object(
        "CoffeeCandle",
        [(0.034, 0.0), (0.039, 0.045), (0.038, 0.076), (0.033, 0.076), (0.031, 0.012)],
        (-0.18, 0.09, 0.394),
        mats["accent"],
        segments=22,
    )
    add_lathe_object(
        "CoffeeBudVase",
        [(0.028, 0.0), (0.052, 0.045), (0.048, 0.095), (0.022, 0.132), (0.025, 0.144), (0.018, 0.140)],
        (-0.06, 0.05, 0.394),
        mats["ceramic"],
        segments=24,
        flutes=10,
        flute_depth=0.04,
    )
    # Offset coffee-table art book stack on top + 2 magazines on lower shelf
    add_beveled_box("CoffeeBook_Bottom", (0.26, 0.20, 0.024), (0.15, -0.09, 0.398), mats["linen_warm"], bevel=0.004, rot=(0.0, 0.0, 0.26))
    add_beveled_box("CoffeeBook_Top", (0.22, 0.17, 0.020), (0.16, -0.08, 0.420), mats["accent"], bevel=0.004, rot=(0.0, 0.0, 0.15))
    add_beveled_box("CoffeeMag_Lower1", (0.26, 0.20, 0.014), (-0.04, -0.03, 0.182), mats["linen"], bevel=0.003, rot=(0.0, 0.0, -0.22))
    add_beveled_box("CoffeeMag_Lower2", (0.24, 0.18, 0.014), (-0.02, -0.01, 0.196), mats["linen_warm"], bevel=0.003, rot=(0.0, 0.0, -0.08))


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
# P1 Casework Builders (5 Architectural Storage & Vanity GLB Assets)
# ---------------------------------------------------------------------------

def build_living_tv_console(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian slatted-oak media credenza + slim OLED TV (1.70m x 0.38m x 1.32m).
    Back against Blender +Y (= glTF -Z), cabinet doors & TV face Blender -Y (= glTF +Z).
    """
    # Main cabinet carcass (sits z = 0.14..0.46)
    add_beveled_box("TvCarcass", (1.68, 0.36, 0.32), (0.0, 0.0, 0.30), mats["cabinet"], bevel=0.012, bevel_segs=3)
    # Recessed dark shadow-gap shelf niche in center bay
    add_beveled_box("TvNicheBack", (0.50, 0.02, 0.24), (0.0, 0.12, 0.30), mats["dark"], bevel=0.003)
    add_beveled_box("TvNicheShelf", (0.50, 0.30, 0.018), (0.0, -0.01, 0.28), mats["cabinet"], bevel=0.004)
    # Slim matte media soundbar inside center niche
    add_beveled_box("Soundbar", (0.44, 0.07, 0.045), (0.0, -0.11, 0.315), mats["dark"], bevel=0.008)

    # 4 splayed tapered Scandinavian legs with brushed-brass ferrules
    for i, (lx, ly, rx, ry) in enumerate((
        (-0.72, -0.11, 0.07, 0.08),
        (0.72, -0.11, 0.07, -0.08),
        (-0.72, 0.11, -0.07, 0.08),
        (0.72, 0.11, -0.07, -0.08),
    )):
        add_tapered_cylinder(f"TvLeg_{i}", 0.014, 0.022, 0.145, (lx, ly, 0.072), mats["wood"], rot=(rx, ry, 0.0), verts=16)
        add_tapered_cylinder(f"TvFerrule_{i}", 0.015, 0.017, 0.032, (lx, ly, 0.016), mats["metal"], rot=(rx, ry, 0.0), verts=14)

    # Left & right louvered/slatted oak doors facing -Y (= glTF +Z) with brushed brass pulls
    for side in (-1, 1):
        cx = side * 0.56
        add_beveled_box(f"TvDoorBase_{side}", (0.52, 0.016, 0.275), (cx, -0.184, 0.30), mats["cabinet"], bevel=0.004)
        for s in range(9):
            sx = cx - 0.22 + s * 0.055
            add_beveled_box(f"TvSlat_{side}_{s}", (0.028, 0.010, 0.262), (sx, -0.194, 0.30), mats["wood"], bevel=0.003)
        add_beveled_box(f"TvPull_{side}", (0.095, 0.012, 0.014), (cx - side * 0.14, -0.204, 0.39), mats["metal"], bevel=0.004)

    # Subtle art-book stack + fluted ceramic vase on top of credenza
    add_beveled_box("TvBook1", (0.24, 0.17, 0.026), (-0.64, -0.02, 0.473), mats["linen_warm"], bevel=0.004)
    add_beveled_box("TvBook2", (0.20, 0.15, 0.022), (-0.63, -0.02, 0.497), mats["accent"], bevel=0.004, rot=(0.0, 0.0, 0.08))
    add_lathe_object(
        "TvVase",
        [(0.036, 0.0), (0.058, 0.055), (0.052, 0.115), (0.030, 0.155), (0.034, 0.168), (0.025, 0.165), (0.024, 0.12)],
        (0.66, -0.02, 0.46),
        mats["ceramic"],
        segments=24,
        flutes=10,
        flute_depth=0.05,
    )

    # Sculpted TV stand + thin-bezel OLED TV facing -Y (= glTF +Z)
    add_beveled_box("TvStandBase", (0.38, 0.16, 0.014), (0.0, 0.04, 0.467), mats["dark"], bevel=0.004)
    add_beveled_box("TvStandNeck", (0.075, 0.028, 0.15), (0.0, 0.06, 0.54), mats["dark"], bevel=0.005)
    add_beveled_box("TvBezel", (1.44, 0.026, 0.80), (0.0, 0.068, 0.94), mats["dark"], bevel=0.007)
    add_beveled_box("TvScreen", (1.40, 0.006, 0.76), (0.0, 0.052, 0.94), mats["screen"], bevel=0.002)


def build_wardrobe(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Architectural Scandinavian double-bay shaker wardrobe (1.20m x 0.60m x 2.20m).
    Back against Blender +Y (= glTF -Z), recessed shaker doors & brass handles face Blender -Y (= glTF +Z).
    """
    # Recessed dark toe-kick plinth
    add_beveled_box("WardrobePlinth", (1.16, 0.54, 0.085), (0.0, 0.02, 0.0425), mats["dark"], bevel=0.005)
    # Main beveled carcass (z = 0.085..2.20)
    add_beveled_box("WardrobeBody", (1.20, 0.572, 2.115), (0.0, 0.014, 1.1425), mats["cabinet"], bevel=0.008)
    # Subtle recessed cornice cap
    add_beveled_box("WardrobeCrown", (1.21, 0.585, 0.026), (0.0, 0.010, 2.192), mats["cabinet"], bevel=0.006)

    # 2 architectural shaker doors with recessed inner panel & vertical brushed-brass pulls
    for side in (-1, 1):
        cx = side * 0.298
        # Inner recessed panel
        add_beveled_box(f"WardrobePanel_{side}", (0.584, 0.014, 2.08), (cx, -0.278, 1.14), mats["cabinet"], bevel=0.003)
        # Shaker perimeter stiles & rails (create real shadow depth around inner face)
        for sx in (-0.262, 0.262):
            add_beveled_box(f"WardrobeStile_{side}_{sx:.2f}", (0.060, 0.014, 2.08), (cx + sx, -0.290, 1.14), mats["cabinet"], bevel=0.004)
        for sz in (0.140, 1.140, 2.140):
            rail_h = 0.065 if sz != 1.140 else 0.036
            add_beveled_box(f"WardrobeRail_{side}_{sz:.2f}", (0.47, 0.014, rail_h), (cx, -0.290, sz), mats["cabinet"], bevel=0.004)
        # Tall slender brushed-brass bar handle near center meeting stile
        hx = side * 0.042
        add_tapered_cylinder(f"WardrobePull_{side}", 0.007, 0.007, 0.42, (hx, -0.312, 1.06), mats["metal"], verts=12)
        for pz in (0.90, 1.22):
            add_tapered_cylinder(
                f"WardrobePullPost_{side}_{pz:.2f}", 0.005, 0.005, 0.026,
                (hx, -0.300, pz), mats["metal"], rot=(math.pi * 0.5, 0.0, 0.0), verts=10,
            )


def build_bookcase(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian open-shelf architectural bookcase with curated books & ceramics (1.45m x 0.30m x 1.85m).
    Back against Blender +Y (= glTF -Z), open shelves face Blender -Y (= glTF +Z).
    """
    # 4 tapered solid-oak legs lifting frame cleanly off floor
    for i, (lx, ly) in enumerate(((-0.64, -0.10), (0.64, -0.10), (-0.64, 0.10), (0.64, 0.10))):
        add_tapered_cylinder(f"BookLeg_{i}", 0.013, 0.020, 0.14, (lx, ly, 0.07), mats["wood"], verts=14)

    # Outer beveled frame & subtle back panel (z = 0.14..1.85)
    add_beveled_box("BookBack", (1.41, 0.016, 1.69), (0.0, 0.136, 0.995), mats["wood"], bevel=0.003)
    for side in (-1, 1):
        add_beveled_box(f"BookSide_{side}", (0.034, 0.30, 1.71), (side * 0.708, 0.0, 0.995), mats["wood"], bevel=0.006)
    add_beveled_box("BookTop", (1.45, 0.30, 0.034), (0.0, 0.0, 1.833), mats["wood"], bevel=0.007)
    add_beveled_box("BookBottom", (1.45, 0.30, 0.036), (0.0, 0.0, 0.158), mats["wood"], bevel=0.007)

    # 3 interior shelves + asymmetric vertical dividers
    shelf_zs = [0.54, 0.94, 1.38]
    for idx, sz in enumerate(shelf_zs):
        add_beveled_box(f"BookShelf_{idx}", (1.39, 0.285, 0.026), (0.0, -0.005, sz), mats["wood"], bevel=0.005)
    add_beveled_box("BookDiv_0", (0.024, 0.28, 0.38), (-0.22, -0.005, 0.35), mats["wood"], bevel=0.004)
    add_beveled_box("BookDiv_1", (0.024, 0.28, 0.38), (0.24, -0.005, 0.74), mats["wood"], bevel=0.004)
    add_beveled_box("BookDiv_2", (0.024, 0.28, 0.42), (-0.18, -0.005, 1.16), mats["wood"], bevel=0.004)
    add_beveled_box("BookDiv_3", (0.024, 0.28, 0.43), (0.22, -0.005, 1.60), mats["wood"], bevel=0.004)

    # Curated upright & leaning design books across shelves
    book_mats = [mats["accent"], mats["linen_warm"], mats["dark"], mats["fabric"], mats["ceramic"]]
    clusters = [
        (-0.62, 0.176, 7),
        (0.06, 0.176, 6),
        (-0.58, 0.553, 8),
        (0.32, 0.553, 5),
        (-0.08, 0.953, 7),
        (-0.60, 1.393, 6),
        (0.30, 1.393, 5),
    ]
    for ci, (start_x, base_z, count) in enumerate(clusters):
        x_cur = start_x
        for b in range(count):
            bw = 0.026 + ((ci + b) % 3) * 0.007
            bh = 0.21 + ((ci * 3 + b * 2) % 5) * 0.022
            bd = 0.17 + ((ci + b) % 3) * 0.018
            tilt = -0.18 if (b == count - 1 and ci % 2 == 0) else 0.0
            cx = x_cur + bw * 0.5 + (0.022 if tilt != 0.0 else 0.0)
            add_beveled_box(
                f"Book_{ci}_{b}", (bw, bd, bh), (cx, -0.01, base_z + bh * 0.5),
                book_mats[(ci + b) % len(book_mats)], bevel=0.003, rot=(0.0, tilt, 0.0),
            )
            x_cur += bw + 0.004

    # Horizontal art-book stack + 2 sculpted matte ceramic vessels
    add_beveled_box("BookStack_0", (0.24, 0.19, 0.028), (-0.44, -0.01, 0.967), mats["linen"], bevel=0.004)
    add_beveled_box("BookStack_1", (0.21, 0.17, 0.024), (-0.43, -0.01, 0.993), mats["accent"], bevel=0.004, rot=(0.0, 0.0, 0.06))
    add_lathe_object(
        "ShelfVase_A",
        [(0.042, 0.0), (0.072, 0.07), (0.064, 0.15), (0.036, 0.20), (0.040, 0.215), (0.030, 0.21)],
        (0.46, -0.01, 0.953),
        mats["ceramic"],
        segments=24,
        flutes=10,
        flute_depth=0.05,
    )
    add_lathe_object(
        "ShelfBowl_B",
        [(0.048, 0.0), (0.095, 0.035), (0.105, 0.085), (0.095, 0.092), (0.082, 0.040), (0.040, 0.016)],
        (0.02, -0.01, 1.393),
        mats["ceramic"],
        segments=24,
    )


def build_bedroom_stands(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Pair of Scandinavian 2-drawer bedside nightstands straddling the queen bed (~2.38m x 0.38m x 0.48m).
    Back against Blender +Y (= glTF -Z), drawers & brass pulls face Blender -Y (= glTF +Z).
    """
    for side in (-1, 1):
        cx = side * 1.00
        # 4 splayed tapered solid-oak legs
        for i, (lx, ly) in enumerate(((-0.15, -0.13), (0.15, -0.13), (-0.15, 0.13), (0.15, 0.13))):
            add_tapered_cylinder(f"StandLeg_{side}_{i}", 0.011, 0.017, 0.12, (cx + lx, ly, 0.06), mats["wood"], verts=14)
        # Beveled oak cabinet carcass
        add_beveled_box(f"StandBody_{side}", (0.40, 0.36, 0.34), (cx, 0.0, 0.29), mats["cabinet"], bevel=0.012, bevel_segs=3)
        # 2 recessed-gap drawer fronts + brushed-brass pill handles facing -Y
        for di, dz in enumerate((0.205, 0.372)):
            add_beveled_box(f"StandDrawer_{side}_{di}", (0.36, 0.016, 0.145), (cx, -0.184, dz), mats["cabinet"], bevel=0.005)
            add_beveled_box(f"StandPull_{side}_{di}", (0.085, 0.012, 0.014), (cx, -0.197, dz), mats["metal"], bevel=0.004)
        # Subtle bedside styling objects on top (z = 0.46)
        if side < 0:
            add_beveled_box("StandBook", (0.20, 0.14, 0.024), (cx - 0.04, 0.01, 0.472), mats["linen_warm"], bevel=0.004, rot=(0.0, 0.0, 0.08))
            add_lathe_object(
                "StandCup",
                [(0.028, 0.0), (0.036, 0.035), (0.038, 0.075), (0.032, 0.078), (0.028, 0.012)],
                (cx + 0.09, -0.04, 0.46),
                mats["ceramic"],
                segments=20,
            )
        else:
            add_lathe_object(
                "StandTray",
                [(0.06, 0.0), (0.082, 0.014), (0.076, 0.018), (0.054, 0.006)],
                (cx + 0.03, -0.02, 0.46),
                mats["ceramic"],
                segments=22,
            )


def build_bath_vanity(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian oak fluted bathroom vanity + ceramic vessel sink + brass faucet + backlit round mirror.
    (0.94m x 0.50m x 1.82m). Back against Blender +Y (= glTF -Z), front faces Blender -Y (= glTF +Z).
    """
    # 4 tapered oak legs
    for i, (lx, ly) in enumerate(((-0.38, -0.17), (0.38, -0.17), (-0.38, 0.17), (0.38, 0.17))):
        add_tapered_cylinder(f"VanityLeg_{i}", 0.015, 0.022, 0.24, (lx, ly, 0.12), mats["wood"], verts=16)
    # Vanity cabinet body
    add_beveled_box("VanityCarcass", (0.90, 0.46, 0.52), (0.0, 0.0, 0.50), mats["cabinet"], bevel=0.012)
    # 2 fluted drawers + brass handles facing -Y
    for di, dz in enumerate((0.37, 0.61)):
        add_beveled_box(f"VanityDrawer_{di}", (0.84, 0.016, 0.215), (0.0, -0.234, dz), mats["cabinet"], bevel=0.005)
        for s in range(13):
            sx = -0.378 + s * 0.063
            add_beveled_box(f"VanityFlute_{di}_{s}", (0.028, 0.008, 0.195), (sx, -0.243, dz), mats["wood"], bevel=0.003)
        add_beveled_box(f"VanityPull_{di}", (0.16, 0.014, 0.016), (0.0, -0.252, dz + 0.045), mats["metal"], bevel=0.004)

    # White stone countertop
    add_beveled_box("VanityTop", (0.94, 0.50, 0.040), (0.0, -0.005, 0.78), mats["ceramic"], bevel=0.009)
    # Sculpted thin-walled oval ceramic vessel basin
    add_lathe_object(
        "VanityBasin",
        [
            (0.145, 0.0),
            (0.205, 0.028),
            (0.235, 0.088),
            (0.238, 0.132),
            (0.222, 0.138),
            (0.210, 0.085),
            (0.175, 0.035),
            (0.025, 0.014),
        ],
        (0.0, -0.02, 0.80),
        mats["ceramic"],
        segments=36,
        scale_xy=(1.18, 0.84),
    )
    add_tapered_cylinder("VanityDrain", 0.022, 0.022, 0.006, (0.0, -0.02, 0.816), mats["metal"], verts=16)

    # Smooth curved brushed-brass gooseneck faucet + lever
    add_curve_tube(
        "VanityFaucet",
        [
            (0.0, 0.175, 0.80),
            (0.0, 0.175, 0.96),
            (0.0, 0.145, 1.04),
            (0.0, 0.065, 1.035),
            (0.0, 0.035, 0.965),
        ],
        radius=0.011,
        mat=mats["metal"],
        resolution=12,
        bevel_res=6,
    )
    add_tapered_cylinder("VanityFaucetBase", 0.022, 0.019, 0.045, (0.0, 0.175, 0.822), mats["metal"], verts=16)
    add_tapered_cylinder("VanityLever", 0.005, 0.006, 0.065, (0.032, 0.175, 0.845), mats["metal"], rot=(0.0, math.pi * 0.42, 0.0), verts=10)

    # Minimalist ceramic soap dispenser bottle
    add_lathe_object(
        "VanitySoap",
        [(0.032, 0.0), (0.036, 0.065), (0.034, 0.115), (0.015, 0.130), (0.015, 0.148)],
        (0.32, 0.04, 0.80),
        mats["accent"],
        segments=20,
    )

    # Backlit slim brass-framed round bathroom mirror (against +Y back wall, faces -Y)
    mirror_z = 1.48
    mirror_y = 0.215
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.355, minor_radius=0.012, major_segments=48, minor_segments=12,
        location=(0.0, mirror_y + 0.014, mirror_z), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    glow = bpy.context.active_object
    glow.name = "VanityMirrorGlow"
    shade_smooth(glow)
    assign_mat(glow, mats["mirror_glow"])

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.345, minor_radius=0.010, major_segments=48, minor_segments=12,
        location=(0.0, mirror_y, mirror_z), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    rim = bpy.context.active_object
    rim.name = "VanityMirrorRim"
    shade_smooth(rim)
    assign_mat(rim, mats["metal"])

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=48, radius=0.340, depth=0.014,
        location=(0.0, mirror_y, mirror_z), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    glass = bpy.context.active_object
    glass.name = "VanityMirrorGlass"
    shade_smooth(glass)
    assign_mat(glass, mats["mirror"])


# ---------------------------------------------------------------------------
# P2 Asset Builders (7 High-Frequency Taiwanese-Home Furniture & Decor Assets)
# ---------------------------------------------------------------------------

def build_living_sofa_l(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian L-shaped right-chaise sectional sofa (~2.64m x 1.66m x 0.85m)
    with tailored piped seat/back cushions, asymmetric pinched throw pillows,
    and a Blender Cloth-simulated throw blanket draped across the chaise edge.
    Backrest at Blender -Y (= glTF +Z), seats & chaise face/extend toward Blender +Y (= glTF -Z).
    """
    # L-shaped solid oak recessed plinth frame
    add_beveled_box("LPlinthMain", (2.46, 0.78, 0.072), (0.0, -0.36, 0.145), mats["wood"], bevel=0.014)
    add_beveled_box("LPlinthChaise", (0.80, 0.86, 0.072), (0.83, 0.34, 0.145), mats["wood"], bevel=0.014)

    # 7 splayed tapered oak legs supporting main run + chaise extension
    leg_specs = [
        (-1.14, -0.68, 0.09, 0.09),
        (-1.14, -0.04, -0.09, 0.09),
        (0.00, -0.68, 0.08, 0.0),
        (0.00, -0.04, -0.08, 0.0),
        (1.14, -0.68, 0.09, -0.09),
        (0.50, 0.68, -0.09, 0.08),
        (1.14, 0.68, -0.09, -0.09),
    ]
    for i, (lx, ly, rx, ry) in enumerate(leg_specs):
        add_tapered_cylinder(f"LSofaLeg_{i}", 0.018, 0.029, 0.145, (lx, ly, 0.070), mats["wood"], rot=(rx, ry, 0.0))

    # Upholstered L-shaped base decks
    deck_main = add_beveled_box("LDeckMain", (2.48, 0.82, 0.13), (0.0, -0.36, 0.24), mats["fabric"], bevel=0.028, subsurf=1)
    deck_chaise = add_beveled_box("LDeckChaise", (0.84, 0.90, 0.13), (0.82, 0.34, 0.24), mats["fabric"], bevel=0.028, subsurf=1)

    # Tailored contoured left & right armrests
    add_tailored_cushion(
        "LSofaArm_L", (0.19, 0.86, 0.44), (-1.21, -0.36, 0.44), mats["fabric"],
        puff=0.08, seam_pinch=0.04, wrinkle_amp=0.004, subdiv_cuts=4, piping=False,
    )
    add_tailored_cushion(
        "LSofaArm_R", (0.19, 0.94, 0.44), (1.21, -0.32, 0.44), mats["fabric"],
        puff=0.08, seam_pinch=0.04, wrinkle_amp=0.004, subdiv_cuts=4, piping=False,
    )

    # Full-width upholstered back shell at -Y
    add_beveled_box("LSofaBackShell", (2.52, 0.15, 0.56), (0.0, -0.71, 0.52), mats["fabric"], bevel=0.036, subsurf=1)

    # 2 standard tailored seat cushions + 1 long tailored chaise cushion
    for idx, cx in enumerate((-0.73, 0.02)):
        add_tailored_cushion(
            f"LSeatCushion_{idx}", (0.73, 0.74, 0.165), (cx, -0.28, 0.388), mats["fabric"],
            puff=0.14, seam_pinch=0.06, wrinkle_amp=0.006, subdiv_cuts=5, piping=True, piping_radius=0.0085,
        )
    chaise_seat = add_tailored_cushion(
        "LChaiseCushion", (0.76, 1.48, 0.165), (0.77, 0.09, 0.388), mats["fabric"],
        puff=0.13, seam_pinch=0.06, wrinkle_amp=0.006, subdiv_cuts=5, piping=True, piping_radius=0.0085,
    )

    # 3 tailored angled backrest cushions leaning back toward -Y (+X rot tilts +Z toward -Y)
    for idx, (cx, w) in enumerate(((-0.73, 0.72), (0.02, 0.72), (0.77, 0.74))):
        add_tailored_cushion(
            f"LBackCushion_{idx}", (w, 0.19, 0.44), (cx, -0.595, 0.625), mats["fabric"],
            rot=(0.15, 0.0, 0.0), puff=0.16, seam_pinch=0.07, wrinkle_amp=0.008,
            subdiv_cuts=5, piping=True, piping_radius=0.008, piping_axis="y",
        )

    # Interior-stylist asymmetric 3-pillow arrangement leaning cleanly into -Y backrest
    add_pinched_pillow(
        "LThrowPillow_L", (0.44, 0.145, 0.41), (-0.88, -0.43, 0.625), mats["accent"],
        rot=(0.28, 0.05, -0.42), karate_chop=0.13, wrinkle_amp=0.011, piping=True, flat_axis="y",
    )
    add_pinched_pillow(
        "LThrowPillow_Mid", (0.42, 0.125, 0.28), (-0.56, -0.32, 0.565), mats["linen_warm"],
        rot=(0.34, 0.04, -0.18), karate_chop=0.08, wrinkle_amp=0.009, piping=True, flat_axis="y",
    )
    add_pinched_pillow(
        "LThrowPillow_Chaise", (0.44, 0.14, 0.41), (0.86, -0.43, 0.625), mats["accent"],
        rot=(0.27, -0.05, 0.36), karate_chop=0.12, wrinkle_amp=0.011, piping=True, flat_axis="y",
    )

    # Blender Cloth-simulated throw blanket casually draped across the front-left corner of the chaise
    simulate_cloth_drape(
        name="LChaiseBlanket",
        colliders=[chaise_seat, deck_chaise, deck_main],
        mat=mats["accent"],
        grid_nx=22,
        grid_ny=18,
        size_x=0.68,
        size_y=0.72,
        start_loc=(0.58, 0.56, 0.56),
        start_rot=(0.06, -0.14, -0.12),
        frames=22,
        thickness=0.010,
        bending=1.2,
        floor_stop_z=0.16,
    )


def build_lounge_chair(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Iconic Scandinavian bentwood & upholstered accent lounge chair with matching angled ottoman
    (~0.82m x 1.16m x 0.84m). Backrest at Blender -Y (= glTF +Z), seat & ottoman face Blender +Y (= glTF -Z).
    """
    chair_y = -0.22
    # Sculpted curved oak left & right side frames (armrest -> back post -> splayed legs)
    for side in (-1, 1):
        sx = side * 0.34
        # Sweeping bentwood armrest & front/back leg arch
        add_curve_tube(
            f"LoungeSideArch_{side}",
            [
                (sx, chair_y + 0.28, 0.02),
                (sx, chair_y + 0.26, 0.34),
                (sx, chair_y + 0.24, 0.56),
                (sx, chair_y + 0.02, 0.57),
                (sx, chair_y - 0.24, 0.53),
                (sx, chair_y - 0.31, 0.32),
                (sx, chair_y - 0.34, 0.02),
            ],
            radius=0.022,
            mat=mats["wood"],
            resolution=12,
            bevel_res=6,
            radii=[0.80, 1.0, 1.08, 1.12, 1.04, 0.96, 0.80],
        )
        # Side seat support rail
        add_beveled_box(
            f"LoungeRail_{side}", (0.032, 0.56, 0.044), (sx, chair_y - 0.02, 0.30),
            mats["wood"], bevel=0.008, rot=(-0.09, 0.0, 0.0),
        )
    # Cross stretchers
    add_tapered_cylinder("LoungeCrossFront", 0.016, 0.016, 0.66, (0.0, chair_y + 0.22, 0.27), mats["wood"], rot=(0.0, math.pi * 0.5, 0.0), verts=14)
    add_tapered_cylinder("LoungeCrossBack", 0.016, 0.016, 0.66, (0.0, chair_y - 0.25, 0.22), mats["wood"], rot=(0.0, math.pi * 0.5, 0.0), verts=14)
    # Curved oak rear backrest slats
    for sz in (0.48, 0.64, 0.78):
        add_beveled_box(
            f"LoungeBackSlat_{sz:.2f}", (0.64, 0.022, 0.055), (0.0, chair_y - 0.29 - (sz - 0.48) * 0.22, sz),
            mats["wood"], bevel=0.006, rot=(0.24, 0.0, 0.0),
        )

    # Tailored reclined seat cushion (-X rot raises front +Y edge slightly for ergonomic lounge pitch)
    add_tailored_cushion(
        "LoungeSeat", (0.64, 0.60, 0.145), (0.0, chair_y + 0.01, 0.385), mats["fabric"],
        rot=(-0.09, 0.0, 0.0), puff=0.16, seam_pinch=0.07, wrinkle_amp=0.007,
        subdiv_cuts=5, piping=True, piping_radius=0.008,
    )
    # Tailored reclined backrest cushion leaning back toward -Y (+X rot tilts +Z toward -Y)
    add_tailored_cushion(
        "LoungeBack", (0.63, 0.155, 0.50), (0.0, chair_y - 0.225, 0.62), mats["fabric"],
        rot=(0.24, 0.0, 0.0), puff=0.17, seam_pinch=0.07, wrinkle_amp=0.008,
        subdiv_cuts=5, piping=True, piping_radius=0.008, piping_axis="y",
    )
    # Accent lumbar pillow nestled cleanly in seat crease
    add_pinched_pillow(
        "LoungeLumbar", (0.42, 0.115, 0.24), (0.0, chair_y - 0.10, 0.515), mats["accent"],
        rot=(0.35, 0.0, 0.04), karate_chop=0.07, wrinkle_amp=0.009, piping=True, flat_axis="y",
    )

    # Matching angled oak-framed ottoman footrest in front (+Y)
    ott_y = 0.36
    add_beveled_box("OttomanFrame", (0.54, 0.40, 0.042), (0.0, ott_y, 0.275), mats["wood"], bevel=0.009, rot=(0.08, 0.0, 0.0))
    for i, (lx, ly, rx, ry) in enumerate((
        (-0.23, ott_y - 0.15, 0.08, 0.08),
        (0.23, ott_y - 0.15, 0.08, -0.08),
        (-0.23, ott_y + 0.15, -0.08, 0.08),
        (0.23, ott_y + 0.15, -0.08, -0.08),
    )):
        add_tapered_cylinder(f"OttomanLeg_{i}", 0.013, 0.021, 0.275, (lx, ly, 0.135), mats["wood"], rot=(rx, ry, 0.0), verts=14)
    add_tailored_cushion(
        "OttomanCushion", (0.56, 0.43, 0.125), (0.0, ott_y, 0.355), mats["fabric"],
        rot=(0.08, 0.0, 0.0), puff=0.16, seam_pinch=0.06, wrinkle_amp=0.006,
        subdiv_cuts=4, piping=True, piping_radius=0.007,
    )


def build_shoe_cabinet(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Taiwanese architectural floating entryway shoe cabinet with integrated bench & coat-hook niche
    (1.60m x 0.38m x 2.10m). Back against Blender +Y (= glTF -Z), front doors/bench face Blender -Y (= glTF +Z).
    """
    # Subtle recessed rear support riser (keeps bottom visually floating 18 cm off floor)
    add_beveled_box("EntryFloatSupport", (1.52, 0.10, 0.18), (0.0, 0.13, 0.09), mats["dark"], bevel=0.004)
    # Warm LED indirect floor-wash glow strip beneath floating shoe cabinet
    add_beveled_box("EntryUnderLed", (1.02, 0.024, 0.010), (-0.25, -0.04, 0.182), mats["mirror_glow"], bevel=0.002)

    # Left & center tall floating cabinet (x = -0.80 .. +0.28)
    # Lower shoe cabinet carcass (z = 0.185..0.92)
    add_beveled_box("EntryLowerBody", (1.08, 0.355, 0.735), (-0.26, 0.012, 0.5525), mats["cabinet"], bevel=0.008)
    # 2 lower fluted oak doors facing -Y
    for idx, cx in enumerate((-0.525, 0.005)):
        add_beveled_box(f"EntryLowerDoor_{idx}", (0.520, 0.016, 0.705), (cx, -0.172, 0.5525), mats["cabinet"], bevel=0.004)
        for s in range(9):
            sx = cx - 0.22 + s * 0.055
            add_beveled_box(f"EntrySlat_{idx}_{s}", (0.026, 0.009, 0.685), (sx, -0.183, 0.5525), mats["wood"], bevel=0.0025)
        add_tapered_cylinder(f"EntryLowerPull_{idx}", 0.006, 0.006, 0.16, (cx + (0.19 if idx == 0 else -0.19), -0.196, 0.74), mats["metal"], verts=12)

    # Warm oak recessed mid display niche (z = 0.92..1.34)
    add_beveled_box("EntryNicheBack", (1.06, 0.020, 0.42), (-0.26, 0.170, 1.13), mats["wood"], bevel=0.003)
    add_beveled_box("EntryNicheFloor", (1.08, 0.365, 0.028), (-0.26, 0.008, 0.926), mats["wood"], bevel=0.005)
    add_beveled_box("EntryNicheLeft", (0.028, 0.365, 0.42), (-0.786, 0.008, 1.13), mats["cabinet"], bevel=0.005)
    add_beveled_box("EntryNicheRight", (0.028, 0.365, 0.42), (0.266, 0.008, 1.13), mats["cabinet"], bevel=0.005)
    add_beveled_box("EntryNicheLed", (0.98, 0.018, 0.010), (-0.26, 0.06, 1.330), mats["mirror_glow"], bevel=0.002)
    # Key tray + ceramic reed diffuser inside mid niche
    add_lathe_object(
        "EntryKeyTray",
        [(0.07, 0.0), (0.095, 0.008), (0.100, 0.020), (0.092, 0.022), (0.080, 0.010), (0.0, 0.008)],
        (-0.52, -0.02, 0.940), mats["ceramic"], segments=24,
    )
    add_lathe_object(
        "EntryDiffuser",
        [(0.028, 0.0), (0.040, 0.042), (0.036, 0.095), (0.016, 0.118), (0.018, 0.125), (0.012, 0.120)],
        (0.04, 0.02, 0.940), mats["ceramic"], segments=20,
    )
    for r_idx, (dx, dy) in enumerate(((-0.02, 0.01), (0.0, -0.015), (0.022, 0.012))):
        add_curve_tube(
            f"EntryReed_{r_idx}",
            [(0.04, 0.02, 1.04), (0.04 + dx * 1.4, 0.02 + dy * 1.4, 1.18)],
            radius=0.0025, mat=mats["wood_dark"], resolution=4, bevel_res=3,
        )

    # Upper closed cabinet (z = 1.34..2.10) with clean handleless bevel doors
    add_beveled_box("EntryUpperBody", (1.08, 0.355, 0.76), (-0.26, 0.012, 1.72), mats["cabinet"], bevel=0.008)
    for idx, cx in enumerate((-0.525, 0.005)):
        add_beveled_box(f"EntryUpperDoor_{idx}", (0.522, 0.016, 0.745), (cx, -0.172, 1.72), mats["cabinet"], bevel=0.004)

    # Right integrated dressing bench & slatted coat-hook wall (x = +0.28 .. +0.80)
    add_beveled_box("EntryBenchBack", (0.52, 0.022, 1.915), (0.54, 0.172, 1.142), mats["wood"], bevel=0.004)
    for s in range(9):
        sx = 0.31 + s * 0.056
        add_beveled_box(f"EntryCoatSlat_{s}", (0.028, 0.016, 1.48), (sx, 0.155, 1.24), mats["wood"], bevel=0.003)
    # Bench cabinet box + tailored upholstered bench seat cushion
    add_beveled_box("EntryBenchBox", (0.52, 0.36, 0.22), (0.54, 0.010, 0.295), mats["cabinet"], bevel=0.007)
    add_beveled_box("EntryBenchNiche", (0.46, 0.32, 0.14), (0.54, -0.015, 0.295), mats["dark"], bevel=0.004)
    add_tailored_cushion(
        "EntryBenchSeat", (0.50, 0.35, 0.075), (0.54, 0.005, 0.445), mats["fabric"],
        puff=0.14, seam_pinch=0.05, wrinkle_amp=0.004, subdiv_cuts=4, piping=True, piping_radius=0.006,
    )
    # 3 brushed brass coat pegs + upper hat shelf
    for px in (0.38, 0.54, 0.70):
        add_tapered_cylinder(f"EntryPeg_{px:.2f}", 0.012, 0.016, 0.065, (px, 0.118, 1.56), mats["metal"], rot=(math.pi * 0.5, 0.0, 0.0), verts=14)
    add_beveled_box("EntryTopShelf", (0.52, 0.34, 0.032), (0.54, 0.015, 2.084), mats["cabinet"], bevel=0.006)
    add_beveled_box("EntryRightSide", (0.028, 0.365, 1.915), (0.786, 0.008, 1.142), mats["cabinet"], bevel=0.005)


def build_sideboard(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian fluted-oak credenza / dining sideboard (1.56m x 0.42m x 0.84m)
    with splayed oak legs, slatted sliding doors, center matte drawers, and curated tabletop decor.
    Back against Blender +Y (= glTF -Z), doors & drawers face Blender -Y (= glTF +Z).
    """
    # 4 splayed tapered oak legs + center support leg + brass ferrules
    for i, (lx, ly, rx, ry) in enumerate((
        (-0.68, -0.14, 0.07, 0.07),
        (0.68, -0.14, 0.07, -0.07),
        (-0.68, 0.14, -0.07, 0.07),
        (0.68, 0.14, -0.07, -0.07),
    )):
        add_tapered_cylinder(f"SideboardLeg_{i}", 0.014, 0.024, 0.19, (lx, ly, 0.095), mats["wood"], rot=(rx, ry, 0.0), verts=16)
        add_tapered_cylinder(f"SideboardFerrule_{i}", 0.015, 0.017, 0.038, (lx, ly, 0.019), mats["metal"], rot=(rx, ry, 0.0), verts=14)
    add_tapered_cylinder("SideboardLegCenter", 0.013, 0.018, 0.18, (0.0, 0.0, 0.09), mats["wood"], verts=14)

    # Main beveled carcass (z = 0.19..0.82)
    add_beveled_box("SideboardCarcass", (1.56, 0.40, 0.62), (0.0, 0.008, 0.50), mats["cabinet"], bevel=0.012, bevel_segs=3)
    # Solid oak overhanging beveled top lip
    add_beveled_box("SideboardTop", (1.58, 0.425, 0.028), (0.0, 0.0, 0.824), mats["wood"], bevel=0.008, bevel_segs=3)

    # Left & right fluted vertical oak doors facing -Y
    for side in (-1, 1):
        cx = side * 0.515
        add_beveled_box(f"SideboardDoor_{side}", (0.485, 0.016, 0.575), (cx, -0.196, 0.50), mats["cabinet"], bevel=0.004)
        for s in range(9):
            sx = cx - 0.21 + s * 0.0525
            add_beveled_box(f"SideboardSlat_{side}_{s}", (0.026, 0.010, 0.556), (sx, -0.207, 0.50), mats["wood"], bevel=0.003)
        add_tapered_cylinder(f"SideboardDoorPull_{side}", 0.006, 0.006, 0.16, (cx - side * 0.17, -0.220, 0.56), mats["metal"], verts=12)

    # Center 3 smooth matte drawers with slim horizontal brushed-brass pulls
    for di, dz in enumerate((0.312, 0.500, 0.688)):
        add_beveled_box(f"SideboardDrawer_{di}", (0.505, 0.016, 0.176), (0.0, -0.196, dz), mats["cabinet"], bevel=0.005)
        add_beveled_box(f"SideboardPull_{di}", (0.12, 0.012, 0.014), (0.0, -0.210, dz), mats["metal"], bevel=0.004)

    # Curated dining-credenza tabletop styling (z = 0.838)
    add_lathe_object(
        "SideboardPitcher",
        [(0.048, 0.0), (0.076, 0.06), (0.072, 0.15), (0.044, 0.22), (0.052, 0.255), (0.042, 0.252), (0.036, 0.18)],
        (-0.54, 0.02, 0.838), mats["ceramic"], segments=28, flutes=12, flute_depth=0.035,
    )
    add_beveled_box("SideboardBook1", (0.28, 0.21, 0.026), (-0.06, -0.02, 0.851), mats["linen_warm"], bevel=0.004, rot=(0.0, 0.0, -0.06))
    add_beveled_box("SideboardBook2", (0.24, 0.18, 0.022), (-0.05, -0.02, 0.875), mats["accent"], bevel=0.004, rot=(0.0, 0.0, 0.05))
    add_lathe_object(
        "SideboardTray",
        [(0.11, 0.0), (0.135, 0.007), (0.140, 0.018), (0.132, 0.020), (0.120, 0.009), (0.0, 0.008)],
        (0.46, -0.01, 0.838), mats["metal"], segments=30,
    )
    add_lathe_object(
        "SideboardCandle",
        [(0.034, 0.0), (0.040, 0.05), (0.039, 0.095), (0.034, 0.095), (0.030, 0.012)],
        (0.42, -0.02, 0.846), mats["ceramic"], segments=22,
    )
    add_lathe_object(
        "SideboardBudVase",
        [(0.022, 0.0), (0.038, 0.045), (0.032, 0.098), (0.016, 0.135), (0.019, 0.145), (0.014, 0.142)],
        (0.51, 0.02, 0.846), mats["accent"], segments=20,
    )


def build_vanity_desk(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian solid-oak bedroom dressing vanity with circular backlit brass mirror,
    fluted double drawers, tabletop styling, and a tucked round boucle pouf stool (~1.06m x 0.56m x 1.32m).
    Back against Blender +Y (= glTF -Z), drawers & pouf stool face Blender -Y (= glTF +Z).
    """
    # 4 splayed tapered solid-oak legs with brass ferrules
    for i, (lx, ly, rx, ry) in enumerate((
        (-0.46, 0.20, 0.07, -0.07),
        (0.46, 0.20, 0.07, 0.07),
        (-0.46, -0.14, -0.07, -0.07),
        (0.46, -0.14, -0.07, 0.07),
    )):
        add_tapered_cylinder(f"VanityLeg_{i}", 0.014, 0.023, 0.72, (lx, ly, 0.36), mats["wood"], rot=(rx, ry, 0.0), verts=16)
        add_tapered_cylinder(f"VanityFerrule_{i}", 0.015, 0.017, 0.038, (lx, ly, 0.019), mats["metal"], rot=(rx, ry, 0.0), verts=14)

    # Beveled oak tabletop + apron carcass + 2 fluted drawers facing -Y
    add_beveled_box("VanityTop", (1.06, 0.46, 0.032), (0.0, 0.03, 0.745), mats["wood"], bevel=0.012, bevel_segs=3)
    add_beveled_box("VanityApron", (0.98, 0.40, 0.115), (0.0, 0.03, 0.672), mats["cabinet"], bevel=0.008)
    for side in (-1, 1):
        cx = side * 0.235
        add_beveled_box(f"VanityDrawer_{side}", (0.455, 0.016, 0.098), (cx, -0.175, 0.672), mats["cabinet"], bevel=0.004)
        for s in range(7):
            sx = cx - 0.18 + s * 0.06
            add_beveled_box(f"VanityFlute_{side}_{s}", (0.024, 0.007, 0.088), (sx, -0.185, 0.672), mats["wood"], bevel=0.002)
        add_tapered_cylinder(f"VanityKnob_{side}", 0.013, 0.013, 0.018, (cx, -0.196, 0.672), mats["metal"], rot=(math.pi * 0.5, 0.0, 0.0), verts=16)

    # Circular brushed-brass vanity mirror with subtle warm backlit halo
    mirror_y = 0.19
    mirror_z = 1.07
    add_beveled_box("VanityMirrorBase", (0.24, 0.075, 0.016), (0.0, mirror_y, 0.769), mats["metal"], bevel=0.005)
    for side in (-1, 1):
        add_tapered_cylinder(f"VanityMirrorPost_{side}", 0.008, 0.008, 0.095, (side * 0.08, mirror_y, 0.815), mats["metal"], verts=12)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.250, minor_radius=0.010, major_segments=48, minor_segments=12,
        location=(0.0, mirror_y + 0.010, mirror_z), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    halo = bpy.context.active_object
    halo.name = "VanityDeskHalo"
    shade_smooth(halo)
    assign_mat(halo, mats["mirror_glow"])

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.248, minor_radius=0.011, major_segments=48, minor_segments=12,
        location=(0.0, mirror_y - 0.004, mirror_z), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    rim = bpy.context.active_object
    rim.name = "VanityDeskMirrorRim"
    shade_smooth(rim)
    assign_mat(rim, mats["metal"])

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=48, radius=0.242, depth=0.012,
        location=(0.0, mirror_y, mirror_z), rotation=(math.pi * 0.5, 0.0, 0.0),
    )
    glass = bpy.context.active_object
    glass.name = "VanityDeskMirrorGlass"
    shade_smooth(glass)
    assign_mat(glass, mats["mirror"])

    # Ceramic skincare tray + 2 miniature perfume bottles
    add_lathe_object(
        "VanityCosmeticTray",
        [(0.075, 0.0), (0.098, 0.006), (0.102, 0.016), (0.094, 0.018), (0.082, 0.008), (0.0, 0.007)],
        (-0.34, 0.02, 0.761), mats["ceramic"], segments=24,
    )
    add_tapered_cylinder("VanityPerfume_1", 0.020, 0.020, 0.078, (-0.37, 0.01, 0.808), mats["ceramic"], verts=18)
    add_tapered_cylinder("VanityPerfumeCap_1", 0.011, 0.011, 0.024, (-0.37, 0.01, 0.858), mats["metal"], verts=14)
    add_tapered_cylinder("VanityPerfume_2", 0.016, 0.018, 0.062, (-0.31, 0.04, 0.800), mats["accent"], verts=18)
    add_tapered_cylinder("VanityPerfumeCap_2", 0.009, 0.009, 0.020, (-0.31, 0.04, 0.840), mats["metal"], verts=14)

    # Plush round Scandinavian boucle pouf stool tucked slightly off-center at front (-Y)
    sx, sy = 0.05, -0.14
    add_tapered_cylinder("PoufOakPlinth", 0.165, 0.172, 0.055, (sx, sy, 0.0275), mats["wood"], verts=32)
    add_lathe_object(
        "PoufBody",
        [
            (0.175, 0.052),
            (0.195, 0.115),
            (0.200, 0.240),
            (0.192, 0.360),
            (0.180, 0.405),
            (0.145, 0.425),
            (0.0, 0.432),
        ],
        (sx, sy, 0.0), mats["fabric"], segments=36,
    )
    # Subtle middle upholstery piping band on pouf
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.196, minor_radius=0.007, major_segments=36, minor_segments=10,
        location=(sx, sy, 0.325),
    )
    band = bpy.context.active_object
    band.name = "PoufPiping"
    shade_smooth(band)
    assign_mat(band, mats["fabric"])


def build_plant_monstera(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Lush Scandinavian Monstera Deliciosa (龜背芋) in a ribbed stoneware pot on a crossed oak stand
    (~0.72m x 0.72m x 1.18m).
    """
    # Mid-century crossed solid-oak wooden plant stand
    for i in range(4):
        a = i * (math.pi * 0.5) + math.pi * 0.25
        ca, sa = math.cos(a), math.sin(a)
        add_tapered_cylinder(f"StandPost_{i}", 0.015, 0.017, 0.34, (ca * 0.175, sa * 0.175, 0.17), mats["wood"], verts=14)
    add_beveled_box("StandCross_A", (0.35, 0.026, 0.028), (0.0, 0.0, 0.13), mats["wood"], bevel=0.005, rot=(0.0, 0.0, math.pi * 0.25))
    add_beveled_box("StandCross_B", (0.35, 0.026, 0.028), (0.0, 0.0, 0.13), mats["wood"], bevel=0.005, rot=(0.0, 0.0, -math.pi * 0.25))

    # Ribbed stoneware cylinder planter resting on crossed stand (z = 0.14..0.46)
    add_lathe_object(
        "MonsteraPot",
        [
            (0.145, 0.142),
            (0.162, 0.200),
            (0.168, 0.380),
            (0.165, 0.458),
            (0.150, 0.458),
            (0.146, 0.390),
        ],
        (0.0, 0.0, 0.0), mats["ceramic"], segments=40, flutes=24, flute_depth=0.022,
    )
    add_tapered_cylinder("MonsteraSoil", 0.148, 0.142, 0.035, (0.0, 0.0, 0.425), mats["soil"], verts=24)

    # 11 arching botanical stems + sculpted broad fenestrated-silhouette Monstera leaves
    golden_angle = 2.399963
    leaf_specs = [
        (0.0, 0.22, 0.78, 0.24, 0.34),
        (1.0, 0.26, 0.90, 0.27, 0.30),
        (2.0, 0.24, 0.84, 0.26, 0.38),
        (3.0, 0.28, 1.02, 0.29, 0.26),
        (4.0, 0.25, 0.95, 0.27, 0.32),
        (5.0, 0.20, 1.12, 0.26, 0.20),
        (6.0, 0.30, 0.72, 0.25, 0.46),
        (7.0, 0.27, 0.88, 0.28, 0.36),
        (8.0, 0.22, 1.06, 0.27, 0.24),
        (9.0, 0.29, 0.76, 0.25, 0.44),
        (10.0, 0.16, 1.15, 0.23, 0.18),
    ]
    for idx, (slot, spread, tip_z, leaf_len, droop) in enumerate(leaf_specs):
        yaw = slot * golden_angle + 0.3
        ca, sa = math.cos(yaw), math.sin(yaw)
        p0 = (ca * 0.02, sa * 0.02, 0.43)
        p1 = (ca * (spread * 0.45), sa * (spread * 0.45), 0.43 + (tip_z - 0.43) * 0.62)
        p2 = (ca * spread, sa * spread, tip_z)
        add_curve_tube(
            f"MonsteraStem_{idx}", [p0, p1, p2], radius=0.0085, mat=mats["foliage"],
            resolution=7, bevel_res=4, radii=[1.2, 0.9, 0.65],
        )

        # Build broad heart-shaped Monstera leaf with marginal fenestration notches & midrib fold
        bm = bmesh.new()
        u_segs, v_segs = 8, 9
        grid: List[List[bmesh.types.BMVert]] = []
        leaf_w = leaf_len * 0.88
        for iv in range(v_segs + 1):
            v_t = iv / float(v_segs)
            # Heart-shaped Monstera envelope + 3 distinct lobe notches along each margin
            heart = math.sin(v_t * math.pi) ** 0.72 * (1.18 - 0.36 * v_t)
            notch = 1.0
            for nv in (0.30, 0.54, 0.74):
                dv = abs(v_t - nv)
                if dv < 0.065:
                    notch = min(notch, 0.58 + 0.42 * (dv / 0.065))
            half_w = leaf_w * 0.5 * max(0.06, heart * notch)
            row: List[bmesh.types.BMVert] = []
            for iu in range(u_segs + 1):
                u_t = (iu / float(u_segs)) * 2.0 - 1.0
                ly = v_t * leaf_len
                lx = u_t * half_w
                # Gentle downward tip arch + natural V-shaped midrib crease + slight lobe cup
                lz = (
                    math.sin(v_t * math.pi) * 0.026
                    - (v_t ** 2) * leaf_len * droop
                    + abs(u_t) * 0.018 * math.sin(v_t * math.pi)
                    - (u_t ** 2) * 0.012
                )
                row.append(bm.verts.new((lx, ly, lz)))
            grid.append(row)
        for iv in range(v_segs):
            for iu in range(u_segs):
                bm.faces.new((grid[iv][iu], grid[iv][iu + 1], grid[iv + 1][iu + 1], grid[iv + 1][iu]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        mesh = bpy.data.meshes.new(f"MonsteraLeaf_{idx}")
        bm.to_mesh(mesh)
        bm.free()
        leaf_obj = bpy.data.objects.new(f"MonsteraLeaf_{idx}", mesh)
        bpy.context.collection.objects.link(leaf_obj)
        leaf_obj.location = p2
        leaf_obj.rotation_euler = (-0.22 - droop * 0.45, 0.0, yaw - math.pi * 0.5)
        sol = leaf_obj.modifiers.new("Solidify", "SOLIDIFY")
        sol.thickness = 0.004
        apply_modifiers(leaf_obj)
        shade_smooth(leaf_obj)
        assign_mat(leaf_obj, mats["foliage"])


def build_kitchen_island(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Scandinavian waterfall-stone kitchen island with fluted oak bar front, chef-side matte drawers,
    styled oak cutting board & fruit bowl, and 2 tucked oak-and-linen counter stools (1.50m x 0.80m x 0.88m).
    Chef drawers face Blender -Y (= glTF +Z); breakfast-bar knee overhang & stools are at Blender +Y (= glTF -Z).
    """
    # Waterfall white ceramic/stone countertop & side cheeks (1.50 x 0.80 x 0.88)
    add_beveled_box("IslandTopSlab", (1.50, 0.80, 0.044), (0.0, 0.0, 0.858), mats["ceramic"], bevel=0.008, bevel_segs=3)
    for side in (-1, 1):
        add_beveled_box(f"IslandWaterfall_{side}", (0.044, 0.80, 0.86), (side * 0.728, 0.0, 0.43), mats["ceramic"], bevel=0.007, bevel_segs=3)

    # Recessed dark toe-kick & main cabinet body shifted toward chef side (-Y), reserving 24 cm knee overhang at +Y
    add_beveled_box("IslandToeKick", (1.40, 0.48, 0.095), (0.0, -0.10, 0.0475), mats["dark"], bevel=0.004)
    add_beveled_box("IslandCarcass", (1.415, 0.54, 0.745), (0.0, -0.115, 0.4675), mats["cabinet"], bevel=0.006)

    # Chef-side (-Y) 3 bays x 2 deep drawers with slim horizontal brushed-brass pulls
    for bx in (-0.46, 0.0, 0.46):
        for dz, dh in ((0.295, 0.345), (0.655, 0.335)):
            add_beveled_box(f"IslandDrawer_{bx:.2f}_{dz:.2f}", (0.445, 0.016, dh), (bx, -0.390, dz), mats["cabinet"], bevel=0.004)
            add_beveled_box(f"IslandPull_{bx:.2f}_{dz:.2f}", (0.14, 0.012, 0.013), (bx, -0.404, dz + dh * 0.30), mats["metal"], bevel=0.003)

    # Breakfast-bar side (+Y) fluted oak architectural slat panel beneath overhang
    add_beveled_box("IslandBarBack", (1.41, 0.018, 0.74), (0.0, 0.160, 0.465), mats["wood"], bevel=0.004)
    for s in range(25):
        sx = -0.66 + s * 0.055
        add_beveled_box(f"IslandBarSlat_{s}", (0.026, 0.012, 0.73), (sx, 0.174, 0.465), mats["wood"], bevel=0.0025)

    # 2 compact Scandinavian oak-and-linen counter stools neatly tucked under the +Y overhang
    for idx, sx in enumerate((-0.34, 0.34)):
        sy = 0.255
        for li, (dx, dy, rx, ry) in enumerate((
            (-0.11, -0.10, 0.06, 0.06),
            (0.11, -0.10, 0.06, -0.06),
            (-0.11, 0.10, -0.06, 0.06),
            (0.11, 0.10, -0.06, -0.06),
        )):
            add_tapered_cylinder(f"StoolLeg_{idx}_{li}", 0.012, 0.017, 0.58, (sx + dx, sy + dy, 0.29), mats["wood"], rot=(rx, ry, 0.0), verts=14)
        # Footrest brass ring/bars
        add_tapered_cylinder(f"StoolBarF_{idx}", 0.007, 0.007, 0.22, (sx, sy + 0.10, 0.20), mats["metal"], rot=(0.0, math.pi * 0.5, 0.0), verts=12)
        add_tapered_cylinder(f"StoolBarB_{idx}", 0.007, 0.007, 0.22, (sx, sy - 0.10, 0.20), mats["metal"], rot=(0.0, math.pi * 0.5, 0.0), verts=12)
        # Contoured round upholstered linen stool cushion
        add_lathe_object(
            f"StoolSeat_{idx}",
            [(0.155, 0.575), (0.172, 0.595), (0.170, 0.630), (0.145, 0.648), (0.0, 0.652)],
            (sx, sy, 0.0), mats["fabric"], segments=28,
        )

    # Styled solid-oak cutting board + matte ceramic fruit bowl on countertop (z = 0.88)
    add_beveled_box("IslandBoard", (0.38, 0.25, 0.022), (-0.36, -0.06, 0.891), mats["wood"], bevel=0.006, rot=(0.0, 0.0, 0.06))
    add_lathe_object(
        "IslandFruitBowl",
        [(0.06, 0.0), (0.125, 0.028), (0.148, 0.078), (0.138, 0.086), (0.115, 0.036), (0.052, 0.014)],
        (0.32, 0.02, 0.880), mats["ceramic"], segments=28,
    )


def build_single_bed(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Compact Taiwanese 3.5-ft single-plus Nordic bed (1.08m x 1.98m x 0.98m) tailored
    for 2.2-3.5 ping secondary bedrooms & studies. Headboard at +Y (glTF -Z).
    """
    frame = add_beveled_box("SingleBedFrame", (1.04, 1.92, 0.16), (0.0, -0.02, 0.20), mats["wood"], bevel=0.016)
    for i, (lx, ly) in enumerate(((-0.45, -0.89), (0.45, -0.89), (-0.45, 0.85), (0.45, 0.85))):
        add_tapered_cylinder(f"SingleBedLeg_{i}", 0.018, 0.028, 0.14, (lx, ly, 0.07), mats["wood"])

    # 2-panel upholstered oak headboard
    add_beveled_box("SingleHeadboardBase", (1.08, 0.095, 0.90), (0.0, 0.93, 0.53), mats["wood"], bevel=0.020)
    for idx, hx in enumerate((-0.25, 0.25)):
        add_tailored_cushion(
            f"SingleHeadPanel_{idx}",
            (0.47, 0.075, 0.66),
            (hx, 0.875, 0.62),
            mats["fabric"],
            puff=0.11,
            seam_pinch=0.045,
            wrinkle_amp=0.003,
            subdiv_cuts=4,
            piping=True,
            piping_radius=0.0055,
            piping_axis="y",
        )

    mattress = add_tailored_cushion(
        "SingleMattress",
        (0.98, 1.84, 0.21),
        (0.0, -0.02, 0.375),
        mats["linen"],
        puff=0.045,
        seam_pinch=0.028,
        wrinkle_amp=0.003,
        subdiv_cuts=4,
        piping=True,
        piping_radius=0.006,
    )

    duvet = simulate_cloth_drape(
        name="SingleDuvet",
        colliders=[mattress, frame],
        mat=mats["linen_warm"],
        grid_nx=26,
        grid_ny=30,
        size_x=1.42,
        size_y=1.54,
        start_loc=(0.0, -0.24, 0.545),
        start_rot=(0.0, 0.0, 0.0),
        frames=22,
        thickness=0.028,
        bending=2.1,
        floor_stop_z=0.16,
        asymmetry=0.010,
    )
    simulate_cloth_drape(
        name="SingleBedRunner",
        colliders=[duvet, mattress, frame],
        mat=mats["accent"],
        grid_nx=24,
        grid_ny=14,
        size_x=1.48,
        size_y=0.52,
        start_loc=(0.0, -0.62, 0.605),
        start_rot=(0.0, 0.0, 0.0),
        frames=20,
        thickness=0.014,
        bending=1.5,
        floor_stop_z=0.18,
    )
    # Single plump sleeping pillow + tailored sage lumbar pillow
    add_pinched_pillow(
        "SinglePillowBack",
        (0.64, 0.16, 0.38),
        (0.0, 0.69, 0.635),
        mats["linen"],
        rot=(0.30, 0.0, 0.0),
        karate_chop=0.07,
        wrinkle_amp=0.008,
        piping=True,
        flat_axis="y",
    )
    add_pinched_pillow(
        "SingleLumbarPillow",
        (0.46, 0.13, 0.24),
        (0.0, 0.54, 0.565),
        mats["accent"],
        rot=(0.24, 0.02, -0.05),
        karate_chop=0.05,
        wrinkle_amp=0.006,
        piping=True,
        flat_axis="y",
    )


def build_entry_bench(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Nordic solid-oak entryway shoe bench (0.88m x 0.36m x 0.46m) with slatted
    lower shoe shelf and tailored linen seat cushion.
    """
    # Tapered splayed oak legs
    for i, (lx, ly, rx, ry) in enumerate((
        (-0.39, -0.14, -0.04, 0.05),
        (0.39, -0.14, -0.04, -0.05),
        (-0.39, 0.14, 0.04, 0.05),
        (0.39, 0.14, 0.04, -0.05),
    )):
        add_tapered_cylinder(f"BenchLeg_{i}", 0.016, 0.022, 0.39, (lx, ly, 0.195), mats["wood"], rot=(rx, ry, 0.0))

    # Perimeter oak rails + solid seat deck
    add_beveled_box("BenchSeatDeck", (0.88, 0.36, 0.036), (0.0, 0.0, 0.388), mats["wood"], bevel=0.009)
    for i, ly in enumerate((-0.135, 0.135)):
        add_beveled_box(f"BenchLowerRail_{i}", (0.78, 0.024, 0.024), (0.0, ly, 0.13), mats["wood"], bevel=0.005)
    for i, lx in enumerate((-0.385, 0.385)):
        add_beveled_box(f"BenchSideRail_{i}", (0.024, 0.29, 0.024), (lx, 0.0, 0.13), mats["wood"], bevel=0.005)

    # Slatted oak shoe rack (7 rounded slats)
    for s in range(7):
        sx = -0.30 + s * 0.10
        add_beveled_box(f"ShoeSlat_{s}", (0.042, 0.26, 0.014), (sx, 0.0, 0.144), mats["wood"], bevel=0.003)

    # Tailored piped linen seat cushion
    add_tailored_cushion(
        "BenchCushion",
        (0.84, 0.33, 0.068),
        (0.0, 0.0, 0.436),
        mats["fabric"],
        puff=0.10,
        seam_pinch=0.04,
        wrinkle_amp=0.003,
        subdiv_cuts=4,
        piping=True,
        piping_radius=0.0045,
    )


def build_washer_dryer(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Modern Taiwanese front-load washer-dryer unit (0.60m x 0.60m x 0.85m).
    Front porthole faces Blender -Y (= glTF +Z).
    """
    # 4 matte rubber leveling feet
    for i, (fx, fy) in enumerate(((-0.24, -0.24), (0.24, -0.24), (-0.24, 0.24), (0.24, 0.24))):
        add_tapered_cylinder(f"WasherFoot_{i}", 0.022, 0.024, 0.025, (fx, fy, 0.0125), mats["dark"], verts=16)

    # Main matte-ceramic appliance body + top worktop lid
    add_beveled_box("WasherChassis", (0.595, 0.575, 0.81), (0.0, 0.01, 0.43), mats["ceramic"], bevel=0.014)
    add_beveled_box("WasherTopLid", (0.60, 0.595, 0.028), (0.0, 0.0, 0.836), mats["ceramic"], bevel=0.008)

    # Upper control fascia (z = 0.72..0.82)
    add_beveled_box("WasherDetergentDrawer", (0.18, 0.018, 0.095), (-0.185, -0.282, 0.76), mats["linen"], bevel=0.004)
    add_beveled_box("WasherDrawerPull", (0.08, 0.014, 0.012), (-0.185, -0.292, 0.732), mats["chrome"], bevel=0.003)
    add_beveled_box("WasherDisplayStrip", (0.22, 0.014, 0.068), (0.155, -0.282, 0.76), mats["screen"], bevel=0.004)
    # Brushed chrome rotary cycle dial in center
    add_tapered_cylinder(
        "WasherDialBase", 0.036, 0.038, 0.018, (0.0, -0.285, 0.76), mats["dark"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=28,
    )
    add_tapered_cylinder(
        "WasherDialRing", 0.030, 0.032, 0.026, (0.0, -0.292, 0.76), mats["chrome"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=28,
    )

    # Recessed drum porthole ring + tinted dark glass door + chrome rim
    add_tapered_cylinder(
        "WasherDoorOuterRing", 0.225, 0.232, 0.044, (0.0, -0.282, 0.425), mats["dark"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=40,
    )
    add_tapered_cylinder(
        "WasherDoorChromeTrim", 0.205, 0.205, 0.050, (0.0, -0.286, 0.425), mats["chrome"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=40,
    )
    add_tapered_cylinder(
        "WasherDoorGlass", 0.188, 0.178, 0.056, (0.0, -0.290, 0.425), mats["screen"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=36,
    )
    # Recessed inner drum stainless glint visible inside glass
    add_tapered_cylinder(
        "WasherDrumInner", 0.145, 0.145, 0.020, (0.0, -0.268, 0.425), mats["chrome"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=32,
    )
    # Lower drain service flap
    add_beveled_box("WasherDrainFlap", (0.11, 0.012, 0.075), (0.205, -0.280, 0.095), mats["linen"], bevel=0.003)


def build_shower_screen(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Taiwanese dry-wet bathroom black-frame sliding tempered glass shower screen
    (1.20m x 0.08m x 2.05m) with water-stopper marble curb and sleek vertical handles.
    """
    # Marble water-stopper threshold curb at floor
    add_beveled_box("ShowerCurb", (1.20, 0.075, 0.048), (0.0, 0.0, 0.024), mats["ceramic"], bevel=0.006)
    # Top sliding aluminum rail & bottom guide channel
    add_beveled_box("ShowerTopTrack", (1.20, 0.052, 0.046), (0.0, 0.0, 2.027), mats["dark"], bevel=0.004)
    add_beveled_box("ShowerBottomRail", (1.18, 0.042, 0.018), (0.0, 0.0, 0.056), mats["dark"], bevel=0.003)
    # Left, right, and center vertical aluminum stiles
    for name, px in (("ShowerLeftJamb", -0.585), ("ShowerRightJamb", 0.585), ("ShowerCenterStile", 0.0)):
        add_beveled_box(name, (0.030, 0.044, 1.98), (px, 0.0, 1.04), mats["dark"], bevel=0.003)
    # Subtle architectural mid horizontal bar for visual crispness
    add_beveled_box("ShowerMidBarL", (0.56, 0.022, 0.018), (-0.295, 0.008, 1.04), mats["dark"], bevel=0.002)
    add_beveled_box("ShowerMidBarR", (0.56, 0.022, 0.018), (0.295, -0.008, 1.04), mats["dark"], bevel=0.002)

    # Fixed glass pane (left) & slightly offset sliding glass door pane (right)
    add_beveled_box("ShowerGlassFixed", (0.565, 0.008, 1.94), (-0.295, 0.008, 1.04), mats["clear_glass"], bevel=0.001)
    add_beveled_box("ShowerGlassSlide", (0.565, 0.008, 1.94), (0.295, -0.008, 1.04), mats["clear_glass"], bevel=0.001)

    # Top roller wheels on the sliding door
    for idx, rx in enumerate((0.12, 0.47)):
        add_tapered_cylinder(
            f"ShowerRoller_{idx}", 0.020, 0.020, 0.014, (rx, -0.018, 1.99), mats["chrome"],
            rot=(math.pi * 0.5, 0.0, 0.0), verts=18,
        )
    # Vertical matte-black tubular pull handles on both sides of sliding panel
    for side, sy in (("Out", -0.046), ("In", 0.030)):
        add_tapered_cylinder(f"ShowerHandleBar_{side}", 0.008, 0.008, 0.42, (0.095, sy, 1.04), mats["dark"], verts=14)
        for z_off in (-0.18, 0.18):
            add_tapered_cylinder(
                f"ShowerHandlePost_{side}_{z_off}", 0.006, 0.006, 0.036, (0.095, sy * 0.55, 1.04 + z_off),
                mats["dark"], rot=(math.pi * 0.5, 0.0, 0.0), verts=12,
            )


def build_area_rug(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Woven Nordic bouclé area rug (2.20m x 1.50m x 0.02m) with subtle tactile weave
    undulation, stitched contrast perimeter border, and knotted end fringes.
    """
    # Main plush woven rug body
    add_beveled_box("RugBody", (2.12, 1.48, 0.016), (0.0, 0.0, 0.008), mats["fabric"], bevel=0.005, bevel_segs=2)
    # Subtle contrast stitched architectural border frame inset slightly from edge
    for i, by in enumerate((-0.66, 0.66)):
        add_beveled_box(f"RugBorderH_{i}", (1.96, 0.042, 0.005), (0.0, by, 0.0165), mats["accent"], bevel=0.0015)
    for i, bx in enumerate((-0.96, 0.96)):
        add_beveled_box(f"RugBorderV_{i}", (0.042, 1.36, 0.005), (bx, 0.0, 0.0165), mats["accent"], bevel=0.0015)
    # Delicate hand-knotted linen fringe tassels along left (-X) and right (+X) ends
    for side, sx in (("L", -1.095), ("R", 1.095)):
        for k in range(21):
            fy = -0.68 + k * 0.068
            add_tapered_cylinder(
                f"RugFringe_{side}_{k}", 0.0045, 0.0065, 0.072, (sx, fy, 0.006),
                mats["linen_warm"], rot=(0.0, math.pi * 0.5, (k % 3 - 1) * 0.04), verts=8,
            )


def build_wall_art(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Nordic diptych framed wall art set (1.08m x 0.045m x 0.72m) with solid oak frames,
    linen mat board, and minimalist architectural relief composition. Front faces -Y (glTF +Z).
    """
    for idx, cx in enumerate((-0.28, 0.28)):
        # Solid oak perimeter frame rails (50 x 72 cm each)
        add_beveled_box(f"ArtTop_{idx}", (0.50, 0.042, 0.024), (cx, 0.0, 0.708), mats["wood"], bevel=0.004)
        add_beveled_box(f"ArtBot_{idx}", (0.50, 0.042, 0.024), (cx, 0.0, 0.012), mats["wood"], bevel=0.004)
        add_beveled_box(f"ArtLeft_{idx}", (0.024, 0.042, 0.676), (cx - 0.238, 0.0, 0.36), mats["wood"], bevel=0.004)
        add_beveled_box(f"ArtRight_{idx}", (0.024, 0.042, 0.676), (cx + 0.238, 0.0, 0.36), mats["wood"], bevel=0.004)
        # Recessed warm-linen canvas mat board
        add_beveled_box(f"ArtCanvas_{idx}", (0.456, 0.014, 0.676), (cx, 0.006, 0.36), mats["linen"], bevel=0.002)

    # Left panel relief: terracotta sun disc + sage minimalist arch
    add_tapered_cylinder(
        "ArtSunL", 0.095, 0.095, 0.010, (-0.21, -0.005, 0.49), mats["terracotta"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=32,
    )
    add_beveled_box("ArtArchBaseL", (0.24, 0.012, 0.26), (-0.31, -0.005, 0.24), mats["accent"], bevel=0.005)
    add_tapered_cylinder(
        "ArtArchCapL", 0.12, 0.12, 0.012, (-0.31, -0.005, 0.37), mats["accent"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=28,
    )
    # Right panel relief: warm-beige organic pillar + charcoal balance line + sage dot
    add_beveled_box("ArtBlockR", (0.28, 0.010, 0.34), (0.28, -0.005, 0.33), mats["linen_warm"], bevel=0.006)
    add_beveled_box("ArtLineR", (0.32, 0.012, 0.014), (0.28, -0.008, 0.24), mats["dark"], bevel=0.003)
    add_tapered_cylinder(
        "ArtAccentR", 0.068, 0.068, 0.012, (0.33, -0.008, 0.47), mats["accent"],
        rot=(math.pi * 0.5, 0.0, 0.0), verts=28,
    )


def build_mirror(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Nordic rounded-top full-length solid-oak floor mirror (0.56m x 0.42m x 1.68m)
    with gentle studio tilt and brass-hinged rear oak easel stand. Mirror faces -Y (glTF +Z).
    """
    tilt = 0.095  # subtle ~5.5 deg lean backward
    # Rounded-corner oak surround frame built from vertical stiles + bottom rail + arched top
    add_beveled_box("MirrorBackBoard", (0.54, 0.016, 1.44), (0.0, -0.07, 0.72), mats["wood"], bevel=0.006, rot=(tilt, 0.0, 0.0))
    add_tapered_cylinder(
        "MirrorArchBack", 0.27, 0.27, 0.016, (0.0, 0.00, 1.41), mats["wood"],
        rot=(math.pi * 0.5 + tilt, 0.0, 0.0), verts=36,
    )
    # Crisp reflective mirror pane slightly proud on the front (-Y) side
    add_beveled_box("MirrorGlassBody", (0.48, 0.010, 1.39), (0.0, -0.082, 0.72), mats["mirror"], bevel=0.002, rot=(tilt, 0.0, 0.0))
    add_tapered_cylinder(
        "MirrorGlassArch", 0.24, 0.24, 0.010, (0.0, -0.012, 1.405), mats["mirror"],
        rot=(math.pi * 0.5 + tilt, 0.0, 0.0), verts=36,
    )
    # Outer beveled rim trim rails on left, right, bottom
    for side, sx in (("L", -0.255), ("R", 0.255)):
        add_beveled_box(f"MirrorRim_{side}", (0.032, 0.034, 1.44), (sx, -0.072, 0.72), mats["wood"], bevel=0.007, rot=(tilt, 0.0, 0.0))
    add_beveled_box("MirrorRimBot", (0.54, 0.034, 0.034), (0.0, -0.140, 0.017), mats["wood"], bevel=0.007, rot=(tilt, 0.0, 0.0))

    # Rear folding oak A-frame easel stand + brass hinge chain
    for side, sx in (("L", -0.18), ("R", 0.18)):
        add_beveled_box(f"MirrorEaselLeg_{side}", (0.026, 0.028, 1.24), (sx, 0.145, 0.61), mats["wood"], bevel=0.005, rot=(-0.22, 0.0, 0.0))
    add_beveled_box("MirrorEaselCrossTop", (0.39, 0.024, 0.028), (0.0, 0.04, 1.18), mats["wood"], bevel=0.004)
    add_beveled_box("MirrorEaselCrossLow", (0.39, 0.022, 0.024), (0.0, 0.21, 0.34), mats["wood"], bevel=0.004)
    add_tapered_cylinder("MirrorBrassTie", 0.004, 0.004, 0.28, (0.0, 0.08, 0.42), mats["metal"], rot=(math.pi * 0.5, 0.0, 0.0), verts=10)


def build_vase(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Hand-thrown ribbed Nordic matte ceramic vase (0.24m x 0.24m x 0.44m)
    with 3 curved eucalyptus stems and sculpted oval sage leaves.
    """
    add_lathe_object(
        "CeramicVaseBody",
        [
            (0.055, 0.0),
            (0.088, 0.045),
            (0.098, 0.105),
            (0.086, 0.165),
            (0.052, 0.215),
            (0.044, 0.255),
            (0.054, 0.278),
            (0.046, 0.282),
            (0.036, 0.250),
            (0.036, 0.195),
        ],
        (0.0, 0.0, 0.0),
        mats["ceramic"],
        segments=36,
    )
    # 3 organic curved eucalyptus stems rising from neck
    stems = [
        ((-0.010, 0.0, 0.25), (0.08, -0.22, 0.18), 0.24),
        ((0.008, -0.006, 0.25), (-0.18, 0.16, -0.10), 0.22),
        ((0.0, 0.010, 0.25), (0.14, 0.12, 0.35), 0.20),
    ]
    for si, (base, rot, length) in enumerate(stems):
        bx, by, bz = base
        rx, ry, rz = rot
        dx = math.sin(ry) * length * 0.5
        dy = -math.sin(rx) * length * 0.5
        dz = math.cos(rx) * math.cos(ry) * length * 0.5
        add_tapered_cylinder(
            f"VaseStem_{si}", 0.0025, 0.004, length, (bx + dx, by + dy, bz + dz),
            mats["wood_dark"], rot=rot, verts=8,
        )
        # Sculpted eucalyptus leaves along upper 60% of each stem
        for li, frac in enumerate((0.48, 0.68, 0.86, 1.0)):
            lx = bx + dx * 2.0 * frac
            ly = by + dy * 2.0 * frac
            lz = bz + dz * 2.0 * frac
            for side in (-1, 1):
                if li == 3 and side == -1:
                    continue
                add_beveled_box(
                    f"VaseLeaf_{si}_{li}_{side}",
                    (0.042, 0.028, 0.004),
                    (lx + side * 0.022, ly + (li % 2 - 0.5) * 0.018, lz),
                    mats["foliage"],
                    bevel=0.002,
                    bevel_segs=2,
                    rot=(0.25 * side, 0.35 * side, rz + side * 0.55),
                )


def build_diffuser(mats: Dict[str, bpy.types.Material]) -> None:
    """
    Nordic amber apothecary reed diffuser & ceramic candle tray set (0.20m x 0.14m x 0.28m).
    """
    # Small beveled oak/ceramic oval-feel styling tray
    add_beveled_box("DiffuserTray", (0.20, 0.135, 0.012), (0.0, 0.0, 0.006), mats["ceramic"], bevel=0.005)
    # Amber glass apothecary bottle on left side of tray
    add_lathe_object(
        "DiffuserBottle",
        [
            (0.036, 0.012),
            (0.038, 0.088),
            (0.034, 0.106),
            (0.017, 0.122),
            (0.016, 0.142),
            (0.019, 0.146),
            (0.013, 0.146),
            (0.013, 0.118),
        ],
        (-0.040, 0.0, 0.0),
        mats["amber_glass"],
        segments=28,
    )
    # Brushed brass collar ring on bottle neck
    add_tapered_cylinder("DiffuserBrassCollar", 0.0185, 0.0185, 0.018, (-0.040, 0.0, 0.136), mats["metal"], verts=24)
    # 6 gracefully splayed rattan diffuser reeds
    reed_angles = [
        (0.18, 0.12, 0.0),
        (-0.20, 0.10, 0.3),
        (0.10, -0.22, -0.2),
        (-0.14, -0.16, 0.5),
        (0.05, 0.24, -0.4),
        (-0.22, -0.05, 0.1),
    ]
    for ri, (rx, ry, rz) in enumerate(reed_angles):
        add_tapered_cylinder(
            f"DiffuserReed_{ri}", 0.0020, 0.0024, 0.175,
            (-0.040 + math.sin(ry) * 0.06, -math.sin(rx) * 0.06, 0.195),
            mats["wood_dark"], rot=(rx, ry, rz), verts=8,
        )
    # Companion matte ceramic scented candle jar on right side of tray
    add_tapered_cylinder("CandleJar", 0.033, 0.034, 0.072, (0.046, 0.004, 0.048), mats["linen_warm"], verts=28)
    add_tapered_cylinder("CandleWax", 0.029, 0.029, 0.008, (0.046, 0.004, 0.080), mats["linen"], verts=24)
    add_tapered_cylinder("CandleLidWood", 0.035, 0.035, 0.010, (0.046, -0.038, 0.017), mats["wood"], verts=24)


# ---------------------------------------------------------------------------
# Normalization, Baked Crease Vertex AO, Dual-LOD Export & Manifest Registration
# ---------------------------------------------------------------------------

CATALOG_SPECS: List[Tuple[str, str, str, Callable[[Dict[str, bpy.types.Material]], None], int, int]] = [
    # (tier, kind, label, builder_fn, high_tris_budget, mobile_tris_budget)
    ("p0", "living_sofa", "北歐布藝三人沙發", build_living_sofa, 30000, 6500),
    ("p0", "bedroom_bed", "北歐實木雙人床組", build_bedroom_bed, 32000, 6800),
    ("p0", "dining_set", "北歐曲木餐桌椅組", build_dining_set, 26000, 6500),
    ("p0", "plant", "大型落地琴葉榕盆栽", build_plant, 18000, 5000),
    ("p0", "bath_tub", "獨立式橢圓浴缸", build_bath_tub, 16000, 4200),
    ("p0", "bath_toilet", "一體式陶瓷馬桶", build_bath_toilet, 14000, 3800),
    ("p1", "curtains", "自然垂墜落地窗簾", build_curtains, 16000, 4500),
    ("p1", "office_desk", "北歐書桌與曲木單椅", build_office_desk, 20000, 5500),
    ("p1", "living_coffee_table", "北歐圓形雙層茶几", build_living_coffee_table, 14000, 3800),
    ("p1", "living_tv_console", "北歐格柵電視櫃與電視", build_living_tv_console, 18000, 5000),
    ("p1", "wardrobe", "北歐實木框門衣櫃", build_wardrobe, 14000, 4000),
    ("p1", "bookcase", "北歐開放展示書櫃", build_bookcase, 18000, 5000),
    ("p1", "bedroom_stands", "北歐雙抽床頭櫃組", build_bedroom_stands, 12000, 3600),
    ("p1", "bath_vanity", "北歐格柵浴櫃與背光鏡", build_bath_vanity, 18000, 4800),
    ("p1", "floor_lamp", "北歐弧形落地燈", build_floor_lamp, 14000, 3800),
    ("p1", "table_lamp", "北歐褶皺陶瓷檯燈", build_table_lamp, 12000, 3200),
    ("p1", "pendant_light", "北歐 PH5 多層吊燈", build_pendant_light, 12000, 3500),
    ("p2", "living_sofa_l", "北歐 L 型轉角沙發組", build_living_sofa_l, 32000, 7200),
    ("p2", "lounge_chair", "北歐單人休閒椅組", build_lounge_chair, 22000, 5800),
    ("p2", "shoe_cabinet", "玄關懸浮鞋櫃穿鞋椅", build_shoe_cabinet, 20000, 5600),
    ("p2", "sideboard", "北歐格柵餐邊櫃", build_sideboard, 18000, 5000),
    ("p2", "vanity_desk", "北歐實木梳妝台組", build_vanity_desk, 18000, 5200),
    ("p2", "plant_monstera", "北歐龜背芋陶盆綠植", build_plant_monstera, 18000, 5000),
    ("p2", "kitchen_island", "北歐石紋中島吧台組", build_kitchen_island, 20000, 5600),
    ("p3", "single_bed", "北歐單人加大床組（3.5 尺）", build_single_bed, 24000, 5800),
    ("p3", "entry_bench", "北歐實木玄關穿鞋椅", build_entry_bench, 16000, 4400),
    ("p3", "washer_dryer", "滾筒洗烘衣機", build_washer_dryer, 16000, 4400),
    ("p3", "shower_screen", "乾濕分離黑框玻璃拉門", build_shower_screen, 12000, 3600),
    ("p3", "area_rug", "北歐編織流蘇地毯", build_area_rug, 10000, 3200),
    ("p3", "wall_art", "北歐雙幅實木框掛畫", build_wall_art, 10000, 3200),
    ("p3", "mirror", "北歐實木圓角全身立鏡", build_mirror, 12000, 3600),
    ("p3", "vase", "北歐手作陶釉花瓶枝葉", build_vase, 12000, 3600),
    ("p3", "diffuser", "北歐琥珀玻璃擴香組", build_diffuser, 10000, 3200),
]

AO_EXEMPT_MATERIALS = {
    "studio_lamp_shade",
    "studio_bulb_glow",
    "studio_mirror_glow",
    "studio_mirror_glass",
    "studio_screen",
    "studio_clear_glass",
    "studio_amber_glass",
}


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


def bake_scene_vertex_ao(
    samples: int = 24,
    max_dist: float = 0.46,
    min_ao: float = 0.48,
    include_ground: bool = True,
) -> None:
    """
    Computes multi-ray BVH hemisphere Ambient Occlusion across all meshes in the asset
    (plus a virtual floor plane at z=0) and stores it as neutral grayscale `COLOR_0`
    vertex colors. Because AO is pure grayscale, Three.js multiplies it cleanly with
    any live fabric/leather/wood swatch color without muddying or locking the hue.
    """
    objs = mesh_objects()
    if not objs:
        return

    # Build one combined world-space BVHTree of all non-emissive geometry + floor bounce plane
    bm = bmesh.new()
    for obj in objs:
        mesh = obj.data
        mesh.calc_loop_triangles()
        mat = obj.matrix_world
        v_offset = len(bm.verts)
        new_verts = [bm.verts.new(mat @ v.co) for v in mesh.vertices]
        for tri in mesh.loop_triangles:
            try:
                bm.faces.new((
                    new_verts[tri.vertices[0]],
                    new_verts[tri.vertices[1]],
                    new_verts[tri.vertices[2]],
                ))
            except ValueError:
                pass
    if include_ground:
        g0 = bm.verts.new((-4.0, -4.0, -0.002))
        g1 = bm.verts.new((4.0, -4.0, -0.002))
        g2 = bm.verts.new((4.0, 4.0, -0.002))
        g3 = bm.verts.new((-4.0, 4.0, -0.002))
        bm.faces.new((g0, g1, g2, g3))

    bvh = BVHTree.FromBMesh(bm)
    bm.free()

    # Precompute deterministic golden-angle cosine-weighted hemisphere directions in local tangent space
    golden_angle = math.pi * (3.0 - math.sqrt(5.0))
    hemi_dirs: List[Tuple[float, float, float]] = []
    for i in range(samples):
        u = (i + 0.5) / float(samples)
        r = math.sqrt(u)
        theta = i * golden_angle
        lx = r * math.cos(theta)
        ly = r * math.sin(theta)
        lz = math.sqrt(max(0.0, 1.0 - u))
        hemi_dirs.append((lx, ly, lz))

    for obj in objs:
        mesh = obj.data
        mat_names = {m.name for m in mesh.materials if m is not None}
        is_exempt = bool(mat_names & AO_EXEMPT_MATERIALS)

        # Remove stale color attributes so only our single clean AO attribute exports as COLOR_0
        while len(mesh.color_attributes) > 0:
            mesh.color_attributes.remove(mesh.color_attributes[0])
        ca = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
        mesh.color_attributes.active_color = ca

        if is_exempt:
            for item in ca.data:
                item.color = (1.0, 1.0, 1.0, 1.0)
            continue

        world = obj.matrix_world
        normal_mat = world.to_3x3().inverted_safe().transposed()
        vert_ao: List[float] = [1.0] * len(mesh.vertices)

        for vi, v in enumerate(mesh.vertices):
            p = world @ v.co
            n = (normal_mat @ v.normal).normalized()
            if n.length_squared < 1e-6:
                vert_ao[vi] = 1.0
                continue
            # Build orthonormal tangent basis around n
            up = Vector((0.0, 0.0, 1.0)) if abs(n.z) < 0.92 else Vector((1.0, 0.0, 0.0))
            t = n.cross(up).normalized()
            b = n.cross(t)
            origin = p + n * 0.0045
            occ = 0.0
            for lx, ly, lz in hemi_dirs:
                direction = t * lx + b * ly + n * lz
                hit_loc, _hit_norm, _hit_idx, hit_dist = bvh.ray_cast(origin, direction, max_dist)
                if hit_loc is not None and hit_dist > 0.0015:
                    # Smooth quadratic distance falloff: close creases darken strongly, far walls softly
                    falloff = 1.0 - (hit_dist / max_dist)
                    occ += falloff * falloff
            raw_ao = max(0.0, min(1.0, 1.0 - (occ / float(samples)) * 1.18))
            vert_ao[vi] = min_ao + (1.0 - min_ao) * (raw_ao ** 0.85)

        for poly in mesh.polygons:
            for li in poly.loop_indices:
                a = vert_ao[mesh.loops[li].vertex_index]
                ca.data[li].color = (a, a, a, 1.0)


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
                export_colors=True,
                export_materials="EXPORT",
                export_draco_mesh_compression_enable=use_draco,
                export_draco_mesh_compression_level=6,
                export_draco_position_quantization=14,
                export_draco_normal_quantization=10,
                export_draco_texcoord_quantization=12,
                export_draco_color_quantization=10,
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
    parser.add_argument("--tier", choices=["all", "p0", "p1", "p2", "p3"], default="all")
    parser.add_argument("--only", default="", help="Optional comma-separated furniture kinds to regenerate")
    parser.add_argument("--out", default="public/models/furniture")
    args = parser.parse_args(argv)
    only_set = {k.strip() for k in args.only.split(",") if k.strip()}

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
        if only_set and kind not in only_set:
            continue
        clear_scene()
        mats = palette_materials()
        builder(mats)
        dims = normalize_and_measure()

        high_tris = decimate_scene(high_budget)
        include_ground = kind not in {"pendant_light", "curtains"}
        bake_scene_vertex_ao(samples=24, max_dist=0.46, min_ao=0.48, include_ground=include_ground)
        high_file = f"{kind}.high.glb"
        draco_used = export_glb(out_dir / high_file)
        high_kb = round((out_dir / high_file).stat().st_size / 1024.0, 1)

        mobile_tris = decimate_scene(mobile_budget)
        bake_scene_vertex_ao(samples=16, max_dist=0.46, min_ao=0.48, include_ground=include_ground)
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
            "source": "Blender 4.0 Studio Asset (Cloth + Baked AO)",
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
