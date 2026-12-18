from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Literal, Optional, Set, Tuple

ConstraintType = Literal["EXCLUDE", "CLUSTER"]


@dataclass(frozen=True)
class Heater:
    id: str
    label: str
    x: float
    y: float
    radius: float = 180.0
    intensity: float = 1.0


@dataclass(frozen=True)
class DraughtDoor:
    id: str
    label: str
    x: float
    y: float
    # Unit direction vector pointing into the hall from the door
    dx: float
    dy: float
    reach: float = 280.0
    width_cos: float = 0.65  # ~50 degree half-cone


@dataclass(frozen=True)
class Table:
    id: str
    label: str
    x: float
    y: float
    capacity: int = 8
    accessible: bool = False
    zone: str = "Main Hall"


@dataclass(frozen=True)
class Guest:
    id: str
    name: str
    family_id: str
    age: int
    needs_warmth: bool = False
    wheelchair: bool = False
    vip: bool = False
    rsvp_wave: int = 0  # 0 = initial list, 1 = late surprise RSVP


@dataclass
class VenueLayout:
    width: float
    height: float
    tables: List[Table]
    heaters: List[Heater]
    doors: List[DraughtDoor]


@dataclass
class SolverConstraints:
    # Set of sorted pairs (guest_id_a, guest_id_b) who must not share or sit adjacent
    exclusions: Set[Tuple[str, str]] = field(default_factory=set)
    # Family cohesion weight
    family_weight: float = 4.0
    warmth_weight: float = 14.0
    draught_penalty_weight: float = 18.0
    exclusion_same_table_penalty: float = 500.0
    exclusion_adjacent_table_penalty: float = 95.0
    wheelchair_violation_penalty: float = 800.0
    displacement_penalty: float = 38.0


@dataclass
class SeatMove:
    guest_id: str
    guest_name: str
    from_table_id: Optional[str]
    to_table_id: str
    reason: str


@dataclass
class SolverMetrics:
    total_guests: int
    seated_guests: int
    energy: float
    hard_conflicts: int
    wheelchair_violations: int
    cold_elder_warnings: int
    family_splits: int
    avg_elder_comfort: float
    moves_from_baseline: int
    duration_ms: float
    seed: int


@dataclass
class SolveResult:
    assignments: Dict[str, str]  # guest_id -> table_id
    table_comfort: Dict[str, float]
    metrics: SolverMetrics
    moves: List[SeatMove] = field(default_factory=list)
