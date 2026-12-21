import { describe, expect, it } from 'vitest';
import {
  applyBallToInnings,
  calculateRunRate,
  formatOvers,
  getCurrentOverNumber,
  isLegalDelivery,
} from '../src/domain/cricket-scoring.js';
import type { InningsState } from '../src/domain/entities.js';

function emptyInnings(): InningsState {
  return {
    number: 1,
    battingTeam: 'IND',
    bowlingTeam: 'AUS',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    summary: null,
  };
}

describe('Cricket scoring domain rules', () => {
  it('treats wides and no-balls as illegal, and byes/leg-byes as legal', () => {
    expect(isLegalDelivery('NONE')).toBe(true);
    expect(isLegalDelivery('BYE')).toBe(true);
    expect(isLegalDelivery('LEG_BYE')).toBe(true);
    expect(isLegalDelivery('WIDE')).toBe(false);
    expect(isLegalDelivery('NO_BALL')).toBe(false);
  });

  it('formats overs from legal ball counts', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(11)).toBe('1.5');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('calculates run rate safely including zero legal balls', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(2, 0)).toBe(0); // e.g., runs off wides before first legal ball
    expect(calculateRunRate(6, 6)).toBe(6);
    expect(calculateRunRate(10, 3)).toBe(20);
    expect(calculateRunRate(14, 10)).toBe(8.4);
  });

  it('tracks 1-indexed over numbers before each ball', () => {
    expect(getCurrentOverNumber(0)).toBe(1);
    expect(getCurrentOverNumber(5)).toBe(1);
    expect(getCurrentOverNumber(6)).toBe(2);
  });

  it('adds wide runs without advancing legal balls or overs', () => {
    const start = emptyInnings();
    const res = applyBallToInnings(
      start,
      {
        batsman: 'R. Sharma',
        bowler: 'P. Cummins',
        runsOffBat: 0,
        extras: 1,
        extraType: 'WIDE',
        isWicket: false,
      },
      20,
    );

    expect(res.nextInnings.runs).toBe(1);
    expect(res.nextInnings.legalBalls).toBe(0);
    expect(res.nextInnings.overs).toBe('0.0');
    expect(res.nextInnings.runRate).toBe(0);
    expect(res.derivedBall.isLegal).toBe(false);
    expect(res.derivedBall.over).toBe(1);
    expect(res.derivedBall.ballInOver).toBe(0);
    expect(res.overComplete).toBe(false);
  });

  it('places legal ball #6 in over 1 (ballInOver 6) and flags overComplete', () => {
    let state = emptyInnings();
    for (let i = 1; i <= 5; i += 1) {
      state = applyBallToInnings(
        state,
        {
          batsman: 'R. Sharma',
          bowler: 'P. Cummins',
          runsOffBat: 1,
          extras: 0,
          extraType: 'NONE',
          isWicket: false,
        },
        20,
      ).nextInnings;
    }

    const sixth = applyBallToInnings(
      state,
      {
        batsman: 'R. Sharma',
        bowler: 'P. Cummins',
        runsOffBat: 4,
        extras: 0,
        extraType: 'NONE',
        isWicket: false,
      },
      20,
    );

    expect(sixth.derivedBall.over).toBe(1);
    expect(sixth.derivedBall.ballInOver).toBe(6);
    expect(sixth.overComplete).toBe(true);
    expect(sixth.nextInnings.runs).toBe(9);
    expect(sixth.nextInnings.overs).toBe('1.0');
    expect(sixth.nextInnings.runRate).toBe(9);
    expect(getCurrentOverNumber(sixth.nextInnings.legalBalls)).toBe(2);
  });

  it('completes innings when 10th wicket falls or overs limit is reached', () => {
    const nineDown: InningsState = {
      ...emptyInnings(),
      wickets: 9,
      legalBalls: 4,
      overs: '0.4',
    };
    const allOut = applyBallToInnings(
      nineDown,
      {
        batsman: 'Tail',
        bowler: 'J. Bumrah',
        runsOffBat: 0,
        extras: 0,
        extraType: 'NONE',
        isWicket: true,
        wicketType: 'bowled',
      },
      20,
    );
    expect(allOut.inningsComplete).toBe(true);
    expect(allOut.nextInnings.wickets).toBe(10);

    const lastBallOfInnings: InningsState = {
      ...emptyInnings(),
      legalBalls: 5,
      overs: '0.5',
    };
    const oversDone = applyBallToInnings(
      lastBallOfInnings,
      {
        batsman: 'Opener',
        bowler: 'M. Starc',
        runsOffBat: 2,
        extras: 0,
        extraType: 'NONE',
        isWicket: false,
      },
      1, // 1-over innings
    );
    expect(oversDone.inningsComplete).toBe(true);
    expect(oversDone.nextInnings.overs).toBe('1.0');
  });
});
