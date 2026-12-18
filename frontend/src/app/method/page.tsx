"use client";

import Link from "next/link";
import { Navbar } from "../../components/Navbar";

export default function MethodPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="mx-auto w-full max-w-[1040px] flex-1 px-4 py-8 sm:px-6 space-y-8">
        <header className="border-b border-[#D9D0C1] pb-5">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#57534E]">
            Mathematical Formulation &amp; AWS Architecture
          </p>
          <h1 className="mt-1 font-serif text-4xl text-[#1C1917]">
            How Baithak Solves 400 Winter Wedding Seats
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-[#57534E] leading-relaxed">
            Code decides every seat deterministically—no LLM guessing. Six parallel
            Python Simulated Annealing workers run inside AWS Step Functions,
            evaluating winter thermal physics, wheelchair clearance, rival
            exclusions, and minimal-perturbation diffs.
          </p>
        </header>

        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded border border-[#D9D0C1] bg-[#FFFDF9] p-5">
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#D97706]">
              01 · Winter Thermal Physics
            </div>
            <h2 className="mt-1 font-serif text-2xl text-[#1C1917]">
              Radiant Heaters vs. Doorway Draught Cones
            </h2>
            <p className="mt-2 text-xs text-[#57534E] leading-relaxed">
              Every table coordinate (x, y) computes net thermal comfort in [0, 1]
              from ambient night baseline (0.45) plus inverse-square warmth from
              brass sigris/heaters minus directional chill cones sweeping inward
              from open venue doors:
            </p>
            <pre className="mt-3 overflow-x-auto rounded border border-[#E4DCCE] bg-[#FAF7F2] p-3 font-mono text-[11px] text-[#1C1917]">
{`comfort(x, y) = clamp(
  0.45
  + Σ I_h * 0.55 / (1 + (dist_h / R_h)^2)
  - Σ 0.65 * cone_align(dx, dy) * (1 - dist_d / reach)^1.35,
  0.0, 1.0
)`}
            </pre>
          </div>

          <div className="rounded border border-[#D9D0C1] bg-[#FFFDF9] p-5">
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#C84B31]">
              02 · Minimal-Perturbation Re-Solver
            </div>
            <h2 className="mt-1 font-serif text-2xl text-[#1C1917]">
              Handling 12 Surprise Guests Without Chaos
            </h2>
            <p className="mt-2 text-xs text-[#57534E] leading-relaxed">
              When late RSVPs arrive after cards are printed, re-running a fresh
              solver scrambles everyone. Baithak adds a displacement penalty{" "}
              <code className="font-mono">w_move = 38.0</code> whenever an existing
              guest leaves their baseline table, followed by a deterministic
              wheelchair-accessibility repair pass:
            </p>
            <pre className="mt-3 overflow-x-auto rounded border border-[#E4DCCE] bg-[#FAF7F2] p-3 font-mono text-[11px] text-[#1C1917]">
{`Energy(plan) =
  800 * wheelchair_violations
+ 500 * same_table_rival_conflicts
+  95 * adjacent_table_rival_conflicts
+  14 * cold_elder_discomfort
+   4 * family_cluster_splits
+  38 * existing_guests_displaced`}
            </pre>
          </div>
        </section>

        <section className="rounded border border-[#D9D0C1] bg-[#FFFDF9] p-5">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#2D6A4F]">
            03 · AWS Cloud Architecture (ap-southeast-2)
          </div>
          <h2 className="mt-1 font-serif text-2xl text-[#1C1917]">
            Step Functions Parallel Map + DynamoDB Snapshots
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3 text-xs">
            <div className="rounded border border-[#E4DCCE] bg-[#FAF7F2] p-3.5">
              <div className="font-mono font-semibold text-[#1C1917]">
                1. CloudFront + S3 + API Gateway
              </div>
              <p className="mt-1 text-[#57534E]">
                Static Next.js CAD frontend served globally over HTTPS, talking to
                Amazon API Gateway HTTP API endpoints.
              </p>
            </div>
            <div className="rounded border border-[#E4DCCE] bg-[#FAF7F2] p-3.5">
              <div className="font-mono font-semibold text-[#1C1917]">
                2. Step Functions (6× Map Workers)
              </div>
              <p className="mt-1 text-[#57534E]">
                Spawns 6 concurrent Python 3.13 Lambda annealing workers with seeds
                [7, 13, 29, 42, 73, 101] and picks the global minimum energy plan.
              </p>
            </div>
            <div className="rounded border border-[#E4DCCE] bg-[#FAF7F2] p-3.5">
              <div className="font-mono font-semibold text-[#1C1917]">
                3. DynamoDB + S3 Exports
              </div>
              <p className="mt-1 text-[#57534E]">
                Single-table DynamoDB stores versioned seating plans and diffs;
                S3 stores printable HTML/SVG table placards via presigned URLs.
              </p>
            </div>
          </div>

          <div className="mt-5">
            <Link
              href="/"
              className="inline-block rounded border border-[#1C1917] bg-[#1C1917] px-4 py-2 text-xs font-semibold text-[#FAF7F2]"
            >
              Back to Live Floorplan Studio
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
