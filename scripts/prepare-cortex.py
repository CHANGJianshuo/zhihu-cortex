"""Bake the cortical drawing from Brain for Blender's pial_Full_mz3 directory.

Usage: python scripts/prepare-cortex.py /path/to/pial_Full_mz3
Build-time dependencies: numpy, scipy and scikit-image. Source and license are in the README.
"""
import base64
import gzip
import json
import struct
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d, grey_closing, maximum_filter
from scipy.spatial import cKDTree
from skimage.measure import find_contours

# The graph's established surface coordinates: right, superior, anterior.
AXES = np.array([1.08, 0.94, 1.33])
PIVOT_X = 0.09
ROWS, COLS = 45, 33


def read_pial(path, side):
    data = gzip.decompress(path.read_bytes())
    magic, flags, faces, vertices, skip = struct.unpack_from('<HHIII', data)
    assert magic == 23117 and flags == 3
    ras = np.frombuffer(data, '<f4', vertices * 3, 16 + skip + faces * 12).reshape(-1, 3)
    triangles = np.frombuffer(data, '<i4', faces * 3, 16 + skip).reshape(-1, 3)
    points = (ras[:, [0, 2, 1]].astype(float) + [side * 2, -0.7, 15]) / 64
    return points, triangles[:, [0, 2, 1]]


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def vertex_normals(v, f):
    n = np.zeros_like(v)
    normals = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for col in f.T:
        np.add.at(n, col, normals)
    return unit(n)


def sulcal_shadow(v, normals):
    """Estimate skylight blocked by the banks of each sulcus on the full MRI mesh."""
    coverage, weight = np.zeros(len(v)), np.zeros(len(v))
    for i in range(20):
        z = (2 * i + 1) / 20 - 1
        phi = i * np.pi * (3 - np.sqrt(5))
        s = np.sqrt(1 - z * z)
        light = np.array([s * np.cos(phi), s * np.sin(phi), z])
        across = np.array([-np.sin(phi), np.cos(phi), 0])
        up = np.cross(light, across)
        x = np.floor((v @ across) * 49).astype(int)
        y = np.floor((v @ up) * 49).astype(int)
        x, y = x - x.min(), y - y.min()
        depth = v @ light
        nearest = np.full((y.max() + 1, x.max() + 1), -np.inf)
        np.maximum.at(nearest, (y, x), depth)
        gap = maximum_filter(nearest, size=3)[y, x] - depth
        w = np.maximum(normals @ light, 0)
        coverage += w * np.clip((gap - 0.03) / 0.09, 0, 1)
        weight += w
    return coverage / np.maximum(weight, 1e-8)


def sample_radii(v, side, center, axes, latitude, longitude, neighbors, quantile):
    local = (v * [side, 1, 1] - center) / axes
    a, b = np.meshgrid(latitude, longitude, indexing='ij')
    directions = np.stack((np.cos(a) * np.sin(b), np.cos(a) * np.cos(b), np.sin(a)), -1)
    _, adjacent = cKDTree(unit(local)).query(directions, k=neighbors)
    return directions, np.quantile(np.linalg.norm(local, axis=1)[adjacent], quantile, axis=-1)


def envelope(v, side):
    _, r = sample_radii(v, side, [PIVOT_X, 0, 0], AXES, np.linspace(-np.pi / 2, np.pi / 2, ROWS),
                        np.linspace(0, np.pi, COLS), 64, 0.92)
    return gaussian_filter(r, 0.65, mode='nearest')


def cortical_field(v, side):
    """The minor axis of the local sulcal structure tensor follows the gyral banks."""
    center, axes = [0.51, 0, 0], np.array([0.56, 0.91, 1.32])
    a = np.linspace(-np.pi / 2, np.pi / 2, 173)
    b = np.linspace(-np.pi, np.pi, 224, endpoint=False)
    directions, radii = sample_radii(v, side, center, axes, a, b, 12, 0.86)
    mode = ('nearest', 'wrap')
    skin = gaussian_filter(radii, 1.05, mode=mode)
    banks = gaussian_filter(grey_closing(skin, size=(17, 17), mode=mode), 1.5, mode=mode)
    depth = gaussian_filter(np.maximum(0, banks - skin), 1, mode=mode)
    grad_a = np.gradient(depth, axis=0)
    grad_b = (np.roll(depth, -1, axis=1) - np.roll(depth, 1, axis=1)) / 2
    tensor_x = gaussian_filter(grad_b**2 - grad_a**2, 3.1, mode=mode)
    tensor_y = gaussian_filter(-2 * grad_a * grad_b, 3.1, mode=mode)
    # Interpolate doubled angles: either direction on the same fiber is equivalent.
    angle = 0.5 * np.arctan2(tensor_y, tensor_x)
    direction = np.stack((np.cos(angle), np.sin(angle)), axis=-1)
    location = (directions * (skin + 0.24 * depth)[..., None] * axes + center) * [side, 1, 1]
    tangent_a = np.gradient(location, axis=0)
    tangent_b = (np.roll(location, -1, axis=1) - np.roll(location, 1, axis=1)) / 2
    cross = np.cross(tangent_a, tangent_b) * side
    normals = unit(gaussian_filter(cross, sigma=(1.3, 1.3, 0), mode=('nearest', 'wrap', 'nearest')))
    normal_sign = np.sign((normals * directions * [side, 1, 1]).sum(-1, keepdims=True))
    normals *= normal_sign
    area = np.linalg.norm(cross, axis=-1)
    return location, normals, direction, depth, tangent_a, tangent_b, area


