"""Bake cerebral, cerebellar and brainstem fibers from Brain for Blender.

Usage: python scripts/prepare-cortex.py /path/to/pial_Full_mz3 [subcortical_mz3]
Build-time dependencies: numpy, scipy and scikit-image. Source and license are in the README.
"""
import base64
import gzip
import json
import struct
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


def read_pial(path, x_shift):
    data = gzip.decompress(path.read_bytes())
    magic, flags, faces, vertices, skip = struct.unpack_from('<HHIII', data)
    assert magic == 23117 and flags == 3
    ras = np.frombuffer(data, '<f4', vertices * 3, 16 + skip + faces * 12).reshape(-1, 3)
    triangles = np.frombuffer(data, '<i4', faces * 3, 16 + skip).reshape(-1, 3)
    points = (ras[:, [0, 2, 1]].astype(float) + [x_shift, -0.7, 15]) / 64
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
    location = (directions * (skin + 0.24 * depth)[..., None] * axes + center) * [side, 1, 1]
    return surface_field(location, depth, directions * [side, 1, 1], side)


def surface_field(location, depth, outward, side=1):
    mode = ('nearest', 'wrap')
    grad_a = np.gradient(depth, axis=0)
    grad_b = (np.roll(depth, -1, axis=1) - np.roll(depth, 1, axis=1)) / 2
    tensor_x = gaussian_filter(grad_b**2 - grad_a**2, 3.1, mode=mode)
    tensor_y = gaussian_filter(-2 * grad_a * grad_b, 3.1, mode=mode)
    # Interpolate doubled angles: either direction on the same fiber is equivalent.
    angle = 0.5 * np.arctan2(tensor_y, tensor_x)
    direction = np.stack((np.cos(angle), np.sin(angle)), axis=-1)
    tangent_a = np.gradient(location, axis=0)
    tangent_b = (np.roll(location, -1, axis=1) - np.roll(location, 1, axis=1)) / 2
    cross = np.cross(tangent_a, tangent_b) * side
    normals = unit(gaussian_filter(cross, sigma=(1.3, 1.3, 0), mode=('nearest', 'wrap', 'nearest')))
    normal_sign = np.sign((normals * outward).sum(-1, keepdims=True))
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


def bank_strands(pos, normals, depth, rng, visible):
    """Short, neighboring strands along the measured banks leave open channels in the folds."""
    result = []
    field = gaussian_filter(depth, 1.25, mode=('nearest', 'wrap'))
    mask = visible.copy()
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
    return shaded_edges(v, normals, shadow, edges, weight, 7600, rng)


def shaded_edges(v, normals, shadow, edges, weight, count, rng):
    selected = rng.choice(len(edges), count, replace=False, p=weight/weight.sum())
    picked = edges[selected]
    tones = np.minimum(3, np.floor(shadow[picked].mean(1)*4)).astype(int)
    return list(v[picked]), list(normals[picked]), list(4 + tones)


def cortical_paths(v, faces, side):
    field = cortical_field(v, side)
    rng = np.random.default_rng(19377 + side)
    paths, normals, banks = streamline_paths(field, rng, np.ones(field[3].shape, bool))
    small, local_normals, tones = pial_edges(v, faces, side, field, rng)
    return paths + small, normals + local_normals, banks + tones


def streamline_paths(field, rng, visible, spacing=0.058, depth_spacing=0.32):
    pos, normal, flow, depth, axis_a, axis_b, area = field
    rows, cols = depth.shape
    used = ~visible.copy()
    # Leave the deeper sulci open so that the separation between neighboring gyri reads from any view.
    density = area * visible * np.clip(1 - depth / 0.068, 0, 1)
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
            clearance = spacing + depth_spacing * depth[i, j]
            ra = int(np.clip(round(clearance / max(np.linalg.norm(axis_a[i, j]), 0.001)), 1, 8))
            rb = int(np.clip(round(clearance / max(np.linalg.norm(axis_b[i, j]), 0.001)), 1, 24))
            di, dj = ellipse(ra, rb)
            used[np.clip(i + di, 0, rows - 1), (j + dj) % cols] = True
    banks = [0] * len(positions)
    for path, directions, level in bank_strands(pos, normal, depth, rng, visible):
        positions.append(path)
        normals.append(directions)
        banks.append(level)
    positions = [gaussian_filter1d(p, 1.25, axis=0, mode='nearest') for p in positions]
    return positions, normals, banks


