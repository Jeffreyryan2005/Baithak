"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FloorplanCanvas } from "../components/FloorplanCanvas";
import { Navbar } from "../components/Navbar";
import {
  buildPrintablePlacardsHtml,
  exportPlacardsToS3,
  fetchInitialState,
  parseWhatsappNote,
  recomputeComfort,
  runSolve,
} from "../lib/api";
import {
  BaithakState,
  Guest,
  SeatMove,
  SolverMetrics,
  VenueLayout,
  WorkerRun,
} from "../lib/types";

function localPointComfort(
  x: number,
  y: number,
  venue: VenueLayout
): number {
  let warmth = 0;
  for (const h of venue.heaters) {
    const dist = Math.hypot(x - h.x, y - h.y);
    warmth += (h.intensity * 0.55) / (1 + Math.pow(dist / Math.max(h.radius, 1), 2));
  }
  let chill = 0;
  for (const d of venue.doors) {
    const vx = x - d.x;
    const vy = y - d.y;
    const dist = Math.hypot(vx, vy);
    if (dist < 1e-6) {
      chill += 0.65;
      continue;
    }
    if (dist > d.reach) continue;
    const dot = (vx / dist) * d.dx + (vy / dist) * d.dy;
    if (dot > d.width_cos) {
      const cone = (dot - d.width_cos) / Math.max(1 - d.width_cos, 1e-6);
      const distFactor = 1 - dist / d.reach;
      chill += 0.65 * cone * Math.pow(distFactor, 1.35);
    }
  }
  return Math.max(0, Math.min(1, Number((0.45 + warmth - chill).toFixed(4))));
}

function computeLocalComfortMap(venue: VenueLayout): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of venue.tables) {
    out[t.id] = localPointComfort(t.x, t.y, venue);
  }
  return out;
}

