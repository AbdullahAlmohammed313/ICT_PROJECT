/**
 * Pure projection logic (CORE-03 / CORE-04). No database access here.
 *
 * - projectEvents(): rebuilds department visits, assignments and status
 *   intervals from the ordered movement log. The services write the same rows
 *   incrementally; tests compare both to prove the projections are rebuildable.
 * - computeDurations(): the duration and lateness metrics of ERD section 6.
 */
import type {
  TransactionEventType,
  TransactionStatus,
} from '../schema/enums.js';

const CLOSED: ReadonlySet<TransactionStatus> = new Set([
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
]);

export interface ProjectionEvent {
  id: number;
  type: TransactionEventType;
  toStatus: TransactionStatus | null;
  actorUserId: string | null;
  toDepartmentId: string | null;
  toUserId: string | null;
  occurredAt: Date;
}

export interface VisitRow {
  departmentId: string;
  visitNo: number;
  arrivedAt: Date;
  leftAt: Date | null;
  arrivalEventId: number;
  departureEventId: number | null;
}

export interface AssignmentRow {
  /** Index into the visits array. */
  visitIndex: number;
  userId: string;
  assignedAt: Date;
  receivedAt: Date | null;
  endedAt: Date | null;
  assignEventId: number;
  receiveEventId: number | null;
  endEventId: number | null;
}

export interface IntervalRow {
  status: TransactionStatus;
  startedAt: Date;
  endedAt: Date | null;
  startEventId: number;
  endEventId: number | null;
}

export interface Projection {
  visits: VisitRow[];
  assignments: AssignmentRow[];
  intervals: IntervalRow[];
}

/** Events that move the transaction to another holder (department and/or user). */
const ROUTING: ReadonlySet<TransactionEventType> = new Set([
  'TRANSFERRED',
  'REDIRECTED',
  'ASSIGNED',
  'REOPENED',
]);

export function projectEvents(events: readonly ProjectionEvent[]): Projection {
  const visits: VisitRow[] = [];
  const assignments: AssignmentRow[] = [];
  const intervals: IntervalRow[] = [];
  const visitCount = new Map<string, number>();

  const openVisit = () => visits.findIndex((v) => v.leftAt === null);
  const openAssignment = () => assignments.find((a) => a.endedAt === null);

  const endAssignment = (e: ProjectionEvent) => {
    const a = openAssignment();
    if (a) {
      a.endedAt = e.occurredAt;
      a.endEventId = e.id;
    }
  };
  const endVisit = (e: ProjectionEvent) => {
    const i = openVisit();
    if (i >= 0) {
      visits[i].leftAt = e.occurredAt;
      visits[i].departureEventId = e.id;
    }
  };
  const startVisit = (departmentId: string, e: ProjectionEvent) => {
    const visitNo = (visitCount.get(departmentId) ?? 0) + 1;
    visitCount.set(departmentId, visitNo);
    visits.push({
      departmentId,
      visitNo,
      arrivedAt: e.occurredAt,
      leftAt: null,
      arrivalEventId: e.id,
      departureEventId: null,
    });
    return visits.length - 1;
  };
  const startAssignment = (
    userId: string,
    e: ProjectionEvent,
    received: boolean,
  ) => {
    assignments.push({
      visitIndex: openVisit(),
      userId,
      assignedAt: e.occurredAt,
      receivedAt: received ? e.occurredAt : null,
      endedAt: null,
      assignEventId: e.id,
      receiveEventId: received ? e.id : null,
      endEventId: null,
    });
  };
  const setStatus = (status: TransactionStatus, e: ProjectionEvent) => {
    const current = intervals.at(-1);
    if (current && current.endedAt === null) {
      if (current.status === status) return;
      current.endedAt = e.occurredAt;
      current.endEventId = e.id;
    }
    intervals.push({
      status,
      startedAt: e.occurredAt,
      endedAt: null,
      startEventId: e.id,
      endEventId: null,
    });
  };

  for (const e of events) {
    if (ROUTING.has(e.type)) {
      endAssignment(e);
      const vi = openVisit();
      const target =
        e.toDepartmentId ?? (vi >= 0 ? visits[vi].departmentId : null);
      if (!target)
        throw new Error(`event ${e.id}: routing without a department`);
      if (vi < 0 || visits[vi].departmentId !== target) {
        endVisit(e);
        startVisit(target, e);
      }
      // A reopen hands the transaction straight to the head (already received).
      if (e.toUserId) startAssignment(e.toUserId, e, e.type === 'REOPENED');
    } else if (e.type === 'RECEIVED') {
      const a = openAssignment();
      if (a && a.userId === e.actorUserId && a.receivedAt === null) {
        a.receivedAt = e.occurredAt;
        a.receiveEventId = e.id;
      } else {
        // Head receives a department-level transfer himself: a new row keeps
        // the assignment wait (arrival -> now) intact.
        endAssignment(e);
        startAssignment(e.actorUserId!, e, true);
      }
    }

    if (e.toStatus) {
      if (CLOSED.has(e.toStatus)) {
        endAssignment(e);
        endVisit(e);
      }
      setStatus(e.toStatus, e);
    }
  }
  return { visits, assignments, intervals };
}

