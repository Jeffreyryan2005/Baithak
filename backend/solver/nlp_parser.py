from __future__ import annotations

import json
import os
import re
from dataclasses import asdict, dataclass
from typing import Any, Dict, List, Optional, Tuple

from .models import Guest


@dataclass
class ParsedNoteResult:
    new_guests: List[Dict[str, Any]]
    exclusions: List[Tuple[str, str]]
    updated_flags: List[Dict[str, Any]]
    source: str  # "bedrock" | "deterministic"
    summary: str


def _find_guest_by_phrase(phrase: str, guests: List[Guest]) -> Optional[Guest]:
    low = phrase.strip().lower()
    if not low:
        return None
    # Exact substring match on full name first
    for g in guests:
        if low in g.name.lower():
            return g
    # Token overlap match
    tokens = [t for t in re.split(r"\W+", low) if len(t) >= 3]
    best_guest = None
    best_score = 0
    for g in guests:
        g_tokens = set(re.split(r"\W+", g.name.lower()))
        score = sum(1 for t in tokens if t in g_tokens)
        if score > best_score:
            best_score = score
            best_guest = g
    return best_guest if best_score > 0 else None


def parse_whatsapp_note_deterministic(note: str, guests: List[Guest]) -> ParsedNoteResult:
    """
    Deterministic Hinglish/English parser for family WhatsApp RSVP notes.
    Extracts exclusion pairs, warmth/wheelchair flags, and surprise guest additions.
    """
    clauses = [c.strip() for c in re.split(r"[\n.;]+", note) if c.strip()]
    exclusions: List[Tuple[str, str]] = []
    updated_flags: List[Dict[str, Any]] = []
    new_guests: List[Dict[str, Any]] = []

    for clause in clauses:
        low = clause.lower()

        # 1. Exclusion / keep apart patterns
        sep_match = re.search(
            r"(?:keep|alag|separate|door|away)\s+(.+?)\s+(?:and|aur|&|from|se)\s+(.+?)(?:\s+(?:apart|alag|separate)|$)",
            low,
        )
        if sep_match:
            g1 = _find_guest_by_phrase(sep_match.group(1), guests)
            g2 = _find_guest_by_phrase(sep_match.group(2), guests)
            if g1 and g2 and g1.id != g2.id:
                pair = (g1.id, g2.id) if g1.id <= g2.id else (g2.id, g1.id)
                if pair not in exclusions:
                    exclusions.append(pair)
                continue

        # 2. Warmth / heater / draught / wheelchair updates for existing guest
        needs_warm = any(k in low for k in ["heater", "warm", "garam", "draught", "cold", "thandi", "sigri"])
        needs_wheel = any(k in low for k in ["wheelchair", "wheel chair", "walker", "ramp", "accessible"])
        if needs_warm or needs_wheel:
            matched = _find_guest_by_phrase(clause, guests)
            if matched:
                updated_flags.append(
                    {
                        "guest_id": matched.id,
                        "guest_name": matched.name,
                        "needs_warmth": needs_warm or matched.needs_warmth,
                        "wheelchair": needs_wheel or matched.wheelchair,
                    }
                )
                continue

        # 3. Adding a named new guest: e.g. "Add Mousaji Harbanslal (72, heater, wheelchair)"
        add_match = re.match(r"(?:add|plus|extra|rsvp)\s+([^(,\n]+)(?:\(([^)]+)\))?", clause, re.IGNORECASE)
        if add_match:
            name = add_match.group(1).strip()
            meta = (add_match.group(2) or "").lower()
            age_m = re.search(r"(\d{2})", meta)
            age = int(age_m.group(1)) if age_m else (68 if ("warm" in meta or "heater" in meta or "wheel" in meta) else 36)
            new_guests.append(
                {
                    "name": name,
                    "age": age,
                    "needs_warmth": ("warm" in meta or "heater" in meta or age >= 65),
                    "wheelchair": ("wheel" in meta or "ramp" in meta),
                    "family_id": "FAM-WHATSAPP-NOTE",
                }
            )

    summary_parts = []
    if exclusions:
        summary_parts.append(f"{len(exclusions)} separation rule(s)")
    if updated_flags:
        summary_parts.append(f"{len(updated_flags)} comfort/accessibility update(s)")
    if new_guests:
        summary_parts.append(f"{len(new_guests)} new guest(s)")

    summary = (
        "Parsed " + ", ".join(summary_parts) + "."
        if summary_parts
        else "No structured rules matched. Try: 'Keep Brijmohan Chacha and Mahesh Mama apart' or 'Add Mousaji Verma (72, heater, wheelchair)'."
    )

    return ParsedNoteResult(
        new_guests=new_guests,
        exclusions=exclusions,
        updated_flags=updated_flags,
        source="deterministic",
        summary=summary,
    )


def parse_whatsapp_note(note: str, guests: List[Guest]) -> Dict[str, Any]:
    """
    Optionally use Amazon Bedrock when BEDROCK_MODEL_ID is configured in AWS Lambda;
    always falls back cleanly to deterministic Hinglish parsing.
    """
    model_id = os.environ.get("BEDROCK_MODEL_ID", "").strip()
    if model_id:
        try:
            import boto3  # type: ignore

            client = boto3.client("bedrock-runtime", region_name=os.environ.get("AWS_REGION", "ap-south-1"))
            guest_index = [{"id": g.id, "name": g.name} for g in guests[:40]]
            prompt = (
                "Extract structured wedding seating constraints from this Hinglish/English WhatsApp note.\n"
                f"Known VIP/named guests: {json.dumps(guest_index)}\n"
                f"Note: {note}\n"
                'Return strict JSON with keys: "exclusions" (list of [idA, idB]), '
                '"updated_flags" (list of {guest_id, needs_warmth, wheelchair}), '
                '"new_guests" (list of {name, age, needs_warmth, wheelchair}).'
            )
            resp = client.converse(
                modelId=model_id,
                messages=[{"role": "user", "content": [{"text": prompt}]}],
                inferenceConfig={"maxTokens": 400, "temperature": 0.0},
            )
            text = resp["output"]["message"]["content"][0]["text"]
            json_match = re.search(r"\{.*\}", text, re.S)
            if json_match:
                data = json.loads(json_match.group(0))
                return {
                    "new_guests": data.get("new_guests", []),
                    "exclusions": [tuple(p) for p in data.get("exclusions", []) if len(p) == 2],
                    "updated_flags": data.get("updated_flags", []),
                    "source": "bedrock",
                    "summary": "Parsed via Amazon Bedrock constraint extractor.",
                }
        except Exception:
            pass

    return asdict(parse_whatsapp_note_deterministic(note, guests))