def surface_sections(v, faces, normals, field, levels):
    """March scalar iso-lines across adjacent triangles, interpolating both position and normal."""
    edges, ids = np.unique(np.sort(faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), axis=1),
                           axis=0, return_inverse=True)
    ids = ids.reshape(-1, 3)
    a, b = edges.T
    for level in levels:
        crossing = (field[a] < level) != (field[b] < level)
        mask = crossing[ids]
        pairs = ids[mask].reshape(-1, 2)
        neighbors = {}
        for i, j in pairs:
            neighbors.setdefault(i, []).append(j)
            neighbors.setdefault(j, []).append(i)
        while neighbors:
            first = next(iter(neighbors))
            path = [first]
            current = first
            while current in neighbors:
                nxt = neighbors.pop(current)[0]
                if nxt not in neighbors:
                    break
                neighbors[nxt].remove(current)
                path.append(nxt)
                current = nxt
            if len(path) < 4:
                continue
            path.append(first)
            i, j = edges[path].T
            t = ((level - field[i]) / (field[j] - field[i]))[:, None]
            yield level, v[i] + t * (v[j] - v[i]), unit(normals[i] + t * (normals[j] - normals[i]))


def organic_depth(shape, sigma, amplitude, rng):
    """Band-limited illustrative folds on the smooth aseg segmentation."""
    mode = ('nearest', 'wrap')
    noise = rng.standard_normal(shape)
    fine = gaussian_filter(noise, sigma, mode=mode)
    broad = gaussian_filter(noise, np.multiply(sigma, 2.7), mode=mode)
    field = fine + 0.65 * broad
    relief = grey_closing(field, size=(19, 23), mode=mode) - field
    return amplitude * np.clip(relief / np.percentile(relief, 92), 0, 1)


def cerebellar_field(v, side, rng):
    center, axes = np.array([0.42, -0.56, -0.78]), np.array([0.46, 0.44, 0.50])
    # Put superior/inferior on the latitude axis and wrap around each hemisphere.
    perm = [0, 2, 1]
    rays, radius = sample_radii(v[:, perm], side, center[perm], axes[perm],
                                np.linspace(-np.pi/2, np.pi/2, 105),
                                np.linspace(-np.pi, np.pi, 140, endpoint=False), 8, 0.85)
    rays = rays[:, :, perm]
    mode = ('nearest', 'wrap')
    skin = gaussian_filter(radius, 1.35, mode=mode)
    measured = grey_closing(skin, size=(13, 15), mode=mode) - skin
    depth = np.minimum(0.095, organic_depth(skin.shape, (3.2, 5.5), 0.093, rng)
                       + 0.2 * gaussian_filter(measured, 1, mode=mode))
    outward = rays * [side, 1, 1]
    pos = center * [side, 1, 1] + outward * axes * (skin - 0.22 * depth)[..., None]
    return surface_field(pos, depth, outward)


def brainstem_field(v, faces, rng):
    t = np.linspace(0, 1, 96)
    heights = -0.20 - 0.93 * (t + 0.7 * t*t * (1-t))
    measured = np.r_[heights[heights > -0.95], -0.95]
    angle = np.linspace(-np.pi, np.pi, 108, endpoint=False)
    rings = {}
    for y, ring, _ in surface_sections(v, faces, vertex_normals(v, faces), v[:, 1], measured):
        if y not in rings or len(ring) > len(rings[y]):
            rings[y] = ring
    centers, radii = [], []
    for y in measured:
        ring = rings[y][:, [0, 2]]
        center = (ring.min(0) + ring.max(0)) / 2
        delta = ring - center
        theta = np.arctan2(delta[:, 1], delta[:, 0])
        centers.append(center)
        radii.append(np.interp(angle, theta, np.linalg.norm(delta, axis=1), period=2*np.pi))
    centers = gaussian_filter1d(centers, 1.3, axis=0, mode='nearest')
    radii = gaussian_filter(radii, (1.3, 1.6), mode=('nearest', 'wrap'))
    drop = np.maximum(measured[-1] - heights, 0)
    slope = (centers[-1] - centers[-7]) / (measured[-1] - measured[-7])
    axis = np.stack([np.interp(heights, measured[::-1], c[::-1]) for c in centers.T], -1)
    axis -= drop[:, None] * slope
    radius = np.stack([np.interp(heights, measured[::-1], r[::-1]) for r in radii.T], -1)
    radius *= np.sqrt(np.maximum(0, 1 - (drop / 0.18)**2))[:, None]
    depth = organic_depth(radius.shape, (4.8, 3.4), 0.09, rng)
    radius *= 1 - 0.25 * depth
    outward = np.stack((np.cos(angle), np.zeros_like(angle), np.sin(angle)), -1)
    pos = np.stack((axis[:, :1] + radius*np.cos(angle), np.broadcast_to(heights[:, None], radius.shape),
                    axis[:, 1:] + radius*np.sin(angle)), -1)
    return surface_field(pos, depth, outward)


def grid_edges(field, visible, count, rng):
    """Short surface edges, sampled by physical area and alignment to the local bank."""
    pos, normal, flow, depth, da, db, area = field
    rows, cols = depth.shape
    grid = np.arange(rows * cols).reshape(rows, cols)
    edges = np.concatenate([np.stack((grid[2:-2], np.roll(grid[2+a:rows-2+a], b, axis=1)), -1)
                            .reshape(-1, 2) for a, b in [(2, 0), (0, 2), (2, 2), (2, -2)]])
    a, b = edges.T
    xyz = pos.reshape(-1, 3)
    tangent = unit(da * flow[:, :, :1] + db * flow[:, :, 1:]).reshape(-1, 3)
    alignment = np.abs((unit(xyz[b] - xyz[a]) * tangent[a]).sum(-1))
    weight = area.ravel()[a] * (0.12 + alignment**2) * visible.ravel()[a] * visible.ravel()[b]
    return shaded_edges(xyz, normal.reshape(-1, 3), np.clip(depth.ravel()/0.095, 0, 1),
                        edges, weight, count, rng)


