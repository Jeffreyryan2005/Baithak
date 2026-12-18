from __future__ import annotations

import random
from typing import List, Set, Tuple

from .models import DraughtDoor, Guest, Heater, SolverConstraints, Table, VenueLayout


def build_mehta_kapoor_wedding(
    guest_count: int = 388,
    seed: int = 2026,
) -> Tuple[VenueLayout, List[Guest], SolverConstraints]:
    """
    Generate the pre-loaded North Indian winter wedding reception scenario:
    Mehta–Kapoor Winter Reception (52 tables x 8 seats = 416 capacity, leaving 28 spare
    seats so a 12-person late RSVP shockwave can be absorbed cleanly).
    """
    rng = random.Random(seed)

    # 1200 x 820 architectural hall
    tables: List[Table] = []
    # 7 columns x 8 rows grid (skipping center Mandap/stage aisle -> 52 tables)
    cols = [150, 295, 440, 600, 760, 905, 1050]
    rows = [155, 245, 335, 425, 515, 605, 695, 765]

    idx = 1
    for r_i, y in enumerate(rows):
        for c_i, x in enumerate(cols):
            # Leave open central dance/baraat aisle in middle front rows
            if c_i == 3 and r_i in (0, 1, 2, 3):
                continue
            # Mark outer aisle-adjacent tables in front/middle as wheelchair accessible
            accessible = (c_i in (2, 4) and r_i <= 4) or (r_i == 0 and c_i in (1, 5))
            zone = (
                "Mandap Hearth"
                if r_i <= 2 and c_i in (1, 2, 4, 5)
                else ("Garden Entrance" if r_i >= 6 else "Main Shamiana")
            )
            tables.append(
                Table(
                    id=f"T-{idx:02d}",
                    label=f"T{idx}",
                    x=float(x),
                    y=float(y),
                    capacity=8,
                    accessible=accessible,
                    zone=zone,
                )
            )
            idx += 1

    heaters = [
        Heater(id="H-1", label="Brass Sigri West", x=220.0, y=220.0, radius=210.0, intensity=1.15),
        Heater(id="H-2", label="Mandap Hearth East", x=980.0, y=220.0, radius=210.0, intensity=1.15),
        Heater(id="H-3", label="Center Patio Heater", x=600.0, y=450.0, radius=200.0, intensity=1.0),
    ]

    doors = [
        DraughtDoor(
            id="D-1",
            label="Main Baraat Gate (North-East Wind)",
            x=600.0,
            y=810.0,
            dx=0.0,
            dy=-1.0,
            reach=300.0,
            width_cos=0.58,
        ),
        DraughtDoor(
            id="D-2",
            label="Catering Service Door",
            x=40.0,
            y=590.0,
            dx=1.0,
            dy=0.0,
            reach=240.0,
            width_cos=0.62,
        ),
    ]

    venue = VenueLayout(width=1200.0, height=820.0, tables=tables, heaters=heaters, doors=doors)

    # Named hero guests so the demo tells a memorable human story
    named_guests = [
        Guest("G-001", "Dadaji Harish Mehta", "FAM-MEHTA-SR", age=82, needs_warmth=True, wheelchair=True, vip=True),
        Guest("G-002", "Dadi Kamla Mehta", "FAM-MEHTA-SR", age=78, needs_warmth=True, wheelchair=False, vip=True),
        Guest("G-003", "Nana Rajendra Kapoor", "FAM-KAPOOR-SR", age=80, needs_warmth=True, wheelchair=True, vip=True),
        Guest("G-004", "Nani Sulochana Kapoor", "FAM-KAPOOR-SR", age=76, needs_warmth=True, wheelchair=False, vip=True),
        Guest("G-005", "Brijmohan Chacha", "FAM-CHACHA-B", age=61, needs_warmth=True, wheelchair=False),
        Guest("G-006", "Chachi Sunita", "FAM-CHACHA-B", age=57, needs_warmth=False, wheelchair=False),
        Guest("G-007", "Rameshwar Uncle (Delhi)", "FAM-VERMA", age=64, needs_warmth=True, wheelchair=False),
        Guest("G-008", "Aunty Pushpa Verma", "FAM-VERMA", age=59, needs_warmth=False, wheelchair=False),
        Guest("G-009", "Mahesh Mama", "FAM-MAMA", age=58, needs_warmth=False, wheelchair=False),
        Guest("G-010", "Mami Kavita", "FAM-MAMA", age=54, needs_warmth=False, wheelchair=False),
    ]

    surnames = [
        "Sharma", "Verma", "Agarwal", "Bansal", "Chopra", "Malhotra",
        "Khanna", "Singhal", "Tandon", "Saxena", "Bhatia", "Arora",
        "Chaudhary", "Joshi", "Rastogi", "Sethi", "Tiwari", "Deshmukh",
    ]
    first_names = [
        "Aarav", "Vivaan", "Rohan", "Ananya", "Priya", "Neha", "Vikram",
        "Sanjay", "Meera", "Deepak", "Pooja", "Karan", "Ritika", "Suresh",
        "Alok", "Nandini", "Gaurav", "Shruti", "Pradeep", "Komal",
    ]

    guests: List[Guest] = list(named_guests)
    fam_counter = 1
    while len(guests) < guest_count:
        fam_size = min(rng.randint(3, 7), guest_count - len(guests))
        surname = surnames[fam_counter % len(surnames)]
        fam_id = f"FAM-{surname.upper()}-{fam_counter:02d}"
        for member_i in range(fam_size):
            gid = f"G-{len(guests) + 1:03d}"
            age = rng.choice([24, 28, 34, 42, 48, 56, 67, 73])
            is_elder = age >= 66
            wheelchair = is_elder and rng.random() < 0.22
            guests.append(
                Guest(
                    id=gid,
                    name=f"{rng.choice(first_names)} {surname}",
                    family_id=fam_id,
                    age=age,
                    needs_warmth=is_elder,
                    wheelchair=wheelchair,
                    vip=(member_i == 0 and fam_counter <= 6),
                )
            )
        fam_counter += 1

    # Classic Indian wedding exclusions (feuding uncles & rival college/business pairs)
    exclusions: Set[Tuple[str, str]] = {
        ("G-005", "G-007"),  # Brijmohan Chacha vs Rameshwar Uncle
        ("G-007", "G-009"),  # Rameshwar Uncle vs Mahesh Mama
        ("G-012", "G-025"),
        ("G-031", "G-048"),
        ("G-064", "G-088"),
        ("G-110", "G-145"),
    }

    constraints = SolverConstraints(exclusions=exclusions)
    return venue, guests, constraints


def build_kanpur_shockwave_guests(start_index: int = 389) -> List[Guest]:
    """The surprise 12-person family contingent from Kanpur arriving at the last minute."""
    names = [
        ("Tauji Kailash Gupta", 74, True, True),
        ("Taiji Savitri Gupta", 70, True, False),
        ("Prashant Gupta", 45, False, False),
        ("Ritu Gupta", 41, False, False),
        ("Tanvi Gupta", 19, False, False),
        ("Yash Gupta", 16, False, False),
        ("Mausi Rekha", 63, True, False),
        ("Mausa Vinod", 66, True, False),
        ("Kunal", 31, False, False),
        ("Shreya", 29, False, False),
        ("Baby Anvi", 6, False, False),
        ("Chhotu Driver (Family)", 38, False, False),
    ]
    out: List[Guest] = []
    for offset, (name, age, warm, wheel) in enumerate(names):
        out.append(
            Guest(
                id=f"G-{start_index + offset:03d}",
                name=name,
                family_id="FAM-KANPUR-LATE",
                age=age,
                needs_warmth=warm,
                wheelchair=wheel,
                vip=(offset < 2),
                rsvp_wave=1,
            )
        )
    return out