@lru_cache(maxsize=None)
def ellipse(a, b):
    i, j = np.mgrid[-a:a + 1, -b:b + 1]
    return np.nonzero(i*i/(a*a) + j*j/(b*b) <= 1) - np.array([[a], [b]])


def interpolate(grid, coords):
    f = np.floor(coords).astype(int)
    cols = grid.shape[1]
    a, b = f[:, 0], f[:, 1] % cols
    ta, tb = (coords - f).T[..., None]
    c = (b + 1) % cols
    return ((1-ta) * ((1-tb)*grid[a, b] + tb*grid[a, c]) +
            ta * ((1-tb)*grid[a+1, b] + tb*grid[a+1, c]))


def bank_strands(pos, normals, depth, rng):
    """Short, neighboring strands along the measured banks leave open channels in the folds."""
    result = []
    field = gaussian_filter(depth, 1.25, mode=('nearest', 'wrap'))
    mask = np.ones_like(field, dtype=bool)
    mask[:3] = mask[-3:] = False
    for level, height in enumerate((0.039, 0.064, 0.089), 1):
        for trace in find_contours(field, height, mask=mask):
            if len(trace) < 10:
                continue
            xyz = interpolate(pos, trace)
            arc = np.r_[0, np.linalg.norm(np.diff(xyz, axis=0), axis=1).cumsum()]
            start = rng.uniform(0.01, 0.09)
            while arc[-1] - start > 0.16:
                end = min(arc[-1] - 0.03, start + rng.uniform(0.28, 0.89))
                t = np.linspace(start, end, max(5, round((end-start) / 0.025)))
                coords = np.stack([np.interp(t, arc, axis) for axis in trace.T], axis=1)
                result.append((interpolate(pos, coords), unit(interpolate(normals, coords)), level))
                start = end + rng.uniform(0.05, 0.16)
    return result


def pial_edges(v, faces, side, field, rng):
    """Sample short, aligned edges on the actual banks to show relief through broken ink."""
    pos, _, flow, _, axis_a, axis_b, _ = field
    rows, cols = pos.shape[:2]
    normals = vertex_normals(v, faces)
    shadow = sulcal_shadow(v, normals)
    # An oriented closed surface contributes each undirected edge once in this direction.
    edges = np.concatenate((faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]))
    edges = edges[edges[:, 0] < edges[:, 1]]
    a, b = edges.T
    mid = (v[a] + v[b]) / 2
    local = (mid * [side, 1, 1] - [0.51, 0, 0]) / [0.56, 0.91, 1.32]
    lon = np.arctan2(local[:, 0], local[:, 1])
    lat = np.arctan2(local[:, 2], np.hypot(local[:, 0], local[:, 1]))
    i = np.rint((lat / np.pi + 0.5) * (rows-1)).astype(int)
    j = np.rint((lon / (2*np.pi) + 0.5) * cols).astype(int) % cols
    tangent = unit(axis_a[i, j] * flow[i, j, :1] + axis_b[i, j] * flow[i, j, 1:])
    agreement = np.abs((unit(v[b]-v[a]) * tangent).sum(-1))
    outer_distance = np.linalg.norm(mid-pos[i,j],axis=1)
    weight = (0.12 + agreement**2) * np.clip(1 - outer_distance / 0.28, 0, 1)
    selected = rng.choice(len(edges), 7600, replace=False, p=weight/weight.sum())
    picked = edges[selected]
    tones = np.minimum(3, np.floor(shadow[picked].mean(1)*4)).astype(int)
    return list(v[picked]), list(normals[picked]), list(4 + tones)


