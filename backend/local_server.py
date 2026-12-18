from __future__ import annotations

import json
from dataclasses import asdict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Set, Tuple

from solver import (
    DraughtDoor,
    Guest,
    Heater,
    SolverConstraints,
    Table,
    VenueLayout,
    build_kanpur_shockwave_guests,
    build_mehta_kapoor_wedding,
    compute_table_comfort_map,
    solve_seating,
)
from solver.nlp_parser import parse_whatsapp_note


def _deserialize_venue(data: Dict[str, Any]) -> VenueLayout:
    return VenueLayout(
        width=float(data.get("width", 1200.0)),
        height=float(data.get("height", 820.0)),
        tables=[Table(**t) for t in data["tables"]],
        heaters=[Heater(**h) for h in data["heaters"]],
        doors=[DraughtDoor(**d) for d in data["doors"]],
    )


def _deserialize_guests(items: List[Dict[str, Any]]) -> List[Guest]:
    seen: Set[str] = set()
    out: List[Guest] = []
    for g in items:
        gid = str(g["id"])
        if gid in seen:
            continue
        seen.add(gid)
        out.append(Guest(**g))
    return out


def _deserialize_exclusions(pairs: List[List[str]]) -> Set[Tuple[str, str]]:
    out: Set[Tuple[str, str]] = set()
    for p in pairs:
        if len(p) == 2 and p[0] != p[1]:
            a, b = p[0], p[1]
            out.add((a, b) if a <= b else (b, a))
    return out


class BaithakHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self) -> None:
        if self.path == "/api/health":
            self._send_json(HTTPStatus.OK, {"status": "ok", "mode": "local"})
            return

        if self.path == "/api/state":
            venue, guests, constraints = build_mehta_kapoor_wedding(guest_count=388)
            res = solve_seating(venue, guests, constraints, seed=7, iterations=18000)
            kanpur = build_kanpur_shockwave_guests(start_index=389)
            self._send_json(
                HTTPStatus.OK,
                {
                    "venue": asdict(venue),
                    "guests": [asdict(g) for g in guests],
                    "shockwave_guests": [asdict(g) for g in kanpur],
                    "exclusions": [list(p) for p in sorted(constraints.exclusions)],
                    "assignments": res.assignments,
                    "table_comfort": res.table_comfort,
                    "metrics": asdict(res.metrics),
                    "moves": [],
                    "execution_mode": "local-python",
                },
            )
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON"})
            return

        if self.path == "/api/comfort":
            venue = _deserialize_venue(body["venue"])
            self._send_json(HTTPStatus.OK, {"table_comfort": compute_table_comfort_map(venue)})
            return

        if self.path in ("/api/solve", "/api/shockwave"):
            venue = _deserialize_venue(body["venue"])
            guests = _deserialize_guests(body["guests"])
            exclusions = _deserialize_exclusions(body.get("exclusions", []))
            baseline = body.get("baseline_assignments")
            constraints = SolverConstraints(exclusions=exclusions)

            # Simulate Step Functions 6-worker parallel seed search and pick global minimum energy
            seeds = [7, 13, 29, 42, 73, 101]
            workers = []
            best = None
            for s in seeds:
                candidate = solve_seating(
                    venue,
                    guests,
                    constraints,
                    baseline_assignments=baseline,
                    seed=s,
                    iterations=int(body.get("iterations", 14000)),
                )
                workers.append(
                    {
                        "seed": s,
                        "energy": candidate.metrics.energy,
                        "hard_conflicts": candidate.metrics.hard_conflicts,
                        "moves": candidate.metrics.moves_from_baseline,
                        "duration_ms": candidate.metrics.duration_ms,
                    }
                )
                if best is None or (
                    candidate.metrics.hard_conflicts,
                    candidate.metrics.wheelchair_violations,
                    candidate.metrics.energy,
                ) < (
                    best.metrics.hard_conflicts,
                    best.metrics.wheelchair_violations,
                    best.metrics.energy,
                ):
                    best = candidate

            assert best is not None
            self._send_json(
                HTTPStatus.OK,
                {
                    "assignments": best.assignments,
                    "table_comfort": best.table_comfort,
                    "metrics": asdict(best.metrics),
                    "moves": [asdict(m) for m in best.moves],
                    "worker_runs": workers,
                    "execution_mode": "local-parallel-6x",
                },
            )
            return

        if self.path == "/api/parse-note":
            guests = _deserialize_guests(body.get("guests", []))
            note = str(body.get("note", ""))
            parsed = parse_whatsapp_note(note, guests)
            self._send_json(HTTPStatus.OK, parsed)
            return

        if self.path == "/api/export":
            html_doc = str(body.get("html", ""))
            if not html_doc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Missing html payload"})
                return
            self._send_json(
                HTTPStatus.OK,
                {
                    "s3_key": "local-preview/baithak-placards.html",
                    "download_url": "",
                    "mode": "local",
                },
            )
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 8000), BaithakHandler)
    print("Baithak local API running on http://127.0.0.1:8000")
    server.serve_forever()


if __name__ == "__main__":
    main()