def posterior_paths(v, faces, side, envelopes):
    rng = np.random.default_rng(2061 + side)
    field = cerebellar_field(v, side, rng) if side else brainstem_field(v, faces, rng)
    x, y, z = field[0].transpose(2, 0, 1)
    visible = np.ones(x.shape, bool)
    visible[:4] = visible[-4:] = False
    if side:
        # Test the upper roof against the same measured cerebral envelope used by the atlas.
        lateral = np.maximum(0, side*x - PIVOT_X) / AXES[0]
        vertical, anterior = y / AXES[1], z / AXES[2]
        latitude = np.arctan2(anterior, np.hypot(lateral, vertical))
        i = np.rint((latitude / np.pi + 0.5) * (ROWS-1)).astype(int)
        j = np.rint(np.arctan2(lateral, vertical) / np.pi * (COLS-1)).astype(int)
        radius = np.sqrt(lateral**2 + vertical**2 + anterior**2)
        buried = (y > -0.58) & (radius < envelopes[int(side > 0)][i, j] - 0.025)
        contact = (np.abs(x) < 0.18) & (z > -0.52) & (y > -0.65)
        visible &= ~(buried | contact)
    paths, normals, banks = streamline_paths(field, rng, visible, 0.056, 0.30)
    small, ns, tones = grid_edges(field, visible, 1200 if side else 550, rng)
    # A compact registration grid places live nodes on this same MRI surface at runtime.
    row, col = np.meshgrid(np.linspace(0, len(visible)-1.001, 31),
                           np.arange(48)*visible.shape[1]/48, indexing='ij')
    anchors = interpolate(field[0], np.stack((row.ravel(), col.ravel()), axis=1))
    return paths + small, normals + ns, banks + tones, anchors


def encoded(a, dtype):
    return base64.b64encode(a.astype(dtype).tobytes()).decode('ascii')


def main(folder, subcortical):
    positions, normals, envelopes, banks = [], [], [], []
    for prefix, side in [('lh', -1), ('rh', 1)]:
        p, faces = read_pial(folder / f'{prefix}.pial.mz3', side * 2)
        paths, directions, levels = cortical_paths(p, faces, side)
        positions.extend(paths)
        normals.extend(directions)
        banks.extend(levels)
        if side < 0:
            left = sum(map(len, paths))
        envelopes.append(envelope(p, side))
    cerebral = sum(map(len, positions))
    posterior_grids = []
    for name, side in [('Left-Cerebellum-Cortex', -1), ('Right-Cerebellum-Cortex', 1), ('Brain-Stem', 0)]:
        p, faces = read_pial(subcortical / f'{name}.mz3', side * 0.8)
        paths, directions, levels, anchors = posterior_paths(p, faces, side, envelopes)
        positions.extend(paths)
        normals.extend(directions)
        banks.extend(levels)
        posterior_grids.append(anchors)
        if side == 1:
            cerebellum = sum(map(len, positions))
    lengths = list(map(len, positions))
    data = {
        'source': 'Brain for Blender, Anderson Winkler. Adapted under CC BY-SA 3.0. https://brainder.org/research/brain-for-blender/',
        'license': 'https://creativecommons.org/licenses/by-sa/3.0/',
        'positions': encoded(np.rint(np.vstack(positions) * 16384), '<i2'),
        'normals': encoded(np.rint(np.vstack(normals) * 127), 'i1'),
        'lengths': lengths, 'banks': encoded(np.array(banks), 'u1'), 'leftVertices': left,
        'cerebralVertices': cerebral, 'cerebellumVertices': cerebellum,
        'rows': ROWS, 'columns': COLS, 'axes': AXES.tolist(), 'pivot': PIVOT_X,
        'posteriorGrid': {'rows': 31, 'columns': 48,
                          'positions': encoded(np.rint(np.vstack(posterior_grids)*16384), '<i2')},
        'radii': encoded(np.rint(np.stack(envelopes) * 16384), '<u2'),
    }
    target = Path(__file__).resolve().parents[1] / 'components/anatomy/pial.json'
    target.write_text(json.dumps(data, separators=(',', ':')) + '\n')
    print(f'{len(lengths)} strands, {sum(lengths)} samples, {target.stat().st_size:,} bytes')


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pial_dir', type=Path)
    parser.add_argument('subcortical_dir', type=Path, nargs='?')
    args = parser.parse_args()
    main(args.pial_dir, args.subcortical_dir or args.pial_dir.parent / 'subcortical_mz3')
