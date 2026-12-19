# Baithak — Winter Wedding Spatial & Constraint Seating Solver

Seat **400 guests** at an Indian winter wedding without putting grandparents in a cold doorway draught, blocking wheelchair aisles, seating rival uncles at neighboring tables, or scrambling everyone's printed table cards when 12 unexpected relatives RSVP at the last minute.

Built for **Winter Hacks (Event 03 · Bharat Builds Tour)** by **Jeffrey Ryan** & **Imaya Thillai S** (Dec 18–20, 2026).

| Resource | Link |
| :--- | :--- |
| **Live App (CloudFront HTTPS)** | https://d3j7jbbkkqcfyo.cloudfront.net |
| **Demo Video (< 3 min)** | https://youtu.be/b-bIVoPK9as |
| **Printable Table Cards** | https://d3j7jbbkkqcfyo.cloudfront.net/cards/ |
| **Method & Thermal Math** | https://d3j7jbbkkqcfyo.cloudfront.net/method/ |
| **Live API (`ap-southeast-2`)** | https://ldz4u11dg4.execute-api.ap-southeast-2.amazonaws.com |

---

## Why This Exists (The Hard Part)

Winter *shamiana* seating is not a CRUD spreadsheet—it is a coupled **spatial physics + combinatorial optimization** problem:

1. **Winter Thermal Field (`backend/solver/thermal.py`):** Models radiant warmth (`I / (1 + (d / R)^2)`) from movable brass *sigris*/patio heaters minus directional cold wind draught cones entering from venue doors.
2. **Hard Constraints (`backend/solver/engine.py`):** Wheelchair guests strictly require aisle-accessible tables (`0` violations enforced by deterministic repair pass); excluded pairs cannot sit at the same table or physically adjacent tables (`dist <= 165`).
3. **Minimal-Perturbation Incremental Re-Solver:** When 12 surprise guests from Kanpur arrive after table cards are printed, Baithak adds a displacement penalty (`w_move = 38.0`) over the baseline plan so new arrivals fit in with **minimal disruption to already-confirmed families**, displaying an exact seat-by-seat migration diff.

### Verified Solver Benchmarks
* **Initial Solve (`388 / 416` seats):** `0` hard conflicts · `0` wheelchair violations · `99%` average elder comfort
* **Kanpur Shockwave (`388 → 400` guests + new exclusion):** `0` hard conflicts · `0` wheelchair violations · **only `1` existing guest moved**

---

## Architecture on AWS (`ap-southeast-2`)

* **Frontend & CDN:** Static Next.js 16 + TypeScript + Custom Architectural SVG Canvas hosted on **Amazon S3 + Amazon CloudFront**
* **API Layer:** **Amazon API Gateway (HTTP API)** → **AWS Lambda (Python 3.13)**
* **Parallel Optimization:** **AWS Step Functions (`Standard Workflow`)** executing a **6-worker Parallel Map** across seeds `[7, 13, 29, 42, 73, 101]` to select the global minimum-energy seating plan
* **Persistence & Exports:** **Amazon DynamoDB** (single-table baseline & versioned snapshots) + **Amazon S3** (presigned printable HTML table placards)
* **Alerts & Observability:** **Amazon SNS** (floor-captain email alerts detailing exact seat changes) + **Amazon CloudWatch** (`Baithak/Solver` metrics & `Baithak-Winter-Solver-Ops` dashboard)
* **Hinglish Note Parser:** Optional **Amazon Bedrock** (`apac.amazon.nova-micro-v1:0`) extractor behind the quiet WhatsApp constraint bar with a deterministic Hinglish fallback

```mermaid
flowchart LR
  UI["Next.js Studio (CloudFront + S3)"] -->|"GET /api/state"| StateFn["State Lambda"]
  StateFn --> DDB[("DynamoDB Single Table")]
  UI -->|"POST /api/comfort"| ComfortFn["Thermal Physics Lambda"]
  UI -->|"POST /api/parse-note"| NoteFn["Hinglish Note Lambda"]
  NoteFn -->|"Optional"| Bedrock["Amazon Bedrock"]
  UI -->|"POST /api/export"| ExportFn["Placards Lambda"]
  ExportFn --> S3[("Amazon S3 Presigned")]
  UI -->|"POST /api/solve or /api/shockwave"| StartFn["StartSolve Lambda"]
  StartFn -->|"Standard Workflow"| SFN["AWS Step Functions"]
  SFN -->|"Parallel Map (6 Seeds)"| Workers["6× Annealing Lambdas"]
  Workers --> Reducer["Reducer & Diff Lambda"]
  Reducer --> DDB
  Reducer --> CW["CloudWatch Dashboard"]
  Reducer --> SNS["Amazon SNS Alerts"]
```

---

## Run Locally

### 1. Run Solver & Lambda Unit Tests
```bash
python -m unittest discover -s backend/tests -v
```

### 2. Start Local API Bridge (Port 8000)
```bash
python backend/local_server.py
```

### 3. Start Frontend Studio (Port 3000)
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000` (studio), `http://localhost:3000/method/` (math & AWS), and `http://localhost:3000/cards/` (printable table cards).

---

## Deploy to AWS via CloudShell (One Command)

In **AWS CloudShell**:
```bash
git clone https://github.com/Jeffreyryan2005/Baithak.git
cd Baithak
chmod +x scripts/deploy_cloudshell.sh
ALERT_EMAIL="your-email@example.com" ./scripts/deploy_cloudshell.sh
```
The script builds and deploys [infra/template.yaml](infra/template.yaml), syncs the static frontend to S3 with the live API Gateway URL injected, invalidates CloudFront, and prints your **CloudFront HTTPS URL**, **API Gateway URL**, **Step Functions ARN**, and **CloudWatch Dashboard**.

---

## Team & Tooling Disclosure
See [CONTRIBUTIONS.md](CONTRIBUTIONS.md) and [docs/submission-writeup.md](docs/submission-writeup.md) for team responsibilities and Winter Hacks Rule 03 AI tooling disclosure.
