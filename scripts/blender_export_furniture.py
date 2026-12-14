#!/usr/bin/env python3
"""
Blender 4.x headless batch exporter for Interior Design Studio's hybrid GLB catalog.

Normalizes any `.blend` / `.fbx` / `.obj` / `.glb` furniture asset to the app's exact
Three.js conventions:
  1. Applies transforms, rotates front face to +Z (glTF forward), centers X/Z, grounds bottom to y = 0.
  2. Rescales proportionally to `--width-cm` (if provided) so real-world dimensions match the BOM.
  3. Validates semantic material slot names (`mat_fabric`, `mat_accent`, `mat_wood`, `mat_cabinet`,
     `mat_metal`, `mat_ceramic`, `mat_foliage`) so Three.js DesignStyle themes recolor seamlessly.
  4. Exports Draco + WebP compressed `<kind>.high.glb` (LOD0 desktop) AND decimated
     `<kind>.mobile.glb` (LOD1 mobile/laptop).
  5. Automatically registers / updates `public/models/furniture/manifest.json`.

Usage:
  blender --background raw_sofa.blend --python scripts/blender_export_furniture.py -- \
    --kind living_sofa \
    --label "北歐布藝三人沙發" \
    --width-cm 234 \
    --out public/models/furniture \
    --license "CC0" \
    --source "Poly Haven"
"""

from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import sys
from pathlib import Path
from typing import Dict, List, Tuple

try:
    import bpy
    from mathutils import Vector
except ImportError as exc:  # pragma: no cover - runs inside Blender Python
    sys.stderr.write("This script must be executed inside Blender: blender --background file.blend --python ...\n")
    raise SystemExit(1) from exc

SEMANTIC_SLOTS = (
    "mat_fabric",
    "mat_accent",
    "mat_wood",
    "mat_cabinet",
    "mat_metal",
    "mat_ceramic",
    "mat_foliage",
)


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Export normalized Draco GLB LODs for Interior Design Studio.")
    parser.add_argument("--kind", required=True, help="Furniture kind key, e.g. living_sofa, bedroom_bed, bath_tub")
    parser.add_argument("--label", default="", help="Traditional Chinese display label for manifest.json")
    parser.add_argument("--out", default="public/models/furniture", help="Output directory for .glb and manifest.json")
    parser.add_argument("--width-cm", type=float, default=0.0, help="Target real-world width (X) in cm; 0 keeps authored size")
    parser.add_argument("--yaw-deg", type=float, default=0.0, help="Extra Z-up rotation in degrees to align front face to -Y (Blender) / +Z (glTF)")
    parser.add_argument("--max-high-tris", type=int, default=28000, help="Target max triangle budget for high LOD")
    parser.add_argument("--max-mobile-tris", type=int, default=6500, help="Target max triangle budget for mobile LOD")
    parser.add_argument("--license", default="CC0", help="Asset license metadata (e.g. CC0, CC-BY-4.0)")
    parser.add_argument("--source", default="Blender Custom", help="Asset source attribution")
    return parser.parse_args(argv)


def mesh_objects() -> List[bpy.types.Object]:
    return [obj for obj in bpy.context.scene.objects if obj.type == "MESH" and not obj.hide_viewport]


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


def world_bounds(objs: List[bpy.types.Object]) -> Tuple[Vector, Vector]:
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
    return mins, maxs


def remove_non_mesh_clutter() -> None:
    for obj in list(bpy.context.scene.objects):
        if obj.type in {"CAMERA", "LIGHT", "SPEAKER", "LIGHT_PROBE"}:
            bpy.data.objects.remove(obj, do_unlink=True)


def normalize_scene(width_cm: float, yaw_deg: float) -> Dict[str, float]:
    objs = mesh_objects()
    if not objs:
        raise RuntimeError("No visible mesh objects found in Blender scene.")

    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    if abs(yaw_deg) > 1e-4:
        rad = math.radians(yaw_deg)
        for obj in objs:
            obj.rotation_euler.z += rad
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

    mins, maxs = world_bounds(objs)
    size = maxs - mins
    if width_cm > 0 and size.x > 1e-4:
        scale_factor = (width_cm / 100.0) / size.x
        for obj in objs:
            obj.scale *= scale_factor
            obj.location *= scale_factor
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        mins, maxs = world_bounds(objs)
        size = maxs - mins

    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    min_z = mins.z
    for obj in objs:
        obj.location.x -= cx
        obj.location.y -= cy
        obj.location.z -= min_z
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    mins, maxs = world_bounds(objs)
    final = maxs - mins
    # Blender Z-up -> glTF Y-up: X=width, Y=depth, Z=height
    return {
        "width": round(final.x * 100.0, 1),
        "depth": round(final.y * 100.0, 1),
        "height": round(final.z * 100.0, 1),
    }