def cortical_paths(v, faces, side):
    field = cortical_field(v, side)
    pos, normal, flow, depth, axis_a, axis_b, area = field
    rows, cols = depth.shape
    rng = np.random.default_rng(19377 + side)
    used = np.zeros_like(depth, dtype=bool)
    # Leave the deeper sulci open so that the separation between neighboring gyri reads from any view.
    density = area * np.clip(1 - depth / 0.068, 0, 1)
    density[:4] = density[-4:] = 0
    candidates = rng.choice(rows * cols, 9500, p=(density / density.sum()).ravel())
    positions, normals = [], []

    def grow(seed, sign, limit):
        previous = sign * flow[tuple(seed)]
        xy = seed.astype(float)
        result = []
        for _ in range(limit):
            i, j = int(round(xy[0])), int(round(xy[1])) % cols
            if i < 3 or i >= rows - 3 or used[i, j] or depth[i, j] > 0.065:
                break
            direction = flow[i, j]
            if np.dot(direction, previous) < 0:
                direction = -direction
            direction = 0.45 * direction + 0.55 * previous
            # Advance a fixed physical distance despite compression near the poles.
            speed = np.linalg.norm(axis_a[i, j] * direction[0] + axis_b[i, j] * direction[1])
            step = direction * min(3.2, 0.027 / max(speed, 0.001))
            result.append(xy.copy())
            xy += step
            previous = direction
        return result

    for index in candidates:
        seed = np.array(divmod(int(index), cols))
        if used[tuple(seed)]:
            continue
        length = rng.integers(9, 28)
        ahead, behind = grow(seed, 1, length), grow(seed, -1, length)
        coords = np.array(behind[::-1][:-1] + ahead)
        if len(coords) < 6:
            continue
        path = interpolate(pos, coords)
        if np.linalg.norm(path[-1] - path[0]) < 0.065:
            continue
        positions.append(path)
        normals.append(unit(interpolate(normal, coords)))
        # Enforce space in model units between strands, including across the longitude seam.
        for i, j in np.round(coords).astype(int):
            j %= cols
            clearance = 0.058 + 0.32 * depth[i, j]
            ra = int(np.clip(round(clearance / max(np.linalg.norm(axis_a[i, j]), 0.001)), 1, 8))
            rb = int(np.clip(round(clearance / max(np.linalg.norm(axis_b[i, j]), 0.001)), 1, 24))
            di, dj = ellipse(ra, rb)
            used[np.clip(i + di, 0, rows - 1), (j + dj) % cols] = True
    banks = [0] * len(positions)
    for path, directions, level in bank_strands(pos, normal, depth, rng):
        positions.append(path)
        normals.append(directions)
        banks.append(level)
    positions = [gaussian_filter1d(p, 1.25, axis=0, mode='nearest') for p in positions]
    small, local_normals, tones = pial_edges(v, faces, side, field, rng)
    return positions + small, normals + local_normals, banks + tones


def encoded(a, dtype):
    return base64.b64encode(a.astype(dtype).tobytes()).decode('ascii')


def main(folder):
    positions, normals, envelopes, banks = [], [], [], []
    for prefix, side in [('lh', -1), ('rh', 1)]:
        p, faces = read_pial(folder / f'{prefix}.pial.mz3', side)
        paths, directions, levels = cortical_paths(p, faces, side)
        positions.extend(paths)
        normals.extend(directions)
        banks.extend(levels)
        if side < 0:
            left = sum(map(len, paths))
        envelopes.append(envelope(p, side))
    lengths = list(map(len, positions))
    data = {
        'source': 'Brain for Blender, Anderson Winkler. Adapted under CC BY-SA 3.0. https://brainder.org/research/brain-for-blender/',
        'license': 'https://creativecommons.org/licenses/by-sa/3.0/',
        'positions': encoded(np.rint(np.vstack(positions) * 16384), '<i2'),
        'normals': encoded(np.rint(np.vstack(normals) * 127), 'i1'),
        'lengths': lengths, 'banks': encoded(np.array(banks), 'u1'), 'leftVertices': left,
        'rows': ROWS, 'columns': COLS, 'axes': AXES.tolist(), 'pivot': PIVOT_X,
        'radii': encoded(np.rint(np.stack(envelopes) * 16384), '<u2'),
    }
    target = Path(__file__).resolve().parents[1] / 'components/anatomy/pial.json'
    target.write_text(json.dumps(data, separators=(',', ':')) + '\n')
    print(f'{len(lengths)} strands, {sum(lengths)} samples, {target.stat().st_size:,} bytes')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
