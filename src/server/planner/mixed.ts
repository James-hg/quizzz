/**
 * Plans mixed practice: questions from two topics students confuse, side by side, so that picking
 * the method is part of the work. Pure and deterministic like the review planner. It is not a
 * shuffle: every pair of neighbouring questions from one contrast holds one question of each side,
 * in an A B B A pattern so the next side cannot be guessed from the last one.
 */
import type { SessionItemMeta } from "@/lib/schemas";
import {
  bySet,
  capacityFor,
  dueOrder,
  PLANNER_V1,
  seenOrder,
  type BudgetMinutes,
  type Candidate,
  type Plan,
  type PlannerParams,
} from "./index";

/** Playable questions each side of a contrast needs, so that the two can alternate. */
export const MIN_PER_SIDE = 2;
/** One due review from outside the pairs may follow this many pair questions. */
const DUE_EVERY = 4;
/** The method is asked on every n-th pair question, not on every one. */
export const ASK_EVERY = 3;

export type Contrast = {
  id: string;
  a: { id: string; name: string };
  b: { id: string; name: string };
  clue: string;
};

export type MixedInput = {
  candidates: readonly Candidate[];
  contrasts: readonly Contrast[];
  /** Topics the student has answered at least one question on. */
  exposedTopics: ReadonlySet<string>;
  budgetMinutes: BudgetMinutes;
  estimatedSecondsPerItem: number;
  params?: PlannerParams;
};

export type Limitation = {
  limitation: "not_enough_variety";
  details: { contrasts: number; reasons: string[] };
};

export type MixedPlan = Plan & { meta: SessionItemMeta };

/** Due first, then never answered, then seen with misses first. */
function inPracticeOrder(candidates: Candidate[]): Candidate[] {
  return [
    ...candidates.filter((c) => c.due).sort(dueOrder),
    ...candidates.filter((c) => !c.due && c.scoredAttempts === 0).sort(bySet),
    ...candidates.filter((c) => !c.due && c.scoredAttempts > 0).sort(seenOrder),
  ];
}

export function planMixed(input: MixedInput): MixedPlan | Limitation {
  const params = input.params ?? PLANNER_V1;
  const secondsPerItem = Math.round(
    Math.min(
      params.maxSecondsPerItem,
      Math.max(params.minSecondsPerItem, input.estimatedSecondsPerItem),
    ),
  );
  // A contrast needs two questions, even when the budget would only fit one.
  const capacity = Math.max(2, capacityFor(input.budgetMinutes, secondsPerItem, params));

  const has = (c: Candidate, topic: string) => c.topicIds?.includes(topic) ?? false;
  const reasonsNot: string[] = [];
  const usable = [...input.contrasts]
    .sort((x, y) => (x.id < y.id ? -1 : 1))
    .flatMap((contrast) => {
      const { a, b } = contrast;
      // A question tagged with both sides does not say which method it is about.
      const side = (topic: string, other: string) =>
        inPracticeOrder(input.candidates.filter((c) => has(c, topic) && !has(c, other)));
      const as = side(a.id, b.id);
      const bs = side(b.id, a.id);
      if (!input.exposedTopics.has(a.id) || !input.exposedTopics.has(b.id)) {
        reasonsNot.push(
          `Answer at least one question on both “${a.name}” and “${b.name}” first, in ordinary practice.`,
        );
        return [];
      }
      if (as.length < MIN_PER_SIDE || bs.length < MIN_PER_SIDE) {
        reasonsNot.push(
          `“${a.name}” and “${b.name}” each need at least ${MIN_PER_SIDE} questions that can be practised (now ${as.length} and ${bs.length}).`,
        );
        return [];
      }
      return [{ contrast, as, bs, chunks: 0 }];
    });

  if (usable.length === 0) {
    return {
      limitation: "not_enough_variety",
      details: {
        contrasts: input.contrasts.length,
        reasons: reasonsNot.length
          ? reasonsNot
          : [
              "There are no accepted pairs of easily confused topics yet. Add one on the course’s Topics page.",
            ],
      },
    };
  }

  // Pairs with more due or missed questions come first.
  const urgency = (p: (typeof usable)[number]) =>
    [...p.as, ...p.bs].filter((c) => c.due || c.lastFirstTryMissed).length;
  usable.sort((x, y) => urgency(y) - urgency(x) || (x.contrast.id < y.contrast.id ? -1 : 1));

  const used = new Set<string>();
  const next = (queue: Candidate[]) => queue.find((c) => !used.has(c.questionId));
  const paired = new Set(usable.flatMap((p) => [...p.as, ...p.bs].map((c) => c.questionId)));
  const otherDue = input.candidates
    .filter((c) => c.due && !paired.has(c.questionId))
    .sort(dueOrder);

  const items: Candidate[] = [];
  const meta: SessionItemMeta = {};
  const pairsUsed = new Set<string>();
  let pairItems = 0;
  let extraDue = 0;
  let added = true;
  while (added && items.length + 2 <= capacity) {
    added = false;
    for (const pair of usable) {
      if (items.length + 2 > capacity) break;
      const fromA = next(pair.as);
      const fromB = next(pair.bs);
      if (!fromA || !fromB) continue;
      const { contrast } = pair;
      const topics = [contrast.a, contrast.b]
        .map((t) => ({ conceptId: t.id, name: t.name }))
        .sort((x, y) => (x.name < y.name ? -1 : 1));
      const chunk = [
        { candidate: fromA, conceptId: contrast.a.id },
        { candidate: fromB, conceptId: contrast.b.id },
      ];
      if (pair.chunks % 2 === 1) chunk.reverse();
      for (const { candidate, conceptId } of chunk) {
        used.add(candidate.questionId);
        items.push(candidate);
        meta[candidate.questionId] = {
          topics,
          conceptId,
          clue: contrast.clue,
          askMethod: pairItems % ASK_EVERY === 0,
        };
        pairItems += 1;
      }
      pair.chunks += 1;
      pairsUsed.add(contrast.id);
      added = true;
      if (pairItems % DUE_EVERY === 0 && items.length < capacity && otherDue[extraDue]) {
        items.push(otherDue[extraDue]!);
        extraDue += 1;
      }
    }
  }

  const due = items.filter((c) => c.due).length;
  const eligible = paired.size + otherDue.length;
  const pairs = pairsUsed.size;
  const reasons = [
    "Mixed practice: questions on topics that are easy to confuse, so part of each one is deciding which method applies. Topic names are not shown while you answer.",
    `${items.length} questions contrasting ${pairs} ${pairs === 1 ? "pair" : "pairs"} of topics.`,
  ];
  if (due > 0) reasons.push(`${due} of them ${due === 1 ? "is" : "are"} due for review.`);
  return {
    items: items.map((c) => ({ questionId: c.questionId, revisionId: c.revisionId })),
    estimatedSeconds: items.length * secondsPerItem,
    reasons,
    limitedBy:
      eligible > items.length ? (items.length + 2 > capacity ? "budget" : null) : "content",
    counts: {
      due,
      new: items.filter((c) => !c.due && c.scoredAttempts === 0).length,
      extra: items.filter((c) => !c.due && c.scoredAttempts > 0).length,
      dueAvailable: input.candidates.filter((c) => c.due).length,
      newAvailable: input.candidates.filter((c) => !c.due && c.scoredAttempts === 0).length,
    },
    meta,
  };
}
