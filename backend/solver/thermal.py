from __future__ import annotations

import math
from typing import Dict, List, Tuple

from .models import DraughtDoor, Heater, Table, VenueLayout


def compute_point_comfort(
    x: float,
    y: float,
    heaters: List[Heater],
    doors: List[DraughtDoor],
    ambient: float = 0.45,
) -> Tuple[float, float, float]:
    """
    Compute winter thermal comfort at coordinate (x, y).

    Returns:
        (net_comfort_0_to_1, warmth_gain, draught_chill)
    """
    warmth_gain = 0.0
    for h in heaters:
        dist = math.hypot(x - h.x, y - h.y)
        # Inverse-square radiant warmth falloff normalized to heater radius
        warmth_gain += h.intensity * 0.55 / (1.0 + (dist / max(h.radius, 1.0)) ** 2)

    draught_chill = 0.0
    for d in doors:
        vx = x - d.x
        vy = y - d.y
        dist = math.hypot(vx, vy)
        if dist < 1e-6:
            draught_chill += 0.65
            continue
        if dist > d.reach:
            continue
        ux, uy = vx / dist, vy / dist
        # Alignment with inward cold wind vector
        dot = ux * d.dx + uy * d.dy
        if dot > d.width_cos:
            cone_factor = (dot - d.width_cos) / max(1.0 - d.width_cos, 1e-6)
            dist_factor = 1.0 - (dist / d.reach)
            draught_chill += 0.65 * cone_factor * (dist_factor ** 1.35)

    net = max(0.0, min(1.0, ambient + warmth_gain - draught_chill))
    return round(net, 4), round(warmth_gain, 4), round(draught_chill, 4)


def compute_table_comfort_map(venue: VenueLayout) -> Dict[str, float]:
    """Map every table_id to its winter thermal comfort score in [0.0, 1.0]."""
    comfort: Dict[str, float] = {}
    for t in venue.tables:
        score, _, _ = compute_point_comfort(t.x, t.y, venue.heaters, venue.doors)
        comfort[t.id] = score
    return comfort


def compute_adjacent_tables(tables: List[Table], threshold: float = 165.0) -> Dict[str, List[str]]:
    """Precompute physically neighboring tables within threshold distance."""
    adj: Dict[str, List[str]] = {t.id: [] for t in tables}
    for i, a in enumerate(tables):
        for b in tables[i + 1 :]:
            if math.hypot(a.x - b.x, a.y - b.y) <= threshold:
                adj[a.id].append(b.id)
                adj[b.id].append(a.id)
    return adj
