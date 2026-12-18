from __future__ import annotations

import math
import random
import time
from collections import defaultdict
from typing import Dict, List, Optional, Set, Tuple

from .models import (
    Guest,
    SeatMove,
    SolveResult,
    SolverConstraints,
    SolverMetrics,
    Table,
    VenueLayout,
)
from .thermal import compute_adjacent_tables, compute_table_comfort_map


def _normalized_pair(a: str, b: str) -> Tuple[str, str]:
    return (a, b) if a <= b else (b, a)


def solve_seating(
    venue: VenueLayout,
    guests: List[Guest],
    constraints: SolverConstraints,
    baseline_assignments: Optional[Dict[str, str]] = None,
    seed: int = 42,
    iterations: int = 18000,
) -> SolveResult:
    """
    Solve 400-guest winter seating with thermal, accessibility, conflict, family cohesion,
    and optional minimal-perturbation displacement penalties via Simulated Annealing.
    """
    t0 = time.perf_counter()
    rng = random.Random(seed)

    tables = venue.tables
    t_count = len(tables)
    g_count = len(guests)
    if g_count == 0 or t_count == 0:
        raise ValueError("Venue must have at least one table and one guest.")

    total_cap = sum(t.capacity for t in tables)
    if g_count > total_cap:
        raise ValueError(f"Guest count ({g_count}) exceeds total venue capacity ({total_cap}).")

    table_idx_by_id = {t.id: i for i, t in enumerate(tables)}
    guest_idx_by_id = {g.id: i for i, g in enumerate(guests)}

    comfort_map = compute_table_comfort_map(venue)
    table_comfort = [comfort_map[t.id] for t in tables]
    table_cap = [t.capacity for t in tables]
    table_acc = [t.accessible for t in tables]

    adj_id_map = compute_adjacent_tables(tables)
    adj_sets: List[Set[int]] = [
        {table_idx_by_id[nid] for nid in adj_id_map[t.id]} for t in tables
    ]

    # Pre-index guest attributes
    g_warm = [g.needs_warmth for g in guests]
    g_wheel = [g.wheelchair for g in guests]
    g_fam = [g.family_id for g in guests]

    # Exclusion adjacency list per guest index
    excl_adj: List[List[int]] = [[] for _ in range(g_count)]
    for a_id, b_id in constraints.exclusions:
        ia = guest_idx_by_id.get(a_id)
        ib = guest_idx_by_id.get(b_id)
        if ia is not None and ib is not None and ia != ib:
            excl_adj[ia].append(ib)
            excl_adj[ib].append(ia)

    # Family index mapping
    fam_groups: Dict[str, List[int]] = defaultdict(list)
    for gi, g in enumerate(guests):
        fam_groups[g.family_id].append(gi)

    # Baseline table index for minimal-perturbation re-solve
    baseline_ti: List[Optional[int]] = [None] * g_count
    if baseline_assignments:
        for gi, g in enumerate(guests):
            tid = baseline_assignments.get(g.id)
            if tid and tid in table_idx_by_id:
                baseline_ti[gi] = table_idx_by_id[tid]

    # Initial assignment: preserve baseline where present, place remaining greedily
    assign: List[int] = [-1] * g_count
    table_loads: List[int] = [0] * t_count
    table_members: List[Set[int]] = [set() for _ in range(t_count)]

    # First pass: keep baseline seats if capacity allows
    unassigned: List[int] = []
    for gi in range(g_count):
        bti = baseline_ti[gi]
        if bti is not None and table_loads[bti] < table_cap[bti]:
            assign[gi] = bti
            table_loads[bti] += 1
            table_members[bti].add(gi)
        else:
            unassigned.append(gi)

    # Sort remaining guests: wheelchair & warmth-sensitive first, grouped by family
    unassigned.sort(
        key=lambda gi: (
            0 if g_wheel[gi] else 1,
            0 if g_warm[gi] else 1,
            g_fam[gi],
        )
    )

    # Rank tables by warmth/accessibility for greedy placement
    warm_ranked_tables = sorted(
        range(t_count),
        key=lambda ti: (table_acc[ti], table_comfort[ti]),
        reverse=True,
    )

    for gi in unassigned:
        # Try to place with same family first if space exists and accessible fits
        placed = False
        fam_mates = [m for m in fam_groups[g_fam[gi]] if assign[m] != -1]
        candidate_tables: List[int] = []
        for m in fam_mates:
            mti = assign[m]
            if mti not in candidate_tables:
                candidate_tables.append(mti)
        candidate_tables.extend(warm_ranked_tables)

        for ti in candidate_tables:
            if table_loads[ti] < table_cap[ti]:
                if g_wheel[gi] and not table_acc[ti]:
                    continue
                assign[gi] = ti
                table_loads[ti] += 1
                table_members[ti].add(gi)
                placed = True
                break

        if not placed:
            for ti in range(t_count):
                if table_loads[ti] < table_cap[ti]:
                    assign[gi] = ti
                    table_loads[ti] += 1
                    table_members[ti].add(gi)
                    break

    # Precompute family counts per table
    fam_at_table: List[Dict[str, int]] = [defaultdict(int) for _ in range(t_count)]
    for gi, ti in enumerate(assign):
        fam_at_table[ti][g_fam[gi]] += 1

    # Objective weights
    w_wheel = constraints.wheelchair_violation_penalty
    w_excl_same = constraints.exclusion_same_table_penalty
    w_excl_adj = constraints.exclusion_adjacent_table_penalty
    w_warm = constraints.warmth_weight
    w_draught = constraints.draught_penalty_weight
    w_fam = constraints.family_weight
    w_move = constraints.displacement_penalty if baseline_assignments else 0.0

    def guest_local_cost(gi: int, ti: int) -> float:
        cost = 0.0
        # Wheelchair hard constraint
        if g_wheel[gi] and not table_acc[ti]:
            cost += w_wheel

        # Thermal comfort
        c = table_comfort[ti]
        if g_warm[gi]:
            if c < 0.62:
                cost += w_warm * ((0.62 - c) * 4.5 + 0.5)
            if c < 0.40:
                cost += w_draught * (0.40 - c) * 4.0
        else:
            # Avoid sticking general guests in severe cold draughts if avoidable
            if c < 0.30:
                cost += 2.5 * (0.30 - c)

        # Displacement from baseline
        bti = baseline_ti[gi]
        if bti is not None and ti != bti:
            cost += w_move

        return cost

    def pair_excl_cost(ti_a: int, ti_b: int) -> float:
        if ti_a == ti_b:
            return w_excl_same
        if ti_b in adj_sets[ti_a]:
            return w_excl_adj
        return 0.0

    def compute_full_energy() -> float:
        total = 0.0
        for gi in range(g_count):
            ti = assign[gi]
            total += guest_local_cost(gi, ti)
            for opp in excl_adj[gi]:
                if gi < opp:
                    total += pair_excl_cost(ti, assign[opp])

        # Family cohesion reward (negative cost for sharing table with relatives)
        for fam_id, members in fam_groups.items():
            if len(members) <= 1:
                continue
            tables_used = {assign[m] for m in members}
            # Penalize splitting a family across more tables than ceil(size / 8)
            min_tables = max(1, math.ceil(len(members) / 8))
            if len(tables_used) > min_tables:
                total += w_fam * (len(tables_used) - min_tables)
        return total

    def guest_exclusion_delta(gi: int, old_ti: int, new_ti: int, partner_ignore: int = -1) -> float:
        d = 0.0
        for opp in excl_adj[gi]:
            if opp == partner_ignore:
                continue
            oti = assign[opp]
            d += pair_excl_cost(new_ti, oti) - pair_excl_cost(old_ti, oti)
        return d

    def family_split_cost_for(fam_id: str) -> float:
        members = fam_groups[fam_id]
        if len(members) <= 1:
            return 0.0
        used = 0
        # Count distinct tables where fam_id has >= 1 guest
        for ti in range(t_count):
            if fam_at_table[ti].get(fam_id, 0) > 0:
                used += 1
        min_tables = max(1, math.ceil(len(members) / 8))
        return w_fam * max(0, used - min_tables)

    current_energy = compute_full_energy()
    best_energy = current_energy
    best_assign = assign[:]

    # Simulated Annealing loop
    t_start = 28.0
    t_end = 0.08
    cool_rate = (t_end / t_start) ** (1.0 / max(iterations, 1))
    temp = t_start

    # Bias selection toward guests with active constraints or high local discomfort
    constrained_guests = [
        gi
        for gi in range(g_count)
        if g_wheel[gi] or g_warm[gi] or excl_adj[gi] or baseline_ti[gi] is None
    ]
    if not constrained_guests:
        constrained_guests = list(range(g_count))

    for step in range(iterations):
        # 65% focus on constrained/new guests, 35% uniform across all guests
        if rng.random() < 0.65:
            gi = rng.choice(constrained_guests)
        else:
            gi = rng.randrange(g_count)

        old_ti = assign[gi]

        # Decide between swap and move-to-open-seat
        open_tables = [ti for ti in range(t_count) if table_loads[ti] < table_cap[ti] and ti != old_ti]
        do_move = bool(open_tables) and (rng.random() < 0.30)

        if do_move:
            new_ti = rng.choice(open_tables)
            fam_a = g_fam[gi]
            old_fam_cost = family_split_cost_for(fam_a)

            delta = (
                guest_local_cost(gi, new_ti)
                - guest_local_cost(gi, old_ti)
                + guest_exclusion_delta(gi, old_ti, new_ti)
            )

            # Apply tentative family change
            fam_at_table[old_ti][fam_a] -= 1
            fam_at_table[new_ti][fam_a] += 1
            new_fam_cost = family_split_cost_for(fam_a)
            delta += new_fam_cost - old_fam_cost

            if delta <= 0 or rng.random() < math.exp(-delta / max(temp, 1e-6)):
                assign[gi] = new_ti
                table_loads[old_ti] -= 1
                table_loads[new_ti] += 1
                table_members[old_ti].remove(gi)
                table_members[new_ti].add(gi)
                current_energy += delta
                if current_energy < best_energy:
                    best_energy = current_energy
                    best_assign = assign[:]
            else:
                # Revert family count
                fam_at_table[old_ti][fam_a] += 1
                fam_at_table[new_ti][fam_a] -= 1
        else:
            # Swap with another guest at a different table
            gj = rng.randrange(g_count)
            new_ti = assign[gj]
            if new_ti == old_ti:
                temp *= cool_rate
                continue

            fam_a = g_fam[gi]
            fam_b = g_fam[gj]

            old_fam_cost = family_split_cost_for(fam_a)
            if fam_b != fam_a:
                old_fam_cost += family_split_cost_for(fam_b)

            # Pairwise exclusion between gi and gj (if any) stays symmetric on swap
            delta = (
                guest_local_cost(gi, new_ti)
                - guest_local_cost(gi, old_ti)
                + guest_local_cost(gj, old_ti)
                - guest_local_cost(gj, new_ti)
                + guest_exclusion_delta(gi, old_ti, new_ti, partner_ignore=gj)
                + guest_exclusion_delta(gj, new_ti, old_ti, partner_ignore=gi)
            )

            fam_at_table[old_ti][fam_a] -= 1
            fam_at_table[new_ti][fam_a] += 1
            fam_at_table[new_ti][fam_b] -= 1
            fam_at_table[old_ti][fam_b] += 1

            new_fam_cost = family_split_cost_for(fam_a)
            if fam_b != fam_a:
                new_fam_cost += family_split_cost_for(fam_b)
            delta += new_fam_cost - old_fam_cost

            if delta <= 0 or rng.random() < math.exp(-delta / max(temp, 1e-6)):
                assign[gi] = new_ti
                assign[gj] = old_ti
                table_members[old_ti].remove(gi)
                table_members[old_ti].add(gj)
                table_members[new_ti].remove(gj)
                table_members[new_ti].add(gi)
                current_energy += delta
                if current_energy < best_energy:
                    best_energy = current_energy
                    best_assign = assign[:]
            else:
                fam_at_table[old_ti][fam_a] += 1
                fam_at_table[new_ti][fam_a] -= 1
                fam_at_table[new_ti][fam_b] += 1
                fam_at_table[old_ti][fam_b] -= 1

        temp *= cool_rate

    # Deterministic hard-constraint repair on best_assign (guarantees 0 wheelchair violations when accessible capacity >= wheelchair guests)
    assign = best_assign[:]
    acc_tables = [ti for ti in range(t_count) if table_acc[ti]]
    table_loads = [0] * t_count
    for ti in assign:
        table_loads[ti] += 1

    for gi in range(g_count):
        if g_wheel[gi] and not table_acc[assign[gi]]:
            old_ti = assign[gi]
            # First look for an open seat at an accessible table
            placed = False
            for ati in sorted(acc_tables, key=lambda t: table_comfort[t], reverse=True):
                if table_loads[ati] < table_cap[ati]:
                    assign[gi] = ati
                    table_loads[old_ti] -= 1
                    table_loads[ati] += 1
                    placed = True
                    break
            if placed:
                continue
            # Otherwise swap with the lowest-cost non-wheelchair, non-warmth-critical guest on an accessible table
            best_gj = -1
            best_swap_delta = float("inf")
            for gj in range(g_count):
                ati = assign[gj]
                if not table_acc[ati] or g_wheel[gj]:
                    continue
                delta = (
                    guest_local_cost(gi, ati)
                    - guest_local_cost(gi, old_ti)
                    + guest_local_cost(gj, old_ti)
                    - guest_local_cost(gj, ati)
                    + guest_exclusion_delta(gi, old_ti, ati, partner_ignore=gj)
                    + guest_exclusion_delta(gj, ati, old_ti, partner_ignore=gi)
                )
                if delta < best_swap_delta:
                    best_swap_delta = delta
                    best_gj = gj
            if best_gj != -1:
                ati = assign[best_gj]
                assign[gi], assign[best_gj] = ati, old_ti

    best_assign = assign
    best_energy = compute_full_energy()

    # Restore best found state & compute exact final audit metrics
    final_assignments = {guests[gi].id: tables[best_assign[gi]].id for gi in range(g_count)}

    hard_conflicts = 0
    for a_id, b_id in constraints.exclusions:
        ia = guest_idx_by_id.get(a_id)
        ib = guest_idx_by_id.get(b_id)
        if ia is not None and ib is not None:
            ta = best_assign[ia]
            tb = best_assign[ib]
            if ta == tb or tb in adj_sets[ta]:
                hard_conflicts += 1

    wheelchair_violations = sum(
        1 for gi in range(g_count) if g_wheel[gi] and not table_acc[best_assign[gi]]
    )

    elder_comforts = [table_comfort[best_assign[gi]] for gi in range(g_count) if g_warm[gi]]
    cold_elder_warnings = sum(1 for c in elder_comforts if c < 0.55)
    avg_elder_comfort = round(sum(elder_comforts) / max(len(elder_comforts), 1), 3)

    family_splits = 0
    for fam_id, members in fam_groups.items():
        if len(members) <= 1:
            continue
        used = {best_assign[m] for m in members}
        min_tables = max(1, math.ceil(len(members) / 8))
        if len(used) > min_tables:
            family_splits += len(used) - min_tables

    moves: List[SeatMove] = []
    if baseline_assignments:
        for gi, g in enumerate(guests):
            old_tid = baseline_assignments.get(g.id)
            new_tid = final_assignments[g.id]
            if old_tid != new_tid:
                reason = "New Kanpur RSVP" if old_tid is None else "Accommodated family cluster"
                moves.append(
                    SeatMove(
                        guest_id=g.id,
                        guest_name=g.name,
                        from_table_id=old_tid,
                        to_table_id=new_tid,
                        reason=reason,
                    )
                )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    existing_moved = sum(1 for m in moves if m.from_table_id is not None)

    metrics = SolverMetrics(
        total_guests=g_count,
        seated_guests=len(final_assignments),
        energy=round(best_energy, 2),
        hard_conflicts=hard_conflicts,
        wheelchair_violations=wheelchair_violations,
        cold_elder_warnings=cold_elder_warnings,
        family_splits=family_splits,
        avg_elder_comfort=avg_elder_comfort,
        moves_from_baseline=existing_moved,
        duration_ms=elapsed_ms,
        seed=seed,
    )

    return SolveResult(
        assignments=final_assignments,
        table_comfort=comfort_map,
        metrics=metrics,
        moves=moves,
    )
