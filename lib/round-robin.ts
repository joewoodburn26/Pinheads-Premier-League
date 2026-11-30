// Builds a random round-robin schedule: every team plays every other team at most
// once, everyone plays once a week (one bye a week when the team count is odd).
//
// • Teams are shuffled first, so each build gives different matchups per week.
// • Home/away alternates week to week, so no team is always home.
// • Games within a week are shuffled, so no team is always listed first.

export type RoundRobinGame = { week: number; home: string; away: string };

function shuffle<T>(list: T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function roundRobin(teamIds: string[], maxWeeks = 8, random: () => number = Math.random): RoundRobinGame[] {
  if (teamIds.length < 2) return [];
  const BYE = "\u0000bye";
  const ids = shuffle(teamIds, random);
  if (ids.length % 2 !== 0) ids.push(BYE);
  const n = ids.length;
  const weeks = Math.min(n - 1, maxWeeks);
  const games: RoundRobinGame[] = [];

  for (let round = 0; round < weeks; round++) {
    const week: RoundRobinGame[] = [];
    for (let i = 0; i < n / 2; i++) {
      let home = ids[i];
      let away = ids[n - 1 - i];
      // Flip sides every other week (the fixed first spot would otherwise always be home)
      if ((round + i) % 2 === 1) [home, away] = [away, home];
      if (home !== BYE && away !== BYE) week.push({ week: round + 1, home, away });
    }
    games.push(...shuffle(week, random));
    // Circle method: keep the first spot fixed, rotate everyone else one place
    ids.splice(1, 0, ids.pop()!);
  }
  return games;
}
