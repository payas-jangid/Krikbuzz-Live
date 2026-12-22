/**
 * Pure deterministic match-facts builder and AI anti-hallucination guardrails.
 *
 * Why this lives in domain/ with zero imports:
 * We NEVER let the LLM calculate scores, run rates, or top scorers — and we
 * NEVER trust numbers the LLM outputs blindly. Everything is computed here in
 * plain TypeScript from stored Ball rows and verified after generation.
 */
import { calculateRunRate, formatOvers } from './cricket-scoring.js';
import type { Ball, InningsState, Match } from './entities.js';

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
}

export interface BowlerStat {
  name: string;
  wickets: number;
  runsConceded: number;
  legalBalls: number;
  overs: string;
  economy: number;
}

export interface OverTotal {
  innings: number;
  over: number;
  runs: number;
  wickets: number;
}

export interface MatchFacts {
  matchId: string;
  title: string;
  status: Match['status'];
  currentInnings: number;
  totalBallsRecorded: number;
  innings: Array<{
    number: number;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
  }>;
  topBatters: BatterStat[];
  topBowlers: BowlerStat[];
  wickets: Array<{
    innings: number;
    over: number;
    ballInOver: number;
    batsman: string;
    bowler: string;
    wicketType: string | null;
  }>;
  totalFours: number;
  totalSixes: number;
  totalExtras: number;
  highestOver: OverTotal | null;
  recentBalls: Array<{
    seq: number;
    innings: number;
    over: number;
    ballInOver: number;
    batsman: string;
    bowler: string;
    totalRuns: number;
    extraType: Ball['extraType'];
    isWicket: boolean;
  }>;
}

/**
 * Aggregates stored match + ball rows into exact, verified JSON facts.
 */
export function buildMatchFacts(match: Match, balls: Ball[]): MatchFacts {
  const batters = new Map<string, BatterStat>();
  const bowlers = new Map<string, BowlerStat>();
  const overTotals = new Map<string, OverTotal>();
  const wickets: MatchFacts['wickets'] = [];

  let totalFours = 0;
  let totalSixes = 0;
  let totalExtras = 0;

  for (const ball of balls) {
    // Batting stats (wides do not count as balls faced by the batter).
    const bat = batters.get(ball.batsman) ?? {
      name: ball.batsman,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
    };
    bat.runs += ball.runsOffBat;
    if (ball.extraType !== 'WIDE') bat.balls += 1;
    if (ball.runsOffBat === 4) {
      bat.fours += 1;
      totalFours += 1;
    }
    if (ball.runsOffBat === 6) {
      bat.sixes += 1;
      totalSixes += 1;
    }
    if (ball.isWicket) bat.out = true;
    batters.set(ball.batsman, bat);

    // Bowling stats (byes/leg-byes do not charge runs against the bowler).
    const bowl = bowlers.get(ball.bowler) ?? {
      name: ball.bowler,
      wickets: 0,
      runsConceded: 0,
      legalBalls: 0,
      overs: '0.0',
      economy: 0,
    };
    const bowlerRuns =
      ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE' ? 0 : ball.runsOffBat + ball.extras;
    bowl.runsConceded += bowlerRuns;
    if (ball.isLegal) bowl.legalBalls += 1;
    if (ball.isWicket) bowl.wickets += 1;
    bowl.overs = formatOvers(bowl.legalBalls);
    bowl.economy = calculateRunRate(bowl.runsConceded, bowl.legalBalls);
    bowlers.set(ball.bowler, bowl);

    totalExtras += ball.extras;

    // Track per-over totals to highlight the biggest over in innings summaries.
    const overKey = `${ball.innings}:${ball.over}`;
    const overEntry = overTotals.get(overKey) ?? {
      innings: ball.innings,
      over: ball.over,
      runs: 0,
      wickets: 0,
    };
    overEntry.runs += ball.totalRuns;
    if (ball.isWicket) overEntry.wickets += 1;
    overTotals.set(overKey, overEntry);

    if (ball.isWicket) {
      wickets.push({
        innings: ball.innings,
        over: ball.over,
        ballInOver: ball.ballInOver,
        batsman: ball.batsman,
        bowler: ball.bowler,
        wicketType: ball.wicketType,
      });
    }
  }

  const topBatters = [...batters.values()]
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name))
    .slice(0, 5);

  const topBowlers = [...bowlers.values()]
    .sort(
      (a, b) =>
        b.wickets - a.wickets || a.runsConceded - b.runsConceded || a.name.localeCompare(b.name),
    )
    .slice(0, 5);

  const highestOver =
    [...overTotals.values()].sort((a, b) => b.runs - a.runs || a.over - b.over)[0] ?? null;

  const recentBalls = balls.slice(-6).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    over: b.over,
    ballInOver: b.ballInOver,
    batsman: b.batsman,
    bowler: b.bowler,
    totalRuns: b.totalRuns,
    extraType: b.extraType,
    isWicket: b.isWicket,
  }));

  return {
    matchId: match.id,
    title: match.title,
    status: match.status,
    currentInnings: match.currentInnings,
    totalBallsRecorded: balls.length,
    innings: match.innings.map((inn: InningsState) => ({
      number: inn.number,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
    })),
    topBatters,
    topBowlers,
    wickets,
    totalFours,
    totalSixes,
    totalExtras,
    highestOver,
    recentBalls,
  };
}

