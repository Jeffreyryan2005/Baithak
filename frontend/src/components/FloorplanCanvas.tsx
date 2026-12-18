"use client";

import React, { useMemo, useRef, useState } from "react";
import { Guest, SeatMove, TableItem, VenueLayout } from "../lib/types";

interface FloorplanCanvasProps {
  venue: VenueLayout;
  guests: Guest[];
  assignments: Record<string, string>;
  tableComfort: Record<string, number>;
  exclusions: [string, string][];
  moves: SeatMove[];
  selectedTableId: string | null;
  selectedGuestId: string | null;
  onSelectTable: (tableId: string) => void;
  onMoveHeater: (heaterId: string, x: number, y: number, commit: boolean) => void;
  onMoveDoor: (doorId: string, x: number, y: number, commit: boolean) => void;
}

type DragTarget =
  | { kind: "heater"; id: string }
  | { kind: "door"; id: string }
  | null;

function comfortRingColor(score: number): string {
  if (score >= 0.72) return "#D97706"; // warm hearth
  if (score >= 0.54) return "#2D6A4F"; // balanced
  if (score >= 0.4) return "#78716C"; // cool
  return "#2563EB"; // cold draught zone
}

function draughtConePath(
  x: number,
  y: number,
  dx: number,
  dy: number,
  reach: number,
  widthCos: number
): string {
  const halfAngle = Math.acos(Math.max(-0.99, Math.min(0.99, widthCos)));
  const baseAngle = Math.atan2(dy, dx);
  const a1 = baseAngle - halfAngle;
  const a2 = baseAngle + halfAngle;
  const x1 = x + reach * Math.cos(a1);
  const y1 = y + reach * Math.sin(a1);
  const x2 = x + reach * Math.cos(a2);
  const y2 = y + reach * Math.sin(a2);
  return `M ${x} ${y} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${reach} ${reach} 0 0 1 ${x2.toFixed(
    1
  )} ${y2.toFixed(1)} Z`;
}

