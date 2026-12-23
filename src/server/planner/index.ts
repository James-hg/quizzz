/**
 * Plans a short study session from a pool of candidate questions. Pure and deterministic: no
 * database, no clock, no randomness, no model. The numbers are product parameters (versioned by
 * the session's policy version), not claims about learning. The ordering and the reasons are
 * explainable on purpose: a student should be able to see why each kind of question is there.
 */

export type PlannerMode = "review" | "exam";
export const BUDGET_OPTIONS = [5, 10, 20] as const;
export type BudgetMinutes = (typeof BUDGET_OPTIONS)[number];

export type PlannerParams = {
  /** Share of a session kept for new questions when any exist (always at least one slot). */
  newRatio: number;
  /** Assumed seconds per question until there is enough history. Deliberately conservative. */
  defaultSecondsPerItem: number;
  minSecondsPerItem: number;
  maxSecondsPerItem: number;
  /** Completed sessions needed before the estimate uses the student's own pace. */
  minHistorySessions: number;
};

export const PLANNER_V1: PlannerParams = {
  newRatio: 0.25,
  defaultSecondsPerItem: 120,
  minSecondsPerItem: 20,
  maxSecondsPerItem: 600,
  minHistorySessions: 3,
};

/** Parameters for a policy version. Unknown versions fall back to v1. */
export function plannerParamsFor(policyVersion: string): PlannerParams {
  void policyVersion;
  return PLANNER_V1;
}

export type DueInfo = {
  reason: string;
  daysOverdue: number;
  /** Missed, or answered with help: comes back sooner. */
  relearning: boolean;
};

export type Candidate = {
  questionId: string;
  revisionId: string;
  questionSetId: string;
  questionSetTitle: string;
  position: number;
  /** Set only for questions the review scheduler says are due today. */
  due: DueInfo | null;
  /** Scored first tries so far. Zero means the student has never answered it. */
  scoredAttempts: number;
  /** The latest scored first try was wrong. */
  lastFirstTryMissed: boolean;
  /** Accepted topics tagged on the question. Only mixed and focused practice read it. */
  topicIds?: string[];
};

export type PlanInput = {
  candidates: readonly Candidate[];
  mode: PlannerMode;
  budgetMinutes: BudgetMinutes;
  estimatedSecondsPerItem: number;
  params?: PlannerParams;
  /** Exam mode: the question ids of each earlier practice exam of the course, oldest first. */
  pastExams?: readonly (readonly string[])[];
  /** Exam mode: varies which of two equally ranked questions comes first. Position order if absent. */
  seed?: string;
};

