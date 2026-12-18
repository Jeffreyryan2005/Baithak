export interface Heater {
  id: string;
  label: string;
  x: number;
  y: number;
  radius: number;
  intensity: number;
}

export interface DraughtDoor {
  id: string;
  label: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  reach: number;
  width_cos: number;
}

export interface TableItem {
  id: string;
  label: string;
  x: number;
  y: number;
  capacity: number;
  accessible: boolean;
  zone: string;
}

export interface Guest {
  id: string;
  name: string;
  family_id: string;
  age: number;
  needs_warmth: boolean;
  wheelchair: boolean;
  vip: boolean;
  rsvp_wave: number;
}

export interface VenueLayout {
  width: number;
  height: number;
  tables: TableItem[];
  heaters: Heater[];
  doors: DraughtDoor[];
}

export interface SolverMetrics {
  total_guests: number;
  seated_guests: number;
  energy: number;
  hard_conflicts: number;
  wheelchair_violations: number;
  cold_elder_warnings: number;
  family_splits: number;
  avg_elder_comfort: number;
  moves_from_baseline: number;
  duration_ms: number;
  seed: number;
}

export interface SeatMove {
  guest_id: string;
  guest_name: string;
  from_table_id: string | null;
  to_table_id: string;
  reason: string;
}

export interface WorkerRun {
  seed: number;
  energy: number;
  hard_conflicts: number;
  moves: number;
  duration_ms: number;
}

export interface BaithakState {
  venue: VenueLayout;
  guests: Guest[];
  shockwave_guests: Guest[];
  exclusions: [string, string][];
  assignments: Record<string, string>;
  table_comfort: Record<string, number>;
  metrics: SolverMetrics;
  moves: SeatMove[];
  worker_runs?: WorkerRun[];
  execution_mode: string;
  execution_arn?: string;
  saved_plan_id?: string;
  cloudwatch_logged?: boolean;
  sns_message_id?: string;
}

export interface ParsedNoteResponse {
  new_guests: Array<{
    name: string;
    age: number;
    needs_warmth: boolean;
    wheelchair: boolean;
    family_id?: string;
  }>;
  exclusions: [string, string][];
  updated_flags: Array<{
    guest_id: string;
    guest_name?: string;
    needs_warmth: boolean;
    wheelchair: boolean;
  }>;
  source: string;
  summary: string;
}