const UNANSWERABLE_PATTERNS: RegExp[] = [
  /\b(weather|rain|temperature|forecast|humidity|wind)\b/i,
  /\b(who will win|predict.*winner|final score prediction|next ball|odds|betting|dream11)\b/i,
  /\b(age|how old|birthday|height|wife|salary|net worth|biography|career|odi|test match|ipl|world cup|retired|jersey|born|hometown|spouse|family)\b/i,
  /\b(stadium|capacity|pitch report|umpire|crowd attendance|ticket|tv channel|commentator|coach)\b/i,
];

/**
 * Deterministic scope gate executed BEFORE calling the LLM.
 * Rejects questions whose facts cannot possibly exist in ball-by-ball DB data.
 */
export function isUnanswerableQuestion(question: string): boolean {
  const trimmed = question.trim();
  if (!trimmed) return true;
  return UNANSWERABLE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export const REFUSAL_MESSAGE =
  "I can only answer questions from this match's stored ball-by-ball data, so I can't answer that.";

function collectNumbers(value: unknown, target: Set<string>): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    target.add(String(value));
    target.add(value.toFixed(2));
    // Also allow the integer part of formatted numbers (e.g., 1.2 overs allows "1" and "2").
    if (!Number.isInteger(value)) {
      const [whole, frac] = String(value).split('.');
      if (whole) target.add(whole);
      if (frac) target.add(frac);
    }
    return;
  }
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\d+(?:\.\d+)?/g)) {
      target.add(match[0]);
      const parts = match[0].split('.');
      if (parts[0]) target.add(parts[0]);
      if (parts[1]) target.add(parts[1]);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectNumbers(item, target);
    return;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectNumbers(item, target);
  }
}

/**
 * Post-generation anti-hallucination guardrail.
 * Extracts every number in `answer` and checks that each one actually exists
 * somewhere inside `facts` (or is a small structural index like "1", "2", "3"
 * for numbered highlights). If the LLM invented a stat, returns false so we
 * fall back to a deterministic template built directly from DB facts.
 */
export function areNumbersGroundedInFacts(
  answer: string,
  facts: MatchFacts,
  extraAllowed: string[] = [],
): boolean {
  const allowed = new Set<string>(['0', '1', '2', '3', ...extraAllowed]);
  collectNumbers(facts, allowed);

  for (const match of answer.matchAll(/\d+(?:\.\d+)?/g)) {
    const token = match[0];
    if (!allowed.has(token)) {
      return false;
    }
  }
  return true;
}

/**
 * Deterministic grounded answer used by the offline mock adapter AND as a
 * safe fallback whenever a live LLM response fails numeric verification.
 */
