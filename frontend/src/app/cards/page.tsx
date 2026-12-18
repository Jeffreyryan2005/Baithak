"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Navbar } from "../../components/Navbar";
import {
  buildPrintablePlacardsHtml,
  exportPlacardsToS3,
  fetchInitialState,
} from "../../lib/api";
import { BaithakState, Guest } from "../../lib/types";

export default function CardsPage() {
  const [state, setState] = useState<BaithakState | null>(null);
  const [query, setQuery] = useState("");
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  useEffect(() => {
    fetchInitialState()
      .then(setState)
      .catch(() => {});
  }, []);

  const guestsByTable = useMemo(() => {
    const m = new Map<string, Guest[]>();
    if (!state) return m;
    for (const g of state.guests) {
      const tid = state.assignments[g.id];
      if (!tid) continue;
      const arr = m.get(tid) || [];
      arr.push(g);
      m.set(tid, arr);
    }
    return m;
  }, [state]);

  const filteredTables = useMemo(() => {
    if (!state) return [];
    const q = query.trim().toLowerCase();
    if (!q) return state.venue.tables;
    return state.venue.tables.filter((t) => {
      if (t.label.toLowerCase().includes(q) || t.zone.toLowerCase().includes(q)) {
        return true;
      }
      const seated = guestsByTable.get(t.id) || [];
      return seated.some((g) => g.name.toLowerCase().includes(q));
    });
  }, [state, query, guestsByTable]);

  async function handleS3Export() {
    if (!state) return;
    const html = buildPrintablePlacardsHtml(
      state.venue,
      state.guests,
      state.assignments,
      state.table_comfort
    );
    try {
      const res = await exportPlacardsToS3(html);
      if (res.download_url) {
        window.open(res.download_url, "_blank", "noopener,noreferrer");
        setExportMsg(`Uploaded to S3: ${res.s3_key}`);
      } else {
        window.print();
      }
    } catch {
      window.print();
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar executionMode={state?.execution_mode} />
      <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-6 sm:px-6">
        <div className="no-print mb-5 flex flex-col gap-3 border-b border-[#D9D0C1] pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#57534E]">
              Guest Lookup &amp; Print Placards
            </p>
            <h1 className="font-serif text-3xl text-[#1C1917]">
              Table Directory (52 Tables)
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search guest or table (e.g. Dadaji, T04)…"
              className="w-64 sm:w-72 rounded border border-[#D9D0C1] bg-[#FFFDF9] px-3 py-1.5 text-xs focus:border-[#1C1917] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleS3Export}
              className="rounded border border-[#1C1917] bg-[#1C1917] px-3.5 py-1.5 text-xs font-semibold text-[#FAF7F2]"
            >
              Print / Export S3
            </button>
          </div>
        </div>

        {exportMsg && (
          <div className="no-print mb-4 rounded border border-[#2D6A4F]/40 bg-[#2D6A4F]/10 px-3 py-2 font-mono text-xs text-[#2D6A4F]">
            {exportMsg}
          </div>
        )}

        {!state ? (
          <div className="font-mono text-xs text-[#57534E]">
            Loading table cards…
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredTables.map((t) => {
              const seated = guestsByTable.get(t.id) || [];
              const comfort = Math.round((state.table_comfort[t.id] ?? 0.5) * 100);
              return (
                <section
                  key={t.id}
                  className="rounded border border-[#D9D0C1] bg-[#FFFDF9] p-4 break-inside-avoid"
                >
                  <header className="flex items-start justify-between border-b border-[#E4DCCE] pb-2 mb-2.5">
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-wider text-[#57534E]">
                        {t.zone}
                        {t.accessible ? " · W" : ""}
                      </div>
                      <h2 className="font-serif text-2xl text-[#1C1917]">
                        Table {t.label}
                      </h2>
                    </div>
                    <div className="text-right font-mono text-[11px] text-[#2D6A4F]">
                      <div>{comfort}% Warmth</div>
                      <div className="text-[#57534E]">
                        {seated.length}/{t.capacity}
                      </div>
                    </div>
                  </header>
                  <ul className="divide-y divide-[#EFE8DC] text-xs">
                    {seated.map((g) => (
                      <li
                        key={g.id}
                        className="flex items-center justify-between py-1"
                      >
                        <span className="text-[#1C1917]">{g.name}</span>
                        <span className="font-mono text-[10px] text-[#57534E]">
                          {g.wheelchair ? "WHEEL" : g.needs_warmth ? "WARM" : `A${g.age}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
