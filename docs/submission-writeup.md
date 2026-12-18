# Winter Hacks Submission Writeup — Baithak

**Team:** Jeffrey Ryan & Imaya Thillai S  
**Live App (CloudFront HTTPS):** https://d3j7jbbkkqcfyo.cloudfront.net  
**Table Cards Directory:** https://d3j7jbbkkqcfyo.cloudfront.net/cards/  
**Math & AWS Architecture:** https://d3j7jbbkkqcfyo.cloudfront.net/method/  
**Public Repository:** https://github.com/Jeffreyryan2005/Baithak  
**Demo Video:** `<ADD_UNLISTED_YOUTUBE_LINK_UNDER_3_MIN>`

---

## 1. The Problem
Seating 400 guests at a North Indian winter *shamiana* reception is a coupled **spatial physics and combinatorial constraint** problem:
* **Winter Thermal Micro-Climates:** Grandparents (`Dadaji`, `Dadi`, `Nana`, `Nani`) need warmth near brass *sigris* and patio heaters, away from freezing night draughts sweeping inward from the *baraat* gate and catering doors.
* **Accessibility & Family Politics:** Wheelchair guests strictly require aisle-accessible tables (`W`), immediate families want to sit together, and feuding relatives (`Brijmohan Chacha ≠ Rameshwar Uncle ≠ Mahesh Mama`) cannot share a table or sit at adjacent tables.
* **The Night-Before RSVP Shockwave:** When 12 unexpected relatives arrive from Kanpur after table cards are printed, re-running a naive seating solver scrambles all 400 seats.

## 2. What We Built
**Baithak** is an interactive architectural floorplan studio backed by a deterministic spatial-physics & parallel optimization engine:
* **2D Winter Thermal Field (`backend/solver/thermal.py`):** Computes a `0%–100%` comfort score per table from inverse-square heater warmth minus directional doorway wind cones. Dragging any heater or door on the SVG floorplan recalculates comfort scores live.
* **Parallel Simulated Annealing + Wheelchair Repair (`backend/solver/engine.py`):** Solves 400 seats in under a second with `0` hard conflicts and `0` wheelchair violations (`0.993` average elder thermal comfort).
* **Minimal-Perturbation Shockwave Re-Solver:** Adding the 12 surprise Kanpur guests (`388 → 400`) applies a displacement penalty (`w_move = 38.0`) over the baseline plan, absorbing all 12 newcomers with **only 1 existing guest moved** out of 388 and rendering exact seat-migration arrows + a Diff Log.
* **Quiet Hinglish WhatsApp Note Parser (`backend/solver/nlp_parser.py`):** Extracts structured rules from messy family notes (e.g., *"Keep Brijmohan Chacha and Mahesh Mama apart"*) without turning the UI into a generic chatbot.

## 3. Where AWS Fits (`ap-south-1` / `ap-southeast-2`)
* **Amazon CloudFront + Amazon S3:** Serves the static Next.js CAD studio globally over HTTPS (`https://d3j7jbbkkqcfyo.cloudfront.net`) and hosts downloadable, print-ready table placards via S3 presigned URLs.
* **Amazon API Gateway (HTTP API) + AWS Lambda (Python 3.13):** Exposes `/api/state`, `/api/comfort`, `/api/parse-note`, `/api/export`, `/api/solve`, and `/api/shockwave`.
* **AWS Step Functions (`SolveStateMachine`):** Standard workflow orchestrating a **6-worker Parallel Map** across seeds `[7, 13, 29, 42, 73, 101]` and selecting the lowest-energy valid seating plan.
* **Amazon DynamoDB (`BaithakTable`):** Single-table persistence storing `PLAN#latest` and versioned plan snapshots.
* **Amazon SNS (`baithak-captain-alerts`):** Publishes concise floor-captain seat-change alerts when shockwave moves occur.
* **Amazon CloudWatch (`Baithak-Winter-Solver-Ops`):** Tracks custom `Baithak/Solver` metrics (`SolveLatencyMs`, `HardConflicts`, `AvgElderComfortPct`, `DisplacedGuests`).
* **Amazon Bedrock (`apac.amazon.nova-micro-v1:0`):** Optional background Hinglish WhatsApp constraint parser with deterministic fallback.

## 4. AI Coding Tools Used (Rule 03 Disclosure)
* **Antigravity (Gemini 4 Hydrogen)** — Used for code scaffolding, solver/UI implementation assistance, AWS SAM template authoring, and test verification during Dec 18–20, 2026.
