from __future__ import annotations

import json
import os
import time
import uuid
from dataclasses import asdict
from typing import Any, Dict, List, Optional, Set, Tuple

import boto3  # type: ignore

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

TABLE_NAME = os.environ.get("BAITHAK_TABLE", "")
BUCKET_NAME = os.environ.get("BAITHAK_BUCKET", "")
STATE_MACHINE_ARN = os.environ.get("SOLVE_STATE_MACHINE_ARN", "")
SNS_TOPIC_ARN = os.environ.get("BAITHAK_SNS_TOPIC_ARN", "")
REGION = os.environ.get("AWS_REGION", "ap-south-1")

_ddb = boto3.resource("dynamodb", region_name=REGION)
_s3 = boto3.client("s3", region_name=REGION)
_sfn = boto3.client("stepfunctions", region_name=REGION)
_sns = boto3.client("sns", region_name=REGION)
_cw = boto3.client("cloudwatch", region_name=REGION)


def _resp(status: int, body: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
        },
        "body": json.dumps(body),
    }


def _parse_body(event: Dict[str, Any]) -> Dict[str, Any]:
    raw = event.get("body") or "{}"
    if isinstance(raw, dict):
        return raw
    return json.loads(raw)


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


def state_handler(event: Dict[str, Any], _context: Any) -> Dict[str, Any]:
    """GET /api/state — always serve the clean 388-guest baseline so every demo starts fresh."""
    venue, guests, constraints = build_mehta_kapoor_wedding(guest_count=388)
    kanpur = build_kanpur_shockwave_guests(start_index=389)

    if TABLE_NAME:
        table = _ddb.Table(TABLE_NAME)
        try:
            item = table.get_item(Key={"PK": "EVENT#mehta-kapoor", "SK": "PLAN#baseline_388"}).get("Item")
            if item and "payload" in item:
                saved = json.loads(item["payload"])
                return _resp(
                    200,
                    {
                        **saved,
                        "shockwave_guests": [asdict(g) for g in kanpur],
                        "execution_mode": "aws-dynamodb",
                    },
                )
        except Exception:
            pass

    res = solve_seating(venue, guests, constraints, seed=7, iterations=18000)
    payload = {
        "venue": asdict(venue),
        "guests": [asdict(g) for g in guests],
        "exclusions": [list(p) for p in sorted(constraints.exclusions)],
        "assignments": res.assignments,
        "table_comfort": res.table_comfort,
        "metrics": asdict(res.metrics),
        "moves": [],
    }
    if TABLE_NAME:
        try:
            _ddb.Table(TABLE_NAME).put_item(
                Item={
                    "PK": "EVENT#mehta-kapoor",
                    "SK": "PLAN#baseline_388",
                    "payload": json.dumps(payload),
                    "updated_at": int(time.time()),
                }
            )
        except Exception:
            pass

    return _resp(
        200,
        {
            **payload,
            "shockwave_guests": [asdict(g) for g in kanpur],
            "execution_mode": "aws-lambda-seeded",
        },
    )


def comfort_handler(event: Dict[str, Any], _context: Any) -> Dict[str, Any]:
    """POST /api/comfort — instant thermal field recalculation."""
    body = _parse_body(event)
    venue = _deserialize_venue(body["venue"])
    return _resp(200, {"table_comfort": compute_table_comfort_map(venue)})


def parse_note_handler(event: Dict[str, Any], _context: Any) -> Dict[str, Any]:
    """POST /api/parse-note — Hinglish/English WhatsApp constraint extraction."""
    body = _parse_body(event)
    guests = _deserialize_guests(body.get("guests", []))
    note = str(body.get("note", ""))
    return _resp(200, parse_whatsapp_note(note, guests))


def sfn_worker_handler(event: Dict[str, Any], _context: Any) -> Dict[str, Any]:
    """Invoked by Step Functions Map state: runs one Simulated Annealing seed."""
    venue = _deserialize_venue(event["venue"])
    guests = _deserialize_guests(event["guests"])
    exclusions = _deserialize_exclusions(event.get("exclusions", []))
    baseline = event.get("baseline_assignments")
    seed = int(event["seed"])
    iterations = int(event.get("iterations", 14000))

    res = solve_seating(
        venue,
        guests,
        SolverConstraints(exclusions=exclusions),
        baseline_assignments=baseline,
        seed=seed,
        iterations=iterations,
    )
    return {
        "seed": seed,
        "assignments": res.assignments,
        "table_comfort": res.table_comfort,
        "metrics": asdict(res.metrics),
        "moves": [asdict(m) for m in res.moves],
    }