export function FloorplanCanvas({
  venue,
  guests,
  assignments,
  tableComfort,
  exclusions,
  moves,
  selectedTableId,
  selectedGuestId,
  onSelectTable,
  onMoveHeater,
  onMoveDoor,
}: FloorplanCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<DragTarget>(null);

  const tableById = useMemo(() => {
    const m = new Map<string, TableItem>();
    for (const t of venue.tables) m.set(t.id, t);
    return m;
  }, [venue.tables]);

  const guestById = useMemo(() => {
    const m = new Map<string, Guest>();
    for (const g of guests) m.set(g.id, g);
    return m;
  }, [guests]);

  const guestsByTable = useMemo(() => {
    const m = new Map<string, Guest[]>();
    for (const g of guests) {
      const tid = assignments[g.id];
      if (!tid) continue;
      const arr = m.get(tid) || [];
      arr.push(g);
      m.set(tid, arr);
    }
    return m;
  }, [guests, assignments]);

  const highlightedGuest = selectedGuestId ? guestById.get(selectedGuestId) : undefined;
  const activeTableId =
    selectedTableId || (highlightedGuest ? assignments[highlightedGuest.id] : null);

  // Conflict arcs: either all exclusions connected to selected table/guest, or any violated ones
  const conflictArcs = useMemo(() => {
    const arcs: Array<{ from: TableItem; to: TableItem; key: string; violated: boolean }> = [];
    for (const [a, b] of exclusions) {
      const taId = assignments[a];
      const tbId = assignments[b];
      if (!taId || !tbId) continue;
      const ta = tableById.get(taId);
      const tb = tableById.get(tbId);
      if (!ta || !tb) continue;

      const dist = Math.hypot(ta.x - tb.x, ta.y - tb.y);
      const violated = ta.id === tb.id || dist <= 165;
      const touchesSelection =
        activeTableId === ta.id ||
        activeTableId === tb.id ||
        selectedGuestId === a ||
        selectedGuestId === b;

      if (violated || touchesSelection) {
        arcs.push({ from: ta, to: tb, key: `${a}-${b}`, violated });
      }
    }
    return arcs;
  }, [exclusions, assignments, tableById, activeTableId, selectedGuestId]);

  const familyArcs = useMemo(() => {
    if (!highlightedGuest) return [];
    const originTid = assignments[highlightedGuest.id];
    const origin = originTid ? tableById.get(originTid) : undefined;
    if (!origin) return [];
    const seenTables = new Set<string>([origin.id]);
    const arcs: Array<{ from: TableItem; to: TableItem; key: string }> = [];
    for (const g of guests) {
      if (g.family_id !== highlightedGuest.family_id) continue;
      const tid = assignments[g.id];
      if (!tid || seenTables.has(tid)) continue;
      const target = tableById.get(tid);
      if (!target) continue;
      seenTables.add(tid);
      arcs.push({ from: origin, to: target, key: `fam-${origin.id}-${target.id}` });
    }
    return arcs;
  }, [highlightedGuest, guests, assignments, tableById]);

  const moveArcs = useMemo(() => {
    return moves
      .filter((m) => m.from_table_id && m.from_table_id !== m.to_table_id)
      .map((m) => {
        const from = tableById.get(m.from_table_id!);
        const to = tableById.get(m.to_table_id);
        if (!from || !to) return null;
        return { ...m, from, to };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [moves, tableById]);

  function clientToSvg(clientX: number, clientY: number): { x: number; y: number } {
    const svg = svgRef.current;
    if (!svg) return { x: 600, y: 410 };
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * venue.width;
    const y = ((clientY - rect.top) / rect.height) * venue.height;
    return {
      x: Math.max(35, Math.min(venue.width - 35, x)),
      y: Math.max(35, Math.min(venue.height - 35, y)),
    };
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!dragging) return;
    const { x, y } = clientToSvg(e.clientX, e.clientY);
    if (dragging.kind === "heater") {
      onMoveHeater(dragging.id, x, y, false);
    } else {
      onMoveDoor(dragging.id, x, y, false);
    }
  }

  function handlePointerUp(e: React.PointerEvent<SVGSVGElement>) {
    if (!dragging) return;
    const { x, y } = clientToSvg(e.clientX, e.clientY);
    if (dragging.kind === "heater") {
      onMoveHeater(dragging.id, x, y, true);
    } else {
      onMoveDoor(dragging.id, x, y, true);
    }
    setDragging(null);
  }

  return (
    <div className="relative overflow-hidden rounded border border-[#D9D0C1] bg-[#FAF7F2] shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4DCCE] bg-[#F3EDE2]/75 px-3.5 py-2 text-[11px] font-mono text-[#57534E]">
        <span>SHAMIANA FLOORPLAN · SCALE 1:100 · DRAG HEATERS OR DOORS TO TEST THERMAL SHIFT</span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1">
            <i className="inline-block h-2 w-2 rounded-full bg-[#D97706]" /> Elder / Warmth
          </span>
          <span className="flex items-center gap-1">
            <i className="inline-block h-2 w-2 rounded-full bg-[#2D6A4F]" /> Wheelchair
          </span>
          <span className="flex items-center gap-1">
            <i className="inline-block h-2 w-2 rounded-full bg-[#C84B31]" /> Late RSVP
          </span>
          <span className="flex items-center gap-1">
            <i className="inline-block h-2 w-2 rounded-full bg-[#2563EB]" /> Cold Draught
          </span>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${venue.width} ${venue.height}`}
        className="blueprint-grid block h-auto w-full select-none touch-none"
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        <defs>
          <radialGradient id="heaterGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#D97706" stopOpacity="0.30" />
            <stop offset="60%" stopColor="#D97706" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#D97706" stopOpacity="0.0" />
          </radialGradient>
          <linearGradient id="draughtFill" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2563EB" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.02" />
          </linearGradient>
          <marker
            id="moveArrow"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 8 5 L 0 9 z" fill="#C84B31" />
          </marker>
        </defs>

        {/* Outer architectural wall */}
        <rect
          x={24}
          y={24}
          width={venue.width - 48}
          height={venue.height - 48}
          fill="none"
          stroke="#1C1917"
          strokeWidth={2}
        />
        <rect
          x={30}
          y={30}
          width={venue.width - 60}
          height={venue.height - 60}
          fill="none"
          stroke="#C7BEB0"
          strokeWidth={0.75}
          strokeDasharray="4 4"
        />

        {/* Mandap & Hearth Stage */}
        <g>
          <rect
            x={520}
            y={42}
            width={160}
            height={110}
            rx={4}
            fill="#EFE7DA"
            stroke="#1C1917"
            strokeWidth={1.25}
          />
          <text
            x={600}
            y={92}
            textAnchor="middle"
            className="fill-[#1C1917] text-[14px]"
            style={{ fontFamily: "var(--font-serif)" }}
          >
            Mandap &amp; Vedi
          </text>
          <text
            x={600}
            y={112}
            textAnchor="middle"
            className="fill-[#57534E] text-[9px]"
            style={{ fontFamily: "var(--font-mono)" }}
          >
            WARM HEARTH STAGE
          </text>
          {/* Central Baraat / Wheelchair Procession Aisle */}
          <line
            x1={600}
            y1={156}
            x2={600}
            y2={420}
            stroke="#B7AD9E"
            strokeWidth={1.2}
            strokeDasharray="6 5"
          />
          <text
            x={600}
            y={290}
            textAnchor="middle"
            className="fill-[#78716C] text-[9px]"
            style={{ fontFamily: "var(--font-mono)" }}
          >
            ACCESSIBLE AISLE
          </text>
        </g>

        {/* Cold Winter Draught Cones */}
        {venue.doors.map((door) => (
          <g key={`cone-${door.id}`} pointerEvents="none">
            <path
              d={draughtConePath(
                door.x,
                door.y,
                door.dx,
                door.dy,
                door.reach,
                door.width_cos
              )}
              fill="url(#draughtFill)"
              stroke="#2563EB"
              strokeOpacity={0.32}
              strokeWidth={1}
              strokeDasharray="4 4"
            />
          </g>
        ))}

        {/* Radiant Heater Warmth Fields */}
        {venue.heaters.map((h) => (
          <g key={`glow-${h.id}`} pointerEvents="none">
            <circle cx={h.x} cy={h.y} r={h.radius * 1.1} fill="url(#heaterGlow)" />
            <circle
              cx={h.x}
              cy={h.y}
              r={h.radius * 0.72}
              fill="none"
              stroke="#D97706"
              strokeOpacity={0.28}
              strokeWidth={1}
              strokeDasharray="3 4"
            />
          </g>
        ))}

        {/* Tables + 8 Seat Pips */}
        {venue.tables.map((t) => {
          const comfort = tableComfort[t.id] ?? 0.5;
          const ringColor = comfortRingColor(comfort);
          const seated = guestsByTable.get(t.id) || [];
          const isSelected = activeTableId === t.id;
          const hasColdElder = seated.some((g) => g.needs_warmth) && comfort < 0.55;

          return (
            <g
              key={t.id}
              transform={`translate(${t.x}, ${t.y})`}
              className="cursor-pointer"
              onClick={() => onSelectTable(t.id)}
            >
              {/* Selection halo */}
              {isSelected && (
                <circle
                  cx={0}
                  cy={0}
                  r={37}
                  fill="none"
                  stroke="#1C1917"
                  strokeWidth={2}
                />
              )}
              {hasColdElder && (
                <circle
                  cx={0}
                  cy={0}
                  r={36}
                  fill="none"
                  stroke="#C84B31"
                  strokeWidth={2}
                  strokeDasharray="3 2"
                />
              )}

              {/* Table circle */}
              <circle
                cx={0}
                cy={0}
                r={21}
                fill={isSelected ? "#1C1917" : "#FFFDF9"}
                stroke={ringColor}
                strokeWidth={2.4}
              />

              {/* Accessible corner badge */}
              {t.accessible && (
                <g transform="translate(15, -20)">
                  <rect
                    x={-6}
                    y={-6}
                    width={12}
                    height={12}
                    rx={2}
                    fill="#2D6A4F"
                  />
                  <text
                    x={0}
                    y={3}
                    textAnchor="middle"
                    className="fill-[#FAF7F2] text-[8px] font-bold"
                    style={{ fontFamily: "var(--font-mono)" }}
                  >
                    W
                  </text>
                </g>
              )}

              {/* Table label & warmth percentage */}
              <text
                x={0}
                y={-1}
                textAnchor="middle"
                className={`text-[10px] font-semibold ${
                  isSelected ? "fill-[#FAF7F2]" : "fill-[#1C1917]"
                }`}
                style={{ fontFamily: "var(--font-mono)" }}
              >
                {t.label}
              </text>
              <text
                x={0}
                y={10}
                textAnchor="middle"
                className={`text-[8px] ${
                  isSelected ? "fill-[#E4DCCE]" : "fill-[#57534E]"
                }`}
                style={{ fontFamily: "var(--font-mono)" }}
              >
                {Math.round(comfort * 100)}°
              </text>

              {/* 8 seats around table */}
              {Array.from({ length: t.capacity }).map((_, slotIdx) => {
                const angle = (slotIdx / t.capacity) * Math.PI * 2 - Math.PI / 2;
                const sx = Math.cos(angle) * 28.5;
                const sy = Math.sin(angle) * 28.5;
                const g = seated[slotIdx];

                let fill = "transparent";
                let stroke = "#C7BEB0";
                if (g) {
                  if (g.rsvp_wave === 1) {
                    fill = "#C84B31";
                    stroke = "#7F1D1D";
                  } else if (g.wheelchair) {
                    fill = "#2D6A4F";
                    stroke = "#14532D";
                  } else if (g.needs_warmth) {
                    fill = "#D97706";
                    stroke = "#92400E";
                  } else {
                    fill = "#44403C";
                    stroke = "#1C1917";
                  }
                }

                const isGuestFocused = g && g.id === selectedGuestId;
                return (
                  <g key={slotIdx}>
                    {isGuestFocused && (
                      <circle
                        cx={sx}
                        cy={sy}
                        r={7.5}
                        fill="none"
                        stroke="#C84B31"
                        strokeWidth={1.6}
                      />
                    )}
                    <circle
                      cx={sx}
                      cy={sy}
                      r={4.2}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={1}
                    />
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* Family Cluster Arcs */}
        {familyArcs.map(({ from, to, key }) => {
          const mx = (from.x + to.x) / 2;
          const my = (from.y + to.y) / 2 + 34;
          return (
            <path
              key={key}
              d={`M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`}
              fill="none"
              stroke="#2D6A4F"
              strokeOpacity={0.75}
              strokeWidth={1.6}
              pointerEvents="none"
            />
          );
        })}

        {/* Exclusion / Conflict Arcs */}
        {conflictArcs.map(({ from, to, key, violated }) => {
          const mx = (from.x + to.x) / 2;
          const my = (from.y + to.y) / 2 - 42;
          return (
            <path
              key={key}
              d={`M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`}
              fill="none"
              stroke={violated ? "#DC2626" : "#C84B31"}
              strokeWidth={violated ? 2.6 : 1.5}
              strokeDasharray="5 4"
              pointerEvents="none"
            />
          );
        })}

        {/* Minimal-Diff Migration Arrows */}
        {moveArcs.map((m) => {
          const mx = (m.from.x + m.to.x) / 2;
          const my = (m.from.y + m.to.y) / 2 - 36;
          return (
            <path
              key={`move-${m.guest_id}`}
              d={`M ${m.from.x} ${m.from.y} Q ${mx} ${my} ${m.to.x} ${m.to.y}`}
              fill="none"
              stroke="#C84B31"
              strokeWidth={2}
              markerEnd="url(#moveArrow)"
              pointerEvents="none"
            />
          );
        })}

        {/* Draggable Brass Sigri / Patio Heaters */}
        {venue.heaters.map((h) => (
          <g
            key={h.id}
            transform={`translate(${h.x}, ${h.y})`}
            className="cursor-grab active:cursor-grabbing"
            onPointerDown={(e) => {
              e.stopPropagation();
              setDragging({ kind: "heater", id: h.id });
            }}
          >
            <circle cx={0} cy={0} r={14} fill="#D97706" stroke="#1C1917" strokeWidth={1.5} />
            <circle cx={0} cy={0} r={6} fill="#FEF3C7" />
            <rect
              x={-48}
              y={18}
              width={96}
              height={16}
              rx={2}
              fill="#1C1917"
              fillOpacity={0.86}
            />
            <text
              x={0}
              y={29}
              textAnchor="middle"
              className="fill-[#FAF7F2] text-[8.5px]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              {h.label}
            </text>
          </g>
        ))}

        {/* Draggable Cold Draught Doors */}
        {venue.doors.map((door) => {
          const pillX = door.x < 120 ? 58 : door.x > venue.width - 120 ? -58 : 0;
          const pillY = door.y > venue.height - 60 ? -24 : 24;
          return (
            <g
              key={door.id}
              transform={`translate(${door.x}, ${door.y})`}
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragging({ kind: "door", id: door.id });
              }}
            >
              <rect
                x={-16}
                y={-10}
                width={32}
                height={20}
                rx={3}
                fill="#2563EB"
                stroke="#1C1917"
                strokeWidth={1.5}
              />
              <text
                x={0}
                y={3}
                textAnchor="middle"
                className="fill-[#FAF7F2] text-[8px] font-semibold"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                WIND
              </text>
              <rect
                x={pillX - 58}
                y={pillY - 10}
                width={116}
                height={16}
                rx={2}
                fill="#1C1917"
                fillOpacity={0.86}
              />
              <text
                x={pillX}
                y={pillY + 1}
                textAnchor="middle"
                className="fill-[#FAF7F2] text-[8px]"
                style={{ fontFamily: "var(--font-mono)" }}
              >
                {door.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
