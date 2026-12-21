import type { BallInput, ExtraType, Match } from '../../domain/entities.js';

const IND_BATTERS = [
  'R. Sharma',
  'S. Gill',
  'V. Kohli',
  'S. Yadav',
  'H. Pandya',
  'R. Jadeja',
  'R. Pant',
];

const AUS_BATTERS = [
  'T. Head',
  'M. Marsh',
  'S. Smith',
  'G. Maxwell',
  'M. Stoinis',
  'T. David',
  'M. Wade',
];

const IND_BOWLERS = ['J. Bumrah', 'M. Siraj', 'A. Singh', 'K. Yadav', 'H. Pandya'];
const AUS_BOWLERS = ['P. Cummins', 'M. Starc', 'J. Hazlewood', 'A. Zampa', 'M. Stoinis'];

interface OutcomeTemplate {
  runsOffBat: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType?: string;
}

const OUTCOMES: OutcomeTemplate[] = [
  { runsOffBat: 0, extras: 0, extraType: 'NONE', isWicket: false },
  { runsOffBat: 1, extras: 0, extraType: 'NONE', isWicket: false },
  { runsOffBat: 1, extras: 0, extraType: 'NONE', isWicket: false },
  { runsOffBat: 2, extras: 0, extraType: 'NONE', isWicket: false },
  { runsOffBat: 4, extras: 0, extraType: 'NONE', isWicket: false },
  { runsOffBat: 6, extras: 0, extraType: 'NONE', isWicket: false },
  { runsOffBat: 0, extras: 1, extraType: 'WIDE', isWicket: false },
  { runsOffBat: 0, extras: 1, extraType: 'NO_BALL', isWicket: false },
  { runsOffBat: 0, extras: 1, extraType: 'LEG_BYE', isWicket: false },
  { runsOffBat: 0, extras: 0, extraType: 'NONE', isWicket: true, wicketType: 'caught' },
];

/**
 * Generates a realistic cricket delivery based on match state.
 * Pass a custom outcomeIndex for deterministic tests; omit it for varied live play.
 */
export function generateSimulatedDelivery(match: Match, outcomeIndex?: number): BallInput {
  const activeInnings =
    match.innings.find((inn) => inn.number === match.currentInnings) ?? match.innings[0];
  const battingInd = activeInnings?.battingTeam === 'IND';
  const batters = battingInd ? IND_BATTERS : AUS_BATTERS;
  const bowlers = battingInd ? AUS_BOWLERS : IND_BOWLERS;

  const wickets = activeInnings?.wickets ?? 0;
  const legalBalls = activeInnings?.legalBalls ?? 0;
  const overIndex = Math.floor(legalBalls / 6);

  const batsman = batters[wickets % batters.length] ?? 'Batter 1';
  const bowler = bowlers[overIndex % bowlers.length] ?? 'Bowler 1';

  const index =
    outcomeIndex !== undefined
      ? Math.abs(outcomeIndex) % OUTCOMES.length
      : Math.floor(Math.random() * OUTCOMES.length);
  const picked = OUTCOMES[index] ?? OUTCOMES[0]!;

  return {
    batsman,
    bowler,
    runsOffBat: picked.runsOffBat,
    extras: picked.extras,
    extraType: picked.extraType,
    isWicket: picked.isWicket,
    wicketType: picked.wicketType ?? null,
  };
}