export interface DurationInput {
  createdAt: Date;
  closedAt: Date | null;
  targetDays: number;
  intervals: readonly Pick<IntervalRow, 'status' | 'startedAt' | 'endedAt'>[];
}

export interface Durations {
  /** (closed_at or as_of) - created_at */
  elapsedSeconds: number;
  /** elapsed minus the periods spent closed before a reopen */
  activeElapsedSeconds: number;
  citizenWaitSeconds: number;
  externalSeconds: number;
  /** active elapsed minus citizen wait and external time (ERD 6, pending official decision) */
  adminSeconds: number;
  targetSeconds: number;
  /** FR-09 reading: active elapsed time exceeds the target. */
  lateByElapsed: boolean;
  /** Our recommended reading: administrative time exceeds the target. */
  lateByAdmin: boolean;
}

const seconds = (from: Date, to: Date) =>
  Math.max(0, Math.floor((to.getTime() - from.getTime()) / 1000));

/**
 * All metrics use the same asOf so one report is internally consistent.
 * Whole seconds only, rounded once per interval; display rounding happens in the UI.
 */
export function computeDurations(input: DurationInput, asOf: Date): Durations {
  const end = input.closedAt ?? asOf;
  const sumOf = (pred: (s: TransactionStatus) => boolean) =>
    input.intervals
      .filter((i) => pred(i.status))
      .reduce((acc, i) => {
        const to = i.endedAt ?? asOf;
        const clipped = to > end ? end : to;
        const start = i.startedAt < input.createdAt ? input.createdAt : i.startedAt;
        return (
          acc + (clipped > start ? seconds(start, clipped) : 0)
        );
      }, 0);

  const elapsedSeconds = seconds(input.createdAt, end);
  // Closed periods that were later reopened (the final closure is after `end`).
  const closedSeconds = sumOf((s) => CLOSED.has(s));
  const activeElapsedSeconds = Math.max(0, elapsedSeconds - closedSeconds);
  const citizenWaitSeconds = sumOf((s) => s === 'WAITING_CITIZEN');
  const externalSeconds = sumOf((s) => s === 'AT_EXTERNAL');
  const adminSeconds =
    Math.max(0, activeElapsedSeconds - citizenWaitSeconds - externalSeconds);
  const targetSeconds = input.targetDays * 86400;
  return {
    elapsedSeconds,
    activeElapsedSeconds,
    citizenWaitSeconds,
    externalSeconds,
    adminSeconds,
    targetSeconds,
    // The SLA clock pauses while closed (ERD 6, pending official decision).
    lateByElapsed: activeElapsedSeconds > targetSeconds,
    lateByAdmin: adminSeconds > targetSeconds,
  };
}
