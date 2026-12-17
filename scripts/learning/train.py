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
from sklearn.tree import DecisionTreeClassifier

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
    # Keep only training examples and held-out test plans; omit augmented copies.
    output = {k: [] for k in ('train', 'test')}
    raster_cases = []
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
        if group == 'test' and 'door' in p and len(raster_cases) < 240:
            raster_cases.append(dict(cm=long * cm, wall=shapely.geometry.mapping(p['wall']),
                                window=shapely.geometry.mapping(p['window']) if 'window' in p else None))
        doors = spans(parts(p.get('door')))
        lengths = list(doors[:, 1] / long)
        rooms = []
        for name in ['living', 'bedroom', 'bathroom', 'kitchen', 'balcony']:
            geom = parts(p.get(name))
            for (a, b), area in zip(spans(geom), shapely.area(geom)):
                sqm = area * cm**2 / 10000
                if b > 0 and 1.2 <= sqm <= 120:
                    rooms.append([name, sqm, a / b, area / long**2])
        output[group].append((long*cm, short/long, lengths, rooms))
    # Reserve the first 80 for raster pipeline development.
    (directory / "raster-test.json").write_text(json.dumps(raster_cases[80:]))
    return output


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


def fit_rooms(train, test):
    def samples(data):
        rows = [r for _,_,_,rooms in data for r in rooms]
        return np.array([r[1:] for r in rows]), np.array([r[0] for r in rows])
    x, y = samples(train)
    tx, ty = samples(test)
    clf = DecisionTreeClassifier(max_depth=5, min_samples_leaf=200, random_state=42).fit(x,y)
    proba = clf.predict_proba(tx)
    accepted = proba.max(axis=1) >= .6
    correct = clf.predict(tx) == ty
    print('Rooms train/test',len(y),len(ty),'accuracy',correct.mean(),
          'accepted',accepted.sum(),'accuracy',correct[accepted].mean())
    t = clf.tree_
    nodes = []
    for i, f in enumerate(t.feature):
        if f < 0:
            scores = t.value[i][0]
            nodes.append([str(clf.classes_[scores.argmax()]),round(float(scores.max()/scores.sum()),5)])
        else:
            nodes.append([int(f),round(float(t.threshold[i]),7),int(t.children_left[i]),int(t.children_right[i])])
    return nodes


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('data',type=Path)
    args=parser.parse_args()
    data = prepare(args.data)
    # Filter test geometries identical up to normalized size rounding and reflection.
    def signature(plan):
        _, aspect, widths, rooms = plan
        return (round(aspect,3), tuple(sorted(round(w,3) for w in widths)),
                tuple(sorted((n,round(a,3),round(r,3)) for n,_,a,r in rooms)))
    seen = {signature(p) for p in data['train']}
    test = [p for p in data['test'] if signature(p) not in seen]
    print('Plans',len(data['train']),len(test),'excluded test overlaps',len(data['test'])-len(test))
    coef = fit_scale(data['train'],test)
    tree = fit_rooms(data['train'],test)
    target = Path(__file__).resolve().parents[2]/'services'/'planWeights.ts'
    target.write_text('// Generated by scripts/learning/train.py from ResPlan (CC BY 4.0). See scripts/learning/README.md.\n'
        + 'export const scaleWeights = '+json.dumps(coef)+';\n'
        + 'export const roomTree: ([number, number, number, number] | [string, number])[] = [\n'
        + ''.join('  '+json.dumps(node)+',\n' for node in tree)+'];\n')
