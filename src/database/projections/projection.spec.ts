import {
  computeDurations,
  projectEvents,
  type ProjectionEvent,
} from './projection.js';

const H = 3600 * 1000;
const t0 = new Date('2026-12-13T06:00:00Z'); // Sunday 09:00 Damascus
const at = (hours: number) => new Date(t0.getTime() + hours * H);

let nextId = 1;
const ev = (
  hours: number,
  type: ProjectionEvent['type'],
  extra: Partial<ProjectionEvent> = {},
): ProjectionEvent => ({
  id: nextId++,
  type,
  toStatus: null,
  actorUserId: null,
  toDepartmentId: null,
  toUserId: null,
  occurredAt: at(hours),
  ...extra,
});

const LEGAL = 'dept-legal';
const FIN = 'dept-finance';
const WINDOW = 'dept-window';

describe('projectEvents', () => {
  beforeEach(() => (nextId = 1));

  it('keeps visit_no inside a department and increments it on return (review CORE-03 example)', () => {
    const p = projectEvents([
      ev(0, 'CREATED', { toStatus: 'NEW', actorUserId: 'w1' }),
      ev(0, 'TRANSFERRED', { toStatus: 'TRANSFERRED', toDepartmentId: LEGAL }),
      ev(1, 'ASSIGNED', {
        toStatus: 'TRANSFERRED',
        toDepartmentId: LEGAL,
        toUserId: 'ahmad',
      }),
      ev(2, 'RECEIVED', { toStatus: 'IN_PROGRESS', actorUserId: 'ahmad' }),
      ev(3, 'TRANSFERRED', {
        toStatus: 'TRANSFERRED',
        toDepartmentId: LEGAL,
        toUserId: 'sara',
      }),
      ev(4, 'RECEIVED', { toStatus: 'IN_PROGRESS', actorUserId: 'sara' }),
      ev(5, 'TRANSFERRED', { toStatus: 'TRANSFERRED', toDepartmentId: FIN }),
      ev(6, 'RECEIVED', { toStatus: 'IN_PROGRESS', actorUserId: 'fin-head' }),
      ev(7, 'TRANSFERRED', { toStatus: 'TRANSFERRED', toDepartmentId: LEGAL }),
    ]);
    expect(p.visits.map((v) => [v.departmentId, v.visitNo])).toEqual([
      [LEGAL, 1],
      [FIN, 1],
      [LEGAL, 2],
    ]);
    // Legal visit 1 spans arrival (0h) to leaving (5h); two people inside it.
    expect(p.visits[0].arrivedAt).toEqual(at(0));
    expect(p.visits[0].leftAt).toEqual(at(5));
    expect(p.assignments.map((a) => [a.userId, a.visitIndex])).toEqual([
      ['ahmad', 0],
      ['sara', 0],
      ['fin-head', 1],
    ]);
  });

  it('head self-receive does not erase the assignment wait', () => {
    const p = projectEvents([
      ev(0, 'CREATED', { toStatus: 'NEW' }),
      ev(0, 'TRANSFERRED', { toStatus: 'TRANSFERRED', toDepartmentId: LEGAL }),
      ev(3, 'RECEIVED', { toStatus: 'IN_PROGRESS', actorUserId: 'head' }),
    ]);
    // Assignment wait = visit arrival (0h) -> first assigned_at (3h).
    expect(p.visits[0].arrivedAt).toEqual(at(0));
    expect(p.assignments[0].assignedAt).toEqual(at(3));
    expect(p.assignments[0].receivedAt).toEqual(at(3));
  });

  it('closing ends the visit, the assignment and opens a closed interval', () => {
    const p = projectEvents([
      ev(0, 'CREATED', { toStatus: 'NEW' }),
      ev(0, 'TRANSFERRED', {
        toStatus: 'TRANSFERRED',
        toDepartmentId: WINDOW,
        toUserId: 'w1',
      }),
      ev(1, 'RECEIVED', { toStatus: 'IN_PROGRESS', actorUserId: 'w1' }),
      ev(2, 'STATUS_CHANGED', { toStatus: 'COMPLETED' }),
    ]);
    expect(p.visits[0].leftAt).toEqual(at(2));
    expect(p.assignments[0].endedAt).toEqual(at(2));
    expect(p.intervals.map((i) => i.status)).toEqual([
      'NEW',
      'TRANSFERRED',
      'IN_PROGRESS',
      'COMPLETED',
    ]);
    expect(p.intervals.at(-1)!.endedAt).toBeNull();
  });
});