export type Plan = {
  items: { questionId: string; revisionId: string }[];
  estimatedSeconds: number;
  /** Why the session looks the way it does. Never claims everything that is due fits. */
  reasons: string[];
  /** What kept the session at this size: the time budget, or not enough playable questions. */
  limitedBy: "budget" | "content" | null;
  counts: { due: number; new: number; extra: number; dueAvailable: number; newAvailable: number };
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Median of the usable samples, or null when there are none. */
export function median(values: readonly number[]): number | null {
  const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Seconds to allow per question. Starts at a conservative default and moves to the median of the
 * student's own per-session pace once there are enough completed sessions. It is an average per
 * session, not a measured per-question timer, and is clamped so one odd session cannot distort it.
 */
export function estimateSecondsPerItem(
  sessionPaces: readonly number[],
  params: PlannerParams = PLANNER_V1,
): number {
  const usable = sessionPaces.filter((v) => Number.isFinite(v) && v > 0);
  if (usable.length < params.minHistorySessions) return params.defaultSecondsPerItem;
  const m = median(usable)!;
  return Math.round(Math.min(params.maxSecondsPerItem, Math.max(params.minSecondsPerItem, m)));
}

/** How many questions fit: at least one whenever there is something to practise. */
export function capacityFor(
  budgetMinutes: number,
  secondsPerItem: number,
  params: PlannerParams = PLANNER_V1,
): number {
  const seconds = Math.min(
    params.maxSecondsPerItem,
    Math.max(params.minSecondsPerItem, secondsPerItem),
  );
  return Math.max(1, Math.floor((budgetMinutes * 60) / seconds));
}

export const bySet = (a: Candidate, b: Candidate) =>
  compare(a.questionSetTitle, b.questionSetTitle) ||
  compare(a.questionSetId, b.questionSetId) ||
  a.position - b.position ||
  compare(a.questionId, b.questionId);

export const dueOrder = (a: Candidate, b: Candidate) =>
  Number(b.due!.relearning) - Number(a.due!.relearning) ||
  b.due!.daysOverdue - a.due!.daysOverdue ||
  compare(a.questionId, b.questionId);

export const seenOrder = (a: Candidate, b: Candidate) =>
  Number(b.lastFirstTryMissed) - Number(a.lastFirstTryMissed) ||
  a.scoredAttempts - b.scoredAttempts ||
  compare(a.questionId, b.questionId);

function unique(candidates: readonly Candidate[]): Candidate[] {
  const seen = new Set<string>();
  return candidates.filter((c) =>
    seen.has(c.questionId) ? false : (seen.add(c.questionId), true),
  );
}

const pick = (c: Candidate) => ({ questionId: c.questionId, revisionId: c.revisionId });

function finish(
  items: Candidate[],
  eligible: number,
  capacity: number,
  secondsPerItem: number,
  reasons: string[],
  counts: Plan["counts"],
): Plan {
  const limitedBy = eligible > items.length ? "budget" : items.length < capacity ? "content" : null;
  return {
    items: items.map(pick),
    estimatedSeconds: items.length * secondsPerItem,
    reasons,
    limitedBy,
    counts,
  };
}

export function planSession(input: PlanInput): Plan {
  const params = input.params ?? PLANNER_V1;
  const secondsPerItem = Math.round(
    Math.min(
      params.maxSecondsPerItem,
      Math.max(params.minSecondsPerItem, input.estimatedSecondsPerItem),
    ),
  );
  const capacity = capacityFor(input.budgetMinutes, secondsPerItem, params);
  const candidates = unique(input.candidates);
  const pace = `about ${secondsPerItem} seconds each`;

  if (input.mode === "exam") return planExam(candidates, input, capacity, secondsPerItem);

  const due = candidates.filter((c) => c.due).sort(dueOrder);
  const fresh = candidates.filter((c) => !c.due && c.scoredAttempts === 0).sort(bySet);
  const seen = candidates.filter((c) => !c.due && c.scoredAttempts > 0).sort(seenOrder);
  const eligible = due.length + fresh.length + seen.length;
  const counts = {
    due: 0,
    new: 0,
    extra: 0,
    dueAvailable: due.length,
    newAvailable: fresh.length,
  };

  if (eligible === 0) {
    return finish(
      [],
      0,
      capacity,
      secondsPerItem,
      ["There are no playable questions in this course yet."],
      counts,
    );
  }

  // Keep room for new learning so reviews cannot crowd it out entirely.
  const newSlots =
    fresh.length > 0 && capacity >= 2
      ? Math.min(fresh.length, Math.max(1, Math.floor(capacity * params.newRatio)))
      : 0;
  const takeDue = due.slice(0, capacity - newSlots);
  const takeNew = fresh.slice(0, capacity - takeDue.length);
  const takeSeen = seen.slice(0, capacity - takeDue.length - takeNew.length);
  counts.due = takeDue.length;
  counts.new = takeNew.length;
  counts.extra = takeSeen.length;

  const reasons: string[] = [];
  if (due.length > 0) {
    reasons.push(
      takeDue.length < due.length
        ? `${takeDue.length} of your ${due.length} due questions fit in ${input.budgetMinutes} minutes (${pace}). The other ${due.length - takeDue.length} stay due and come back next time.`
        : `${plural(due.length, "question is", "questions are")} due for review (${pace}).`,
    );
    reasons.push(
      "Most urgent first: questions you missed or needed help with, then the longest overdue.",
    );
  } else {
    reasons.push("Nothing is due for review today.");
  }
  if (takeNew.length > 0) {
    reasons.push(
      newSlots > 0 && due.length > capacity - newSlots
        ? `${plural(takeNew.length, "slot is", "slots are")} kept for new questions so reviews do not crowd out new learning.`
        : `${plural(takeNew.length, "new question", "new questions")} you have not answered yet.`,
    );
  }
  if (takeSeen.length > 0) {
    reasons.push(
      `${plural(takeSeen.length, "extra practice question", "extra practice questions")} you have seen before, starting with ones you missed.`,
    );
  }
  const plan = finish(
    [...takeDue, ...takeNew, ...takeSeen],
    eligible,
    capacity,
    secondsPerItem,
    reasons,
    counts,
  );
  if (plan.limitedBy === "content") {
    plan.reasons.push(
      `Only ${plural(plan.items.length, "question", "questions")} can be practised right now, fewer than fit in ${input.budgetMinutes} minutes.`,
    );
  }
  return plan;
}

/** FNV-1a: a stable, well-spread number for a seed and an id. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  // Mix the high bits down, so ids that differ only at the end do not sort together.
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/**
 * Which questions a practice exam asks: those never in an exam first, then those asked longest
 * ago. Among equals the slots are shared across question sets in proportion to how many each has
 * waiting, each set getting one first where there is room.
 */
function chooseExamItems(
  sorted: readonly Candidate[],
  capacity: number,
  lastAsked: (c: Candidate) => number,
): Candidate[] {
  const tiers: Candidate[][] = [];
  let previous: number | undefined;
  for (const c of sorted) {
    const key = lastAsked(c);
    if (key !== previous) tiers.push([]);
    previous = key;
    tiers.at(-1)!.push(c);
  }

  const picked: Candidate[] = [];
  const takenFromSet = new Map<string, number>();
  for (const tier of tiers) {
    const sets = new Map<string, { queue: Candidate[]; size: number; taken: number }>();
    for (const c of tier) {
      const set = sets.get(c.questionSetId) ?? { queue: [], size: 0, taken: 0 };
      set.queue.push(c);
      set.size++;
      sets.set(c.questionSetId, set);
    }
    while (picked.length < capacity) {
      let next: [string, { queue: Candidate[]; size: number; taken: number }] | undefined;
      for (const entry of sets) {
        const [id, set] = entry;
        if (set.queue.length === 0) continue;
        const behind = next
          ? set.taken / set.size - next[1].taken / next[1].size ||
            (takenFromSet.get(id) ?? 0) - (takenFromSet.get(next[0]) ?? 0) ||
            next[1].size - set.size
          : -1;
        if (behind < 0) next = entry;
      }
      if (!next) break;
      const [id, set] = next;
      picked.push(set.queue.shift()!);
      set.taken++;
      takenFromSet.set(id, (takenFromSet.get(id) ?? 0) + 1);
    }
  }
  return picked;
}

/**
 * A set added during the course (a quiz imported mid-term) would fill the next exams by itself.
 * While its never-asked questions could still fill one, and enough others have not been asked since
 * it arrived, it gets only its share of the places and the others take the rest, so everything is
 * still asked before anything is asked again. Null when the ordinary order applies. `sorted` has
 * the never-asked first.
 */
function newSetShare(
  sorted: readonly Candidate[],
  capacity: number,
  past: readonly (readonly string[])[],
  lastAsked: (c: Candidate) => number,
): { neverAsked: number; places: number } | null {
  const never = sorted.filter((c) => lastAsked(c) < 0);
  const setId = never[0]?.questionSetId;
  if (never.length < capacity || never.some((c) => c.questionSetId !== setId)) return null;

  const inSet = new Set(sorted.filter((c) => c.questionSetId === setId).map((c) => c.questionId));
  const firstSeen = past.findIndex((ids) => ids.some((id) => inSet.has(id)));
  const arrived = firstSeen < 0 ? past.length : firstSeen;
  const waiting = sorted.filter((c) => !inSet.has(c.questionId) && lastAsked(c) < arrived);
  const places = Math.ceil((capacity * inSet.size) / sorted.length);
  return waiting.length >= capacity - places ? { neverAsked: never.length, places } : null;
}

/** One question from each set in turn, so neighbouring questions usually come from different sets. */
function interleaveSets(candidates: readonly Candidate[]): Candidate[] {
  const queues = new Map<string, Candidate[]>();
  for (const c of candidates) {
    queues.set(c.questionSetId, [...(queues.get(c.questionSetId) ?? []), c]);
  }
  const result: Candidate[] = [];
  for (let round = 0; result.length < candidates.length; round++) {
    for (const queue of queues.values()) {
      const next = queue[round];
      if (next) result.push(next);
    }
  }
  return result;
}

/** Practice exam: a spread across the course's question sets, with no scheduling logic. */
function planExam(
  candidates: Candidate[],
  input: PlanInput,
  capacity: number,
  secondsPerItem: number,
): Plan {
  const counts = { due: 0, new: 0, extra: 0, dueAvailable: 0, newAvailable: 0 };
  const past = input.pastExams ?? [];
  const lastExam = new Map<string, number>();
  past.forEach((ids, exam) => {
    for (const id of ids) lastExam.set(id, exam);
  });
  /** The latest earlier exam that asked the question; never asked sorts before all of them. */
  const lastAsked = (c: Candidate) => lastExam.get(c.questionId) ?? -1;
  const { seed } = input;
  const mixed = (a: Candidate, b: Candidate) =>
    seed === undefined
      ? bySet(a, b)
      : hash(`${seed}:${a.questionId}`) - hash(`${seed}:${b.questionId}`) || bySet(a, b);

  const sorted = [...candidates].sort((a, b) => lastAsked(a) - lastAsked(b) || mixed(a, b));
  const added = newSetShare(sorted, capacity, past, lastAsked);
  const chosen = added
    ? [
        ...chooseExamItems(sorted.slice(0, added.neverAsked), added.places, lastAsked),
        ...chooseExamItems(sorted.slice(added.neverAsked), capacity - added.places, lastAsked),
      ]
    : chooseExamItems(sorted, capacity, lastAsked);
  let items = interleaveSets(chosen.sort(mixed));
  // A shuffle can repeat itself, especially with few questions: never the same order twice running.
  const last = past.at(-1);
  if (items.length > 1 && last?.join() === items.map((c) => c.questionId).join()) {
    items = [...items.slice(1), items[0]!];
  }
  const sets = new Set(candidates.map((c) => c.questionSetId)).size;
  if (candidates.length === 0) {
    return finish(
      [],
      0,
      capacity,
      secondsPerItem,
      ["There are no playable questions in this course yet."],
      counts,
    );
  }
  const reasons = [
    `Practice exam: ${plural(items.length, "question", "questions")} from ${plural(sets, "question set", "question sets")}, spread across the course. No hints, and results only at the end. It is practice, not an official assessment.`,
  ];
  const plan = finish(items, candidates.length, capacity, secondsPerItem, reasons, counts);
  if (plan.limitedBy === "budget") {
    plan.reasons.push(
      `${items.length} of ${candidates.length} questions fit in ${input.budgetMinutes} minutes.`,
    );
  } else if (plan.limitedBy === "content") {
    plan.reasons.push(
      `Only ${plural(items.length, "question", "questions")} can be practised right now, fewer than fit in ${input.budgetMinutes} minutes.`,
    );
  }
  return plan;
}