export function buildDeterministicAnswer(question: string, facts: MatchFacts): string {
  if (isUnanswerableQuestion(question)) {
    return REFUSAL_MESSAGE;
  }
  if (facts.totalBallsRecorded === 0) {
    return 'No balls have been recorded for this match yet, so there are no match stats to report.';
  }

  const q = question.toLowerCase();
  const activeInn =
    facts.innings.find((inn) => inn.number === facts.currentInnings) ?? facts.innings[0];

  if (/\b(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*run|best\s*bat)/.test(q)) {
    const top = facts.topBatters[0];
    if (!top) return REFUSAL_MESSAGE;
    return `${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes).`;
  }

  if (/\b(wicket|bowler|most\s*wickets|best\s*bowl|who\s*took)/.test(q)) {
    if (q.includes('how many') && !q.includes('who')) {
      return `There have been ${facts.wickets.length} wickets in this match so far.`;
    }
    const topBowl = facts.topBowlers[0];
    if (!topBowl || topBowl.wickets === 0) {
      return `No wickets have fallen yet; ${topBowl?.name ?? 'no bowler'} has bowled the tightest spell so far.`;
    }
    return `${topBowl.name} leads the bowling with ${topBowl.wickets} wicket(s) for ${topBowl.runsConceded} runs in ${topBowl.overs} overs (economy ${topBowl.economy}).`;
  }

  if (/\b(four|six|boundar)/.test(q)) {
    return `So far there have been ${facts.totalFours} fours and ${facts.totalSixes} sixes in the match.`;
  }

  if (/\bextra/.test(q)) {
    return `Total extras conceded so far: ${facts.totalExtras}.`;
  }

  if (/\b(score|run\s*rate|over|status|summary)/.test(q) && activeInn) {
    return `${activeInn.battingTeam} are ${activeInn.runs}/${activeInn.wickets} in ${activeInn.overs} overs (run rate ${activeInn.runRate}).`;
  }

  // Honest fallback for unrecognized questions that aren't clearly answered by summary facts.
  return REFUSAL_MESSAGE;
}

/**
 * Builds a deterministic one-line commentary string purely from one delivery.
 */
export function buildDeterministicCommentary(ball: Ball): string {
  const stamp = `${ball.over - 1}.${ball.ballInOver}`;
  if (ball.isWicket) {
    return `${stamp} WICKET! ${ball.bowler} removes ${ball.batsman} (${ball.wicketType ?? 'out'}).`;
  }
  if (ball.extraType === 'WIDE') {
    return `${stamp} Wide from ${ball.bowler} — ${ball.totalRuns} extra run(s) added.`;
  }
  if (ball.extraType === 'NO_BALL') {
    return `${stamp} No-ball by ${ball.bowler} — ${ball.totalRuns} run(s) added and free hit coming.`;
  }
  if (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') {
    return `${stamp} ${ball.totalRuns} ${ball.extraType.toLowerCase().replace('_', '-')} off ${ball.bowler}.`;
  }
  if (ball.runsOffBat === 6) {
    return `${stamp} SIX! ${ball.batsman} clears the ropes off ${ball.bowler}.`;
  }
  if (ball.runsOffBat === 4) {
    return `${stamp} FOUR! ${ball.batsman} finds the boundary off ${ball.bowler}.`;
  }
  if (ball.runsOffBat === 0) {
    return `${stamp} Dot ball — tidy delivery from ${ball.bowler} to ${ball.batsman}.`;
  }
  return `${stamp} ${ball.batsman} takes ${ball.runsOffBat} run(s) off ${ball.bowler}.`;
}

/**
 * Builds a deterministic 3-highlight innings summary (G2 offline & fallback).
 */
export function buildDeterministicInningsSummary(facts: MatchFacts, inningsNumber: number): string {
  const inn = facts.innings.find((i) => i.number === inningsNumber);
  if (!inn) {
    return `Innings ${inningsNumber} summary unavailable.`;
  }

  const topBat = facts.topBatters[0];
  const topBowl = facts.topBowlers[0];
  const highlight1 = topBat
    ? `1. Top scorer: ${topBat.name} with ${topBat.runs} runs off ${topBat.balls} balls.`
    : `1. Final score: ${inn.battingTeam} finished on ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`;
  const highlight2 = topBowl
    ? `2. Pick of the bowlers: ${topBowl.name} with ${topBowl.wickets} wicket(s) for ${topBowl.runsConceded} runs.`
    : `2. Extras conceded across the match: ${facts.totalExtras}.`;
  const highlight3 = facts.highestOver
    ? `3. Biggest over: over ${facts.highestOver.over} (innings ${facts.highestOver.innings}) produced ${facts.highestOver.runs} runs.`
    : `3. Run rate at innings close: ${inn.runRate}.`;

  return `${inn.battingTeam} finished innings ${inningsNumber} at ${inn.runs}/${inn.wickets} (${inn.overs} ov, RR ${inn.runRate}).\n${highlight1}\n${highlight2}\n${highlight3}`;
}
