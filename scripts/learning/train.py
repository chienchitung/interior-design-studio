"""Fit two small browser models on the pinned CC BY 4.0 ResPlan vector release."""
import argparse
import hashlib
import json
import math
import pickle
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import shapely
from sklearn.ensemble import HistGradientBoostingClassifier

# Only decode geometry and scalar constructors from these exact files.
class GeometryReader(pickle.Unpickler):
    def find_class(self, module, name):
        allowed = {("shapely.io", "from_wkb"): shapely.from_wkb,
                   ("numpy._core.multiarray", "scalar"): np._core.multiarray.scalar,
                   ("numpy", "dtype"): np.dtype}
        return allowed[module, name]


def verify(path, digest):
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Unexpected ResPlan release: {path}")
    return path


def parts(geom):
    return shapely.get_parts(geom)


def spans(geoms):
    boxes = shapely.bounds(geoms)
    return np.sort(boxes[..., 2:] - boxes[..., :2], axis=-1)


def prepare(directory):
    archive = verify(directory / 'res.zip', 'f718de8865e51bbe93b49b584798e3c536ed6b4b8a5d32f01b56812f389aeb46')
    split = verify(directory / 'split.json', '7761df4ad4c860d7e89d1ef9c7004737cd407615b66ed9cde676d7087108c9a7')
    ids = {n: k for k, group in json.loads(split.read_text()).items() for n in group}
    with ZipFile(archive) as f, f.open('ResPlan.pkl') as source:
        data = GeometryReader(source).load()
    # Keep validation separate for an additional check. Never fit on augmented copies.
    output = {k: [] for k in ('train', 'test', 'val')}
    raster_cases = {"test": [], "val": []}
    for p in data:
        group = ids[p['id']]
        if group not in output or not all(k in p for k in ['land','wall','area']):
            continue
        land = p['land'].area
        short, long = spans(p['wall'])
        if not (land > 0 and 20 <= p['area'] <= 500 and long >= short > 0):
            continue
        # Normalized coordinates. Use listing area and land polygon as a scale proxy.
        cm = 100 * math.sqrt(p['area'] / land)
        if not 400 <= long * cm <= 3000:
            continue
        doors = spans(parts(p.get('door')))
        lengths = list(doors[:, 1] / long)
        rooms = []
        left, top, right, bottom = p['wall'].bounds
        for name in ['living', 'bedroom', 'bathroom', 'kitchen', 'balcony']:
            geom = parts(p.get(name))
            for (a, b), area, (x, y, u, v) in zip(spans(geom), shapely.area(geom), shapely.bounds(geom)):
                sqm = area * cm**2 / 10000
                if a > 0 and 1.2 <= sqm <= 120:
                    # Keep this feature order in sync with roomFeatures in planLearning.ts.
                    inset = min(x-left, y-top, right-u, bottom-v)
                    offset = max(abs((x+u-left-right)/(right-left)), abs((y+v-top-bottom)/(bottom-top)))
                    rooms.append([name, sqm, a/b, area/long**2, area/(a*b), inset/long, offset, short/long])
        plan = (long*cm, short/long, lengths, rooms)
        output[group].append(plan)
        if group in raster_cases and 'door' in p and len(raster_cases[group]) < 540:
            raster_cases[group].append((signature(plan), dict(
                cm=long*cm, wall=shapely.geometry.mapping(p['wall']),
                window=shapely.geometry.mapping(p['window']) if 'window' in p else None)))
    # Preserve the original raster benchmark order and hold back the first 80 development plans.
    seen = {signature(p) for p in output['train']}
    for group in ('test', 'val'):
        output[group] = [p for p in output[group] if signature(p) not in seen]
    cases = [case for _, case in raster_cases['test']]
    (directory / 'raster-test.json').write_text(json.dumps(cases[80:240]))
    (directory / 'raster-460.json').write_text(json.dumps(cases[80:540]))
    validation = [case for key, case in raster_cases['val'] if key not in seen]
    (directory / 'raster-val.json').write_text(json.dumps(validation[:200]))
    return output


def signature(plan):
    _, aspect, widths, rooms = plan
    return (round(aspect, 3), tuple(sorted(round(w, 3) for w in widths)),
            tuple(sorted((n, round(a, 3), round(r, 3)) for n, _, a, r, *_ in rooms)))