describe('computeDurations', () => {
  it('DECISIONS 6.4 example: 76.5 h total, 48 h citizen wait, 28.5 h admin, not late by admin', () => {
    const intervals = [
      { status: 'TRANSFERRED' as const, startedAt: at(0), endedAt: at(5 + 0) },
      // simplified: in progress until waiting starts on Monday 10:00 (25h)
      { status: 'IN_PROGRESS' as const, startedAt: at(5), endedAt: at(25) },
      {
        status: 'WAITING_CITIZEN' as const,
        startedAt: at(25),
        endedAt: at(73),
      },
      { status: 'IN_PROGRESS' as const, startedAt: at(73), endedAt: at(76.5) },
      { status: 'COMPLETED' as const, startedAt: at(76.5), endedAt: null },
    ];
    const d = computeDurations(
      { createdAt: at(0), closedAt: at(76.5), targetDays: 2, intervals },
      at(200),
    );
    expect(d.elapsedSeconds).toBe(76.5 * 3600);
    expect(d.citizenWaitSeconds).toBe(48 * 3600);
    expect(d.adminSeconds).toBe(28.5 * 3600);
    expect(d.lateByAdmin).toBe(false);
    expect(d.lateByElapsed).toBe(true);
  });

  it('review CORE-04 example: 8 days old, 4 days citizen wait, target 5 => late by elapsed only', () => {
    const day = 24;
    const d = computeDurations(
      {
        createdAt: at(0),
        closedAt: null,
        targetDays: 5,
        intervals: [
          { status: 'IN_PROGRESS', startedAt: at(0), endedAt: at(2 * day) },
          {
            status: 'WAITING_CITIZEN',
            startedAt: at(2 * day),
            endedAt: at(6 * day),
          },
          { status: 'IN_PROGRESS', startedAt: at(6 * day), endedAt: null },
        ],
      },
      at(8 * day),
    );
    expect(d.lateByElapsed).toBe(true);
    expect(d.lateByAdmin).toBe(false);
    expect(d.adminSeconds).toBe(4 * 86400);
  });

  it('excludes the closed period before a reopen and counts a running wait up to as_of', () => {
    const d = computeDurations(
      {
        createdAt: at(0),
        closedAt: null,
        targetDays: 1,
        intervals: [
          { status: 'IN_PROGRESS', startedAt: at(0), endedAt: at(10) },
          { status: 'COMPLETED', startedAt: at(10), endedAt: at(110) },
          { status: 'REOPENED_REVIEW', startedAt: at(110), endedAt: at(112) },
          { status: 'WAITING_CITIZEN', startedAt: at(112), endedAt: null },
        ],
      },
      at(115),
    );
    expect(d.elapsedSeconds).toBe(115 * 3600);
    expect(d.activeElapsedSeconds).toBe(15 * 3600);
    expect(d.citizenWaitSeconds).toBe(3 * 3600);
    expect(d.adminSeconds).toBe(12 * 3600);
    expect(d.lateByAdmin).toBe(false);
  });

  it('external time is reported separately and not added to admin time', () => {
    const d = computeDurations(
      {
        createdAt: at(0),
        closedAt: at(30),
        targetDays: 1,
        intervals: [
          { status: 'IN_PROGRESS', startedAt: at(0), endedAt: at(5) },
          { status: 'AT_EXTERNAL', startedAt: at(5), endedAt: at(25) },
          { status: 'IN_PROGRESS', startedAt: at(25), endedAt: at(30) },
          { status: 'COMPLETED', startedAt: at(30), endedAt: null },
        ],
      },
      at(40),
    );
    expect(d.externalSeconds).toBe(20 * 3600);
    expect(d.adminSeconds).toBe(10 * 3600);
  });
});