def decimate_to_budget(objs: List[bpy.types.Object], max_tris: int) -> int:
    current = count_triangles(objs)
    if current <= max_tris or current <= 0:
        return current
    ratio = max(0.08, min(0.95, max_tris / float(current)))
    for obj in objs:
        mod = obj.modifiers.new(name="StudioLODDecimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return count_triangles(objs)


def report_material_slots(objs: List[bpy.types.Object]) -> Tuple[List[str], List[str]]:
    matched: List[str] = []
    custom: List[str] = []
    seen = set()
    for obj in objs:
        for slot in obj.material_slots:
            if not slot.material or slot.material.name in seen:
                continue
            name = slot.material.name
            seen.add(name)
            lower = name.lower()
            if any(lower.startswith(prefix) for prefix in SEMANTIC_SLOTS):
                matched.append(name)
            else:
                custom.append(name)
    return matched, custom


def export_glb(filepath: Path, compression_level: int = 6) -> None:
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=compression_level,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )


def update_manifest(
    manifest_path: Path,
    kind: str,
    label: str,
    high_file: str,
    mobile_file: str,
    dims_cm: Dict[str, float],
    high_tris: int,
    mobile_tris: int,
    license_name: str,
    source_name: str,
) -> None:
    data: Dict[str, object] = {"version": 1, "assets": {}}
    if manifest_path.exists():
        try:
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            data = {"version": 1, "assets": {}}
    assets = data.get("assets")
    if not isinstance(assets, dict):
        assets = {}
        data["assets"] = assets

    assets[kind] = {
        "kind": kind,
        "label": label or kind,
        "lodHighUrl": high_file,
        "lodMobileUrl": mobile_file,
        "dimensionsCm": dims_cm,
        "triangles": {"high": high_tris, "mobile": mobile_tris},
        "license": license_name,
        "source": source_name,
    }
    data["updatedAt"] = datetime.date.today().isoformat()
    manifest_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    args = parse_args()
    remove_non_mesh_clutter()
    dims_cm = normalize_scene(args.width_cm, args.yaw_deg)
    objs = mesh_objects()
    matched_slots, custom_slots = report_material_slots(objs)

    out_dir = Path(args.out).resolve()
    high_name = f"{args.kind}.high.glb"
    mobile_name = f"{args.kind}.mobile.glb"
    high_path = out_dir / high_name
    mobile_path = out_dir / mobile_name

    high_tris = decimate_to_budget(objs, args.max_high_tris)
    export_glb(high_path, compression_level=6)
    high_kb = round(os.path.getsize(high_path) / 1024.0, 1)

    mobile_tris = decimate_to_budget(objs, args.max_mobile_tris)
    export_glb(mobile_path, compression_level=6)
    mobile_kb = round(os.path.getsize(mobile_path) / 1024.0, 1)

    manifest_path = out_dir / "manifest.json"
    update_manifest(
        manifest_path=manifest_path,
        kind=args.kind,
        label=args.label,
        high_file=high_name,
        mobile_file=mobile_name,
        dims_cm=dims_cm,
        high_tris=high_tris,
        mobile_tris=mobile_tris,
        license_name=args.license,
        source_name=args.source,
    )

    print(f"[Studio Export] {args.kind} normalized dims (cm): {dims_cm}")
    print(f"[Studio Export] LOD High  : {high_path.name} ({high_tris} tris, {high_kb} KB)")
    print(f"[Studio Export] LOD Mobile: {mobile_path.name} ({mobile_tris} tris, {mobile_kb} KB)")
    print(f"[Studio Export] Style-synced material slots: {matched_slots or ['(none — keeping authored textures)']}")
    if custom_slots:
        print(f"[Studio Export] Preserved custom materials : {custom_slots}")
    print(f"[Studio Export] Updated manifest: {manifest_path}")


if __name__ == "__main__":
    main()