def scale_features(data):
    rows = []
    for length, aspect, doors, _ in data:
        widths = [w for w in doors if .035 <= w <= .16]
        if len(widths) < 2:
            continue
        m = np.median(widths)
        if sum(.78*m <= w <= 1.22*m for w in widths) < max(2, len(widths)*.6):
            continue
        rows.append([length, 1, np.log(m), np.log(min(len(widths), 12)), np.log(aspect)])
    table = np.array(rows)
    return table[:, 1:], table[:, 0]


def fit_scale(train, test):
    x, y = scale_features(train)
    w = np.ones(len(y))
    for _ in range(12):
        coef = np.linalg.lstsq(x*w[:, None], np.log(y)*w, rcond=None)[0]
        residual = np.abs(x @ coef - np.log(y))
        w = np.sqrt(.1 / np.maximum(residual, .1))
    tx, ty = scale_features(test)
    def report(pred):
        errors = np.abs(ty-pred)
        return dict(maeCm=round(float(errors.mean()), 2),
                    medianPercent=round(float(np.median(errors/ty)*100), 2))
    print('Scale train/test', len(y), len(ty), 'fixed 7m', report(700),
          'fixed 85cm door', report(85/np.exp(tx[:,1])),
          'fitted', report(np.clip(np.exp(tx @ coef), 450, 2400)))
    return coef.round(8).tolist()


def room_samples(plans):
    rows = [r for _, _, _, rooms in plans for r in rooms]
    return np.array([r[1:] for r in rows]), np.array([r[0] for r in rows])


def encode_tree(tree):
    # sklearn 1.7.2 stores the learning rate in the leaf values. Each tree
    # is pre-order: left child follows the split, right child uses an offset.
    nodes = []
    for i, node in enumerate(tree.nodes):
        if node['is_leaf']:
            nodes.extend([-1, float(node['value']), 0])
        else:
            assert node['left'] == i + 1 and not node['is_categorical']
            nodes.extend([int(node['feature_idx']), float(node['num_threshold']), 3*(int(node['right'])-i)])
    return json.dumps(nodes, separators=(',', ':'))


def fit_rooms(data, directory):
    x, y = room_samples(data['train'])
    model = HistGradientBoostingClassifier(max_iter=80, max_leaf_nodes=15, random_state=42).fit(x, y)
    print('Training rooms', len(y))
    for group in ('test', 'val'):
        tx, ty = room_samples(data[group])
        scores = model.predict_proba(tx)
        accepted = scores.max(axis=1) >= .6
        correct = model.classes_[scores.argmax(axis=1)] == ty
        print(group, len(ty), 'accuracy', correct.mean(), 'accepted', accepted.sum(),
              'accuracy', correct[accepted].mean())
        print({name: round(float(correct[ty == name].mean()), 5) for name in model.classes_})
        # Temporary reference data for checking browser inference, not for deployment.
        (directory / f'rooms-{group}.json').write_text(json.dumps(
            dict(features=tx.tolist(), scores=scores.tolist(), labels=ty.tolist())))
    trees = [encode_tree(tree) for stage in model._predictors for tree in stage]
    return ('export const roomLabels = ' + json.dumps(model.classes_.tolist()) + ' as const;\n'
            + 'export const roomBias = ' + json.dumps(model._baseline_prediction[0].tolist()) + ';\n'
            + 'export const roomTrees: number[][] = [\n'
            + ''.join('  ' + t + ',\n' for t in trees) + '];\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('data', type=Path)
    args = parser.parse_args()
    data = prepare(args.data)
    print('Plans', {key: len(rows) for key, rows in data.items()})
    coef = fit_scale(data['train'], data['test'])
    rooms = fit_rooms(data, args.data)
    target = Path(__file__).resolve().parents[2] / 'services'
    header = '// Generated by scripts/learning/train.py from ResPlan (CC BY 4.0). See scripts/learning/README.md.\n'
    (target / 'planWeights.ts').write_text(header + 'export const scaleWeights = ' + json.dumps(coef) + ';\n')
    (target / 'roomWeights.ts').write_text(header + rooms)