export default function StudioPage() {
  const [state, setState] = useState<BaithakState | null>(null);
  const [baselineSnapshot, setBaselineSnapshot] = useState<{
    guests: Guest[];
    assignments: Record<string, string>;
    exclusions: [string, string][];
    metrics: SolverMetrics;
  } | null>(null);

  const [selectedTableId, setSelectedTableId] = useState<string | null>("T-01");
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>("G-001");
  const [activeTab, setActiveTab] = useState<"inspect" | "diff" | "aws">("inspect");
  const [searchQuery, setSearchQuery] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [shockwaveApplied, setShockwaveApplied] = useState(false);

  const loadInitial = useCallback(async () => {
    setBusy("Loading Mehta–Kapoor reception…");
    try {
      const data = await fetchInitialState();
      setState(data);
      setBaselineSnapshot({
        guests: data.guests,
        assignments: data.assignments,
        exclusions: data.exclusions,
        metrics: data.metrics,
      });
      setShockwaveApplied(data.guests.length > 388);
      setStatusBanner(null);
    } catch (err) {
      setStatusBanner(
        err instanceof Error
          ? `Backend not reachable (${err.message}). Start python backend/local_server.py.`
          : "Failed to load initial state."
      );
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  const guestById = useMemo(() => {
    const m = new Map<string, Guest>();
    if (!state) return m;
    for (const g of state.guests) m.set(g.id, g);
    return m;
  }, [state]);

  const selectedTable = useMemo(() => {
    if (!state || !selectedTableId) return null;
    return state.venue.tables.find((t) => t.id === selectedTableId) || null;
  }, [state, selectedTableId]);

  const tableGuests = useMemo(() => {
    if (!state || !selectedTableId) return [];
    return state.guests.filter((g) => state.assignments[g.id] === selectedTableId);
  }, [state, selectedTableId]);

  const filteredGuests = useMemo(() => {
    if (!state) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return state.guests.slice(0, 14);
    }
    return state.guests
      .filter(
        (g) =>
          g.name.toLowerCase().includes(q) ||
          g.family_id.toLowerCase().includes(q) ||
          (state.assignments[g.id] || "").toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [state, searchQuery]);

  async function handleFullResolve() {
    if (!state) return;
    setBusy("Running 6× parallel annealing workers…");
    try {
      const res = await runSolve({
        venue: state.venue,
        guests: state.guests,
        exclusions: state.exclusions,
        baseline_assignments: null,
      });
      setState((prev) =>
        prev
          ? {
              ...prev,
              assignments: res.assignments,
              table_comfort: res.table_comfort,
              metrics: res.metrics,
              moves: res.moves,
              worker_runs: res.worker_runs,
              execution_mode: res.execution_mode,
              execution_arn: res.execution_arn,
              saved_plan_id: res.saved_plan_id,
              cloudwatch_logged: res.cloudwatch_logged,
              sns_message_id: res.sns_message_id,
            }
          : prev
      );
      setStatusBanner(
        `Solved ${res.metrics.seated_guests} seats in ${res.metrics.duration_ms}ms (${res.execution_mode}).`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Solve failed");
    } finally {
      setBusy(null);
    }
  }

  async function handleKanpurShockwave() {
    if (!state || shockwaveApplied) return;
    setBusy("Adding 12 Kanpur guests · minimal-diff re-solving…");
    try {
      const nextGuests = [...state.guests, ...state.shockwave_guests];
      // Also add a live family twist: Tauji Kailash Gupta ≠ Rameshwar Uncle
      const nextExclusions: [string, string][] = [...state.exclusions];
      if (state.shockwave_guests[0]) {
        nextExclusions.push(["G-007", state.shockwave_guests[0].id]);
      }

      const res = await runSolve({
        venue: state.venue,
        guests: nextGuests,
        exclusions: nextExclusions,
        baseline_assignments: state.assignments,
      });

      setState((prev) =>
        prev
          ? {
              ...prev,
              guests: nextGuests,
              exclusions: nextExclusions,
              assignments: res.assignments,
              table_comfort: res.table_comfort,
              metrics: res.metrics,
              moves: res.moves,
              worker_runs: res.worker_runs,
              execution_mode: res.execution_mode,
              execution_arn: res.execution_arn,
              saved_plan_id: res.saved_plan_id,
              cloudwatch_logged: res.cloudwatch_logged,
              sns_message_id: res.sns_message_id,
            }
          : prev
      );
      setShockwaveApplied(true);
      setActiveTab("diff");
      if (state.shockwave_guests[0]) {
        const taujiId = state.shockwave_guests[0].id;
        setSelectedGuestId(taujiId);
        setSelectedTableId(res.assignments[taujiId] || null);
      }
      setStatusBanner(
        `Shockwave absorbed: 12 new guests seated with only ${res.metrics.moves_from_baseline} existing guest move(s).`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Shockwave failed");
    } finally {
      setBusy(null);
    }
  }

  function handleResetBaseline() {
    if (!baselineSnapshot) return;
    setState((prev) =>
      prev
        ? {
            ...prev,
            guests: baselineSnapshot.guests,
            assignments: baselineSnapshot.assignments,
            exclusions: baselineSnapshot.exclusions,
            metrics: baselineSnapshot.metrics,
            moves: [],
          }
        : prev
    );
    setShockwaveApplied(false);
    setActiveTab("inspect");
    setStatusBanner("Restored 388-guest baseline snapshot.");
  }

  async function handleMoveHeater(
    heaterId: string,
    x: number,
    y: number,
    commit: boolean
  ) {
    if (!state) return;
    const nextVenue: VenueLayout = {
      ...state.venue,
      heaters: state.venue.heaters.map((h) =>
        h.id === heaterId ? { ...h, x: Math.round(x), y: Math.round(y) } : h
      ),
    };
    const instantComfort = computeLocalComfortMap(nextVenue);
    setState((prev) =>
      prev ? { ...prev, venue: nextVenue, table_comfort: instantComfort } : prev
    );
    if (commit) {
      try {
        const res = await recomputeComfort(nextVenue);
        setState((prev) =>
          prev ? { ...prev, table_comfort: res.table_comfort } : prev
        );
      } catch {
        // local preview already updated
      }
    }
  }

  async function handleMoveDoor(
    doorId: string,
    x: number,
    y: number,
    commit: boolean
  ) {
    if (!state) return;
    const nextVenue: VenueLayout = {
      ...state.venue,
      doors: state.venue.doors.map((d) =>
        d.id === doorId ? { ...d, x: Math.round(x), y: Math.round(y) } : d
      ),
    };
    const instantComfort = computeLocalComfortMap(nextVenue);
    setState((prev) =>
      prev ? { ...prev, venue: nextVenue, table_comfort: instantComfort } : prev
    );
    if (commit) {
      try {
        const res = await recomputeComfort(nextVenue);
        setState((prev) =>
          prev ? { ...prev, table_comfort: res.table_comfort } : prev
        );
      } catch {
        // local preview already updated
      }
    }
  }

  async function handleApplyWhatsappNote(e: React.FormEvent) {
    e.preventDefault();
    if (!state || !noteInput.trim()) return;
    setBusy("Parsing family constraint note…");
    try {
      const parsed = await parseWhatsappNote(noteInput, state.guests);
      let nextGuests = [...state.guests];
      const nextExclusions = [...state.exclusions];

      for (const pair of parsed.exclusions) {
        const exists = nextExclusions.some(
          ([a, b]) => (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0])
        );
        if (!exists) nextExclusions.push(pair);
      }

      if (parsed.updated_flags.length > 0) {
        const flagMap = new Map(parsed.updated_flags.map((f) => [f.guest_id, f]));
        nextGuests = nextGuests.map((g) => {
          const upd = flagMap.get(g.id);
          return upd
            ? {
                ...g,
                needs_warmth: upd.needs_warmth,
                wheelchair: upd.wheelchair,
              }
            : g;
        });
      }

      for (const ng of parsed.new_guests) {
        const newId = `G-${nextGuests.length + 1}`;
        nextGuests.push({
          id: newId,
          name: ng.name,
          family_id: ng.family_id || "FAM-WHATSAPP-NOTE",
          age: ng.age,
          needs_warmth: ng.needs_warmth,
          wheelchair: ng.wheelchair,
          vip: false,
          rsvp_wave: 1,
        });
      }

      if (
        parsed.exclusions.length > 0 ||
        parsed.updated_flags.length > 0 ||
        parsed.new_guests.length > 0
      ) {
        const res = await runSolve({
          venue: state.venue,
          guests: nextGuests,
          exclusions: nextExclusions,
          baseline_assignments: state.assignments,
        });
        setState((prev) =>
          prev
            ? {
                ...prev,
                guests: nextGuests,
                exclusions: nextExclusions,
                assignments: res.assignments,
                table_comfort: res.table_comfort,
                metrics: res.metrics,
                moves: res.moves,
                worker_runs: res.worker_runs,
                execution_mode: res.execution_mode,
              }
            : prev
        );
        setNoteInput("");
        setStatusBanner(
          `${parsed.summary} Re-solved with ${res.metrics.moves_from_baseline} move(s).`
        );
      } else {
        setStatusBanner(parsed.summary);
      }
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Failed to parse note");
    } finally {
      setBusy(null);
    }
  }

  async function handleExportS3() {
    if (!state) return;
    setBusy("Exporting printable table cards…");
    try {
      const html = buildPrintablePlacardsHtml(
        state.venue,
        state.guests,
        state.assignments,
        state.table_comfort
      );
      const res = await exportPlacardsToS3(html);
      if (res.download_url) {
        window.open(res.download_url, "_blank", "noopener,noreferrer");
        setStatusBanner(`Exported printable cards to S3 (${res.s3_key}).`);
      } else {
        const blob = new Blob([html], { type: "text/html" });
        const url = URL.createObjectURL(blob);
        window.open(url, "_blank", "noopener,noreferrer");
        setStatusBanner("Opened printable table cards preview.");
      }
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  const totalCapacity = useMemo(() => {
    if (!state) return 416;
    return state.venue.tables.reduce((acc, t) => acc + t.capacity, 0);
  }, [state]);

  const elderColdWarningsLive = useMemo(() => {
    if (!state) return 0;
    let count = 0;
    for (const g of state.guests) {
      if (!g.needs_warmth) continue;
      const tid = state.assignments[g.id];
      if (tid && (state.table_comfort[tid] ?? 0.5) < 0.55) {
        count += 1;
      }
    }
    return count;
  }, [state]);

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar executionMode={state?.execution_mode} />

      <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-4 sm:px-6">
        {/* Editorial Title + Action Bar */}
        <div className="mb-4 flex flex-col gap-3 border-b border-[#D9D0C1] pb-3.5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#57534E]">
              Event 03 · Winter Reception · Dec 20 · Shamiana Hall
            </p>
            <h1 className="font-serif text-3xl leading-tight text-[#1C1917] sm:text-4xl">
              Mehta–Kapoor Winter Reception
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busy) || !state}
              onClick={handleFullResolve}
              className="rounded border border-[#1C1917] bg-[#1C1917] px-3.5 py-2 text-xs font-semibold text-[#FAF7F2] transition hover:bg-[#332E2A] disabled:opacity-50"
            >
              Re-Solve (6× Parallel)
            </button>

            {!shockwaveApplied ? (
              <button
                type="button"
                disabled={Boolean(busy) || !state}
                onClick={handleKanpurShockwave}
                className="rounded border border-[#C84B31] bg-[#C84B31] px-3.5 py-2 text-xs font-semibold text-[#FAF7F2] transition hover:bg-[#A93C24] disabled:opacity-50"
              >
                +12 Kanpur Surprise RSVP
              </button>
            ) : (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={handleResetBaseline}
                className="rounded border border-[#1C1917]/30 bg-[#F3EDE2] px-3.5 py-2 text-xs font-semibold text-[#1C1917] transition hover:bg-[#E7DFD0]"
              >
                Reset 388 Baseline
              </button>
            )}

            <button
              type="button"
              disabled={Boolean(busy) || !state}
              onClick={handleExportS3}
              className="rounded border border-[#D9D0C1] bg-[#FFFDF9] px-3.5 py-2 text-xs font-medium text-[#1C1917] transition hover:border-[#1C1917]"
            >
              Export Placards
            </button>
          </div>
        </div>

        {/* Monospace Telemetry Strip */}
        <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded border border-[#D9D0C1] bg-[#FFFDF9] px-3.5 py-2.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#57534E]">
              Seated Guests
            </div>
            <div className="mt-0.5 font-mono text-xl font-semibold text-[#1C1917]">
              {state ? `${state.metrics.seated_guests} / ${totalCapacity}` : "—"}
            </div>
          </div>

          <div className="rounded border border-[#D9D0C1] bg-[#FFFDF9] px-3.5 py-2.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#57534E]">
              Hard Conflicts / Wheel
            </div>
            <div
              className={`mt-0.5 font-mono text-xl font-semibold ${
                state &&
                (state.metrics.hard_conflicts > 0 ||
                  state.metrics.wheelchair_violations > 0)
                  ? "text-[#C84B31]"
                  : "text-[#2D6A4F]"
              }`}
            >
              {state
                ? `${state.metrics.hard_conflicts} / ${state.metrics.wheelchair_violations}`
                : "—"}
            </div>
          </div>

          <div className="rounded border border-[#D9D0C1] bg-[#FFFDF9] px-3.5 py-2.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#57534E]">
              Elder Comfort · Cold Alerts
            </div>
            <div
              className={`mt-0.5 font-mono text-xl font-semibold ${
                elderColdWarningsLive > 0 ? "text-[#C84B31]" : "text-[#D97706]"
              }`}
            >
              {state
                ? `${Math.round(state.metrics.avg_elder_comfort * 100)}% · ${elderColdWarningsLive}`
                : "—"}
            </div>
          </div>

          <div className="rounded border border-[#D9D0C1] bg-[#FFFDF9] px-3.5 py-2.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#57534E]">
              Solve Latency · Moves
            </div>
            <div className="mt-0.5 font-mono text-xl font-semibold text-[#1C1917]">
              {state
                ? `${state.metrics.duration_ms}ms · ${state.metrics.moves_from_baseline}`
                : "—"}
            </div>
          </div>
        </div>

        {(busy || statusBanner) && (
          <div className="mb-3.5 flex items-center justify-between rounded border border-[#D9D0C1] bg-[#F3EDE2] px-3.5 py-2 font-mono text-xs text-[#1C1917]">
            <span>{busy || statusBanner}</span>
            {!busy && (
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                className="text-[#57534E] hover:text-[#1C1917]"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {/* Main Workspace: Canvas + Side Inspector */}
        {state ? (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-8">
              <FloorplanCanvas
                venue={state.venue}
                guests={state.guests}
                assignments={state.assignments}
                tableComfort={state.table_comfort}
                exclusions={state.exclusions}
                moves={state.moves}
                selectedTableId={selectedTableId}
                selectedGuestId={selectedGuestId}
                onSelectTable={(tid) => {
                  setSelectedTableId(tid);
                  setSelectedGuestId(null);
                }}
                onMoveHeater={handleMoveHeater}
                onMoveDoor={handleMoveDoor}
              />
            </div>

            <aside className="flex flex-col gap-3 xl:col-span-4">
              {/* Quiet Family Note Constraint Box */}
              <form
                onSubmit={handleApplyWhatsappNote}
                className="rounded border border-[#D9D0C1] bg-[#FFFDF9] p-3"
              >
                <label className="block font-mono text-[10px] uppercase tracking-wider text-[#57534E]">
                  Paste Family WhatsApp Note (Hinglish / English)
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder='e.g. "Keep Brijmohan Chacha and Mahesh Mama apart"'
                    className="w-full rounded border border-[#D9D0C1] bg-[#FAF7F2] px-2.5 py-1.5 text-xs text-[#1C1917] placeholder:text-[#8C8479] focus:border-[#1C1917] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={Boolean(busy) || !noteInput.trim()}
                    className="shrink-0 rounded border border-[#1C1917] bg-[#F3EDE2] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#1C1917] hover:bg-[#1C1917] hover:text-[#FAF7F2] disabled:opacity-50"
                  >
                    Apply
                  </button>
                </div>
              </form>

              {/* Inspector Tabs */}
              <div className="flex-1 rounded border border-[#D9D0C1] bg-[#FFFDF9] flex flex-col overflow-hidden">
                <div className="grid grid-cols-3 border-b border-[#E4DCCE] bg-[#F3EDE2]">
                  {(
                    [
                      { id: "inspect", label: "Table & Guests" },
                      {
                        id: "diff",
                        label: `Diff Log (${state.moves.length})`,
                      },
                      { id: "aws", label: "AWS Trace" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveTab(t.id)}
                      className={`py-2 text-xs font-medium transition ${
                        activeTab === t.id
                          ? "bg-[#FFFDF9] text-[#1C1917] border-b-2 border-[#1C1917]"
                          : "text-[#57534E] hover:text-[#1C1917]"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {activeTab === "inspect" && (
                  <div className="p-3.5 space-y-3.5 overflow-y-auto max-h-[580px]">
                    {/* Selected Table Detail */}
                    {selectedTable && (
                      <div className="rounded border border-[#E4DCCE] bg-[#FAF7F2] p-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="font-mono text-[10px] uppercase tracking-wider text-[#57534E]">
                              {selectedTable.zone}
                              {selectedTable.accessible ? " · Wheelchair Access" : ""}
                            </div>
                            <h2 className="font-serif text-xl text-[#1C1917]">
                              Table {selectedTable.label}
                            </h2>
                          </div>
                          <div className="text-right font-mono text-xs">
                            <div className="text-[#D97706] font-semibold">
                              {Math.round(
                                (state.table_comfort[selectedTable.id] ?? 0.5) * 100
                              )}
                              % Warmth
                            </div>
                            <div className="text-[#57534E]">
                              {tableGuests.length}/{selectedTable.capacity} seats
                            </div>
                          </div>
                        </div>

                        <ul className="mt-2.5 divide-y divide-[#E4DCCE] text-xs">
                          {tableGuests.map((g) => (
                            <li
                              key={g.id}
                              onClick={() => setSelectedGuestId(g.id)}
                              className={`flex cursor-pointer items-center justify-between py-1.5 px-1 rounded ${
                                selectedGuestId === g.id ? "bg-[#F3EDE2]" : ""
                              }`}
                            >
                              <span className="font-medium text-[#1C1917]">
                                {g.name}
                              </span>
                              <span className="flex items-center gap-1 font-mono text-[10px]">
                                {g.rsvp_wave === 1 && (
                                  <span className="rounded bg-[#C84B31]/15 px-1.5 py-0.5 text-[#C84B31]">
                                    LATE
                                  </span>
                                )}
                                {g.wheelchair && (
                                  <span className="rounded bg-[#2D6A4F]/15 px-1.5 py-0.5 text-[#2D6A4F]">
                                    WHEEL
                                  </span>
                                )}
                                {g.needs_warmth && (
                                  <span className="rounded bg-[#D97706]/15 px-1.5 py-0.5 text-[#B45309]">
                                    WARM
                                  </span>
                                )}
                                <span className="text-[#57534E]">Age {g.age}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Quick Guest Search */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-[#57534E]">
                          Find Guest ({state.guests.length})
                        </span>
                        <div className="flex gap-1">
                          {["G-001", "G-005", "G-007"].map((gid) => {
                            const g = guestById.get(gid);
                            if (!g) return null;
                            return (
                              <button
                                key={gid}
                                type="button"
                                onClick={() => {
                                  setSelectedGuestId(gid);
                                  setSelectedTableId(state.assignments[gid] || null);
                                }}
                                className="rounded border border-[#D9D0C1] bg-[#FAF7F2] px-1.5 py-0.5 font-mono text-[10px] text-[#57534E] hover:border-[#1C1917] hover:text-[#1C1917]"
                              >
                                {g.name.split(" ")[0]}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search Dadaji, Sharma, T04…"
                        className="w-full rounded border border-[#D9D0C1] bg-[#FAF7F2] px-2.5 py-1.5 text-xs focus:border-[#1C1917] focus:outline-none"
                      />
                      <div className="mt-2 divide-y divide-[#EFE8DC] text-xs">
                        {filteredGuests.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => {
                              setSelectedGuestId(g.id);
                              setSelectedTableId(state.assignments[g.id] || null);
                            }}
                            className="flex w-full items-center justify-between py-1.5 text-left hover:bg-[#FAF7F2] px-1 rounded"
                          >
                            <span className="truncate font-medium text-[#1C1917]">
                              {g.name}
                            </span>
                            <span className="font-mono text-[11px] text-[#57534E]">
                              {state.assignments[g.id]}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Active Exclusion Rules */}
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-wider text-[#57534E] mb-1.5">
                        Keep-Apart Exclusions ({state.exclusions.length})
                      </div>
                      <div className="space-y-1 text-xs">
                        {state.exclusions.map(([a, b]) => {
                          const ga = guestById.get(a);
                          const gb = guestById.get(b);
                          return (
                            <div
                              key={`${a}-${b}`}
                              className="flex items-center justify-between rounded border border-[#E4DCCE] bg-[#FAF7F2] px-2.5 py-1.5"
                            >
                              <span className="truncate text-[#1C1917]">
                                {ga?.name || a} <span className="text-[#C84B31]">≠</span>{" "}
                                {gb?.name || b}
                              </span>
                              <span className="ml-2 shrink-0 font-mono text-[10px] text-[#57534E]">
                                {state.assignments[a]} / {state.assignments[b]}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === "diff" && (
                  <div className="p-3.5 space-y-2.5 overflow-y-auto max-h-[580px]">
                    {state.moves.length === 0 ? (
                      <p className="text-xs text-[#57534E] leading-relaxed">
                        No shockwave diff yet. Click{" "}
                        <strong className="text-[#C84B31]">
                          +12 Kanpur Surprise RSVP
                        </strong>{" "}
                        above to run the Minimal-Perturbation Re-Solver and inspect
                        how few confirmed guests have to move.
                      </p>
                    ) : (
                      <>
                        <div className="rounded border border-[#C84B31]/30 bg-[#C84B31]/8 px-3 py-2 text-xs text-[#1C1917]">
                          <strong>{state.metrics.moves_from_baseline}</strong>{" "}
                          existing guest(s) moved to absorb{" "}
                          <strong>
                            {state.moves.filter((m) => !m.from_table_id).length}
                          </strong>{" "}
                          surprise Kanpur arrivals with{" "}
                          <strong>{state.metrics.hard_conflicts}</strong> conflicts.
                        </div>
                        <ul className="divide-y divide-[#EFE8DC] text-xs">
                          {state.moves.map((m: SeatMove) => (
                            <li
                              key={m.guest_id}
                              onClick={() => {
                                setSelectedGuestId(m.guest_id);
                                setSelectedTableId(m.to_table_id);
                              }}
                              className="cursor-pointer py-2 px-1 hover:bg-[#FAF7F2] rounded"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-medium text-[#1C1917]">
                                  {m.guest_name}
                                </span>
                                <span className="font-mono text-[11px] font-semibold">
                                  {m.from_table_id || "NEW"} →{" "}
                                  <span className="text-[#C84B31]">{m.to_table_id}</span>
                                </span>
                              </div>
                              <div className="text-[11px] text-[#57534E]">{m.reason}</div>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                )}

                {activeTab === "aws" && (
                  <div className="p-3.5 space-y-3 overflow-y-auto max-h-[580px]">
                    <div className="rounded border border-[#E4DCCE] bg-[#FAF7F2] p-2.5 font-mono text-[11px]">
                      <div className="text-[#57534E]">EXECUTION MODE</div>
                      <div className="font-semibold text-[#1C1917]">
                        {state.execution_mode}
                      </div>
                      {state.execution_arn && (
                        <div className="mt-1.5 break-all text-[10px] text-[#2D6A4F]">
                          ARN: {state.execution_arn}
                        </div>
                      )}
                      {state.saved_plan_id && (
                        <div className="mt-1 text-[10px] text-[#57534E]">
                          DynamoDB Snapshot: {state.saved_plan_id}
                        </div>
                      )}
                      {state.cloudwatch_logged && (
                        <div className="mt-1 text-[10px] text-[#2D6A4F]">
                          CloudWatch Metrics: Published (Baithak/Solver)
                        </div>
                      )}
                      {state.sns_message_id && (
                        <div className="mt-1 text-[10px] text-[#D97706]">
                          SNS Captain Alert Sent: {state.sns_message_id}
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-wider text-[#57534E] mb-1.5">
                        6× Parallel Annealing Workers
                      </div>
                      {!state.worker_runs || state.worker_runs.length === 0 ? (
                        <p className="text-xs text-[#57534E]">
                          Click <strong>Re-Solve (6× Parallel)</strong> or trigger the{" "}
                          <strong>Kanpur Shockwave</strong> to view worker seed
                          telemetry.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {state.worker_runs.map((w: WorkerRun) => {
                            const isWinner = w.seed === state.metrics.seed;
                            return (
                              <div
                                key={w.seed}
                                className={`flex items-center justify-between rounded border px-2.5 py-1.5 font-mono text-[11px] ${
                                  isWinner
                                    ? "border-[#2D6A4F] bg-[#2D6A4F]/10 text-[#1C1917]"
                                    : "border-[#E4DCCE] bg-[#FAF7F2] text-[#57534E]"
                                }`}
                              >
                                <span>
                                  Seed {w.seed} {isWinner ? "★ WINNER" : ""}
                                </span>
                                <span>
                                  E={w.energy} · {w.duration_ms}ms
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </div>
        ) : (
          <div className="rounded border border-[#D9D0C1] bg-[#FFFDF9] p-12 text-center font-mono text-xs text-[#57534E]">
            {statusBanner || "Initializing Shamiana Floorplan…"}
          </div>
        )}
      </main>
    </div>
  );
}
