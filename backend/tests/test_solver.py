import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from solver import (
    build_kanpur_shockwave_guests,
    build_mehta_kapoor_wedding,
    solve_seating,
)


class SolverEngineTests(unittest.TestCase):
    def test_initial_388_guests_solve_zero_hard_conflicts(self):
        venue, guests, constraints = build_mehta_kapoor_wedding(guest_count=388)
        result = solve_seating(venue, guests, constraints, seed=7, iterations=18000)

        print(
            f"\n[Initial Solve] seated={result.metrics.seated_guests}/{result.metrics.total_guests} "
            f"hard_conflicts={result.metrics.hard_conflicts} "
            f"wheelchair_viol={result.metrics.wheelchair_violations} "
            f"cold_elders={result.metrics.cold_elder_warnings} "
            f"avg_elder_comfort={result.metrics.avg_elder_comfort} "
            f"time={result.metrics.duration_ms}ms"
        )

        self.assertEqual(result.metrics.seated_guests, 388)
        self.assertEqual(result.metrics.hard_conflicts, 0)
        self.assertEqual(result.metrics.wheelchair_violations, 0)
        self.assertGreaterEqual(result.metrics.avg_elder_comfort, 0.65)
        self.assertLess(result.metrics.duration_ms, 3000.0)

    def test_kanpur_shockwave_minimal_perturbation(self):
        venue, guests, constraints = build_mehta_kapoor_wedding(guest_count=388)
        baseline = solve_seating(venue, guests, constraints, seed=7, iterations=18000)

        late_guests = build_kanpur_shockwave_guests(start_index=389)
        combined = guests + late_guests
        # Also test a new exclusion involving a late guest
        constraints.exclusions.add(("G-389", "G-007"))

        updated = solve_seating(
            venue,
            combined,
            constraints,
            baseline_assignments=baseline.assignments,
            seed=11,
            iterations=14000,
        )

        print(
            f"\n[Kanpur Shockwave 388->400] seated={updated.metrics.seated_guests} "
            f"hard_conflicts={updated.metrics.hard_conflicts} "
            f"wheelchair_viol={updated.metrics.wheelchair_violations} "
            f"existing_guests_moved={updated.metrics.moves_from_baseline} "
            f"total_diff_rows={len(updated.moves)} "
            f"time={updated.metrics.duration_ms}ms"
        )

        self.assertEqual(updated.metrics.seated_guests, 400)
        self.assertEqual(updated.metrics.hard_conflicts, 0)
        self.assertEqual(updated.metrics.wheelchair_violations, 0)
        # Displacement penalty should keep existing guest moves very low!
        self.assertLessEqual(updated.metrics.moves_from_baseline, 18)


if __name__ == "__main__":
    unittest.main()