def sfn_reduce_and_save_handler(event: Dict[str, Any], _context: Any) -> Dict[str, Any]:
    """Invoked at end of Step Functions: pick best worker result & persist to DynamoDB."""
    workers: List[Dict[str, Any]] = event["worker_results"]
    best = min(
        workers,
        key=lambda w: (
            w["metrics"]["hard_conflicts"],
            w["metrics"]["wheelchair_violations"],
            w["metrics"]["energy"],
        ),
    )

    worker_summary = [
        {
            "seed": w["seed"],
            "energy": w["metrics"]["energy"],
            "hard_conflicts": w["metrics"]["hard_conflicts"],
            "moves": w["metrics"]["moves_from_baseline"],
            "duration_ms": w["metrics"]["duration_ms"],
        }
        for w in workers
    ]

    output = {
        "assignments": best["assignments"],
        "table_comfort": best["table_comfort"],
        "metrics": best["metrics"],
        "moves": best["moves"],
        "worker_runs": worker_summary,
        "execution_mode": "aws-step-functions-6x",
    }

    if TABLE_NAME:
        plan_id = f"PLAN#{int(time.time())}-{uuid.uuid4().hex[:6]}"
        snapshot = {
            "venue": event["venue"],
            "guests": event["guests"],
            "exclusions": event.get("exclusions", []),
            **output,
        }
        table = _ddb.Table(TABLE_NAME)
        table.put_item(
            Item={
                "PK": "EVENT#mehta-kapoor",
                "SK": "PLAN#latest",
                "payload": json.dumps(snapshot),
                "updated_at": int(time.time()),
            }
        )
        table.put_item(
            Item={
                "PK": "EVENT#mehta-kapoor",
                "SK": plan_id,
                "metrics": json.dumps(best["metrics"]),
                "updated_at": int(time.time()),
            }
        )
        output["saved_plan_id"] = plan_id

    # Emit CloudWatch custom solver metrics for operational observability
    try:
        m = best["metrics"]
        _cw.put_metric_data(
            Namespace="Baithak/Solver",
            MetricData=[
                {"MetricName": "SolveLatencyMs", "Value": float(m["duration_ms"]), "Unit": "Milliseconds"},
                {"MetricName": "HardConflicts", "Value": float(m["hard_conflicts"]), "Unit": "Count"},
                {"MetricName": "AvgElderComfortPct", "Value": float(m["avg_elder_comfort"]) * 100.0, "Unit": "Percent"},
                {"MetricName": "DisplacedGuests", "Value": float(m["moves_from_baseline"]), "Unit": "Count"},
            ],
        )
        output["cloudwatch_logged"] = True
    except Exception:
        output["cloudwatch_logged"] = False

    # Dispatch concise SNS floor-captain alert when plan updates or moves occur
    if SNS_TOPIC_ARN:
        try:
            m = best["metrics"]
            moved_lines = [
                f"- {mv['guest_name']}: {mv['from_table_id'] or 'NEW'} -> {mv['to_table_id']} ({mv['reason']})"
                for mv in best["moves"][:15]
            ]
            msg = (
                f"Baithak Seating Update ({m['seated_guests']} guests seated)\n"
                f"Hard conflicts: {m['hard_conflicts']} | Wheelchair violations: {m['wheelchair_violations']}\n"
                f"Avg elder warmth: {round(m['avg_elder_comfort'] * 100)}% | Existing guests moved: {m['moves_from_baseline']}\n"
            )
            if moved_lines:
                msg += "\nSeat Changes:\n" + "\n".join(moved_lines)
            sns_res = _sns.publish(
                TopicArn=SNS_TOPIC_ARN,
                Subject=f"Baithak Plan Updated: {m['seated_guests']} Seated ({m['moves_from_baseline']} Moved)",
                Message=msg,
            )
            output["sns_message_id"] = sns_res.get("MessageId", "published")
        except Exception:
            pass

    return output


def start_solve_handler(event: Dict[str, Any], _context: Any) -> Dict[str, Any]:
    """POST /api/solve or /api/shockwave — triggers Standard Step Functions and waits briefly for result."""
    body = _parse_body(event)
    deduped_guests = [asdict(g) for g in _deserialize_guests(body["guests"])]
    deduped_exclusions = [list(p) for p in sorted(_deserialize_exclusions(body.get("exclusions", [])))]
    sfn_input = {
        "venue": body["venue"],
        "guests": deduped_guests,
        "exclusions": deduped_exclusions,
        "baseline_assignments": body.get("baseline_assignments"),
        "iterations": int(body.get("iterations", 14000)),
        "seeds": [7, 13, 29, 42, 73, 101],
    }

    exec_resp = _sfn.start_execution(
        stateMachineArn=STATE_MACHINE_ARN,
        input=json.dumps(sfn_input),
    )
    exec_arn = exec_resp["executionArn"]

    # Poll briefly (standard workflow completes 6 parallel ~350ms Lambdas in ~1.5-2.5s)
    deadline = time.time() + 20.0
    while time.time() < deadline:
        desc = _sfn.describe_execution(executionArn=exec_arn)
        status = desc["status"]
        if status == "SUCCEEDED":
            result = json.loads(desc["output"])
            result["execution_arn"] = exec_arn
            return _resp(200, result)
        if status in ("FAILED", "TIMED_OUT", "ABORTED"):
            return _resp(500, {"error": f"Step Functions execution {status}", "execution_arn": exec_arn})
        time.sleep(0.3)

    return _resp(202, {"status": "RUNNING", "execution_arn": exec_arn})


def export_placards_handler(event: Dict[str, Any], _context: Any) -> Dict[str, Any]:
    """POST /api/export — write printable HTML table placards to S3 and return presigned URL."""
    body = _parse_body(event)
    html_doc = str(body.get("html", ""))
    if not html_doc:
        return _resp(400, {"error": "Missing html payload"})

    key = f"exports/baithak-placards-{int(time.time())}-{uuid.uuid4().hex[:6]}.html"
    _s3.put_object(
        Bucket=BUCKET_NAME,
        Key=key,
        Body=html_doc.encode("utf-8"),
        ContentType="text/html; charset=utf-8",
    )
    url = _s3.generate_presigned_url(
        "get_object",
        Params={"Bucket": BUCKET_NAME, "Key": key},
        ExpiresIn=604800,
    )
    return _resp(200, {"s3_key": key, "download_url": url})
