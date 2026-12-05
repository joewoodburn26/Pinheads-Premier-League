// Single-elimination bracket math. With N qualifying teams the bracket has
// B = next power of two ≥ N slots; the top (B − N) seeds get a first-round bye.

export function bracketSize(teams: number): number {
  let b = 1;
  while (b < teams) b *= 2;
  return Math.max(2, b);
}

/** Standard seed order for a power-of-two bracket: 8 → [1, 8, 4, 5, 2, 7, 3, 6] */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

export function roundCount(teams: number): number {
  return Math.log2(bracketSize(teams));
}

/** Round-1 pairings: seeds per slot (null = bye). */
export function firstRound(teams: number): { slot: number; seed1: number; seed2: number | null }[] {
  const size = bracketSize(teams);
  const order = seedOrder(size);
  const out: { slot: number; seed1: number; seed2: number | null }[] = [];
  for (let i = 0; i < size / 2; i++) {
    const a = order[i * 2];
    const b = order[i * 2 + 1];
    out.push({ slot: i, seed1: Math.min(a, b), seed2: Math.max(a, b) <= teams ? Math.max(a, b) : null });
  }
  return out;
}

/**
 * How a playoff of `teams` qualifiers is laid out when it isn't a clean 2/4/8/16:
 *  - "bye":    only a few top seeds rest (Top 6 → seeds 1–2 get byes)
 *  - "playin": most teams go straight through and the lowest seeds play in
 *              for the last spots (All 10 → seeds 7–10 play for 2 spots)
 */
export function playoffFormat(teams: number) {
  const bracket = bracketSize(teams);
  const byes = bracket - teams;
  const games = teams - bracket / 2; // first-round games actually played
  const style: "none" | "bye" | "playin" = byes === 0 ? "none" : byes > games * 2 ? "playin" : "bye";
  return { bracket, byes, games, style, firstPlayInSeed: teams - games * 2 + 1 };
}

/** One line for the Playoffs tab and settings: "seeds 7–10 play in for the last 2 spots" / "top 2 seeds get a bye". */
export function describePlayoffFormat(teams: number): string {
  const f = playoffFormat(teams);
  if (f.style === "none") return "";
  if (f.style === "playin") {
    return `seeds ${f.firstPlayInSeed}–${teams} play in for the last ${f.games === 1 ? "spot" : `${f.games} spots`}`;
  }
  return f.byes === 1 ? "the top seed gets a bye" : `top ${f.byes} seeds get a bye`;
}

/** "Finals", "Semifinals", … by matches left in the round; round 1 with byes is "Play-in" or "Opening Round". */
export function roundName(round: number, teams: number): string {
  const total = roundCount(teams);
  const matches = bracketSize(teams) / 2 ** round;
  if (round === 1 && bracketSize(teams) !== teams) return playoffFormat(teams).style === "playin" ? "Play-in" : "Opening Round";
  if (round === total) return "Finals";
  if (matches === 2) return "Semifinals";
  if (matches === 4) return "Quarterfinals";
  return `Round of ${matches * 2}`;
}

/** Valid "teams qualify" choices for a league of `teamCount` teams. */
export function playoffSizeOptions(teamCount: number): number[] {
  const out: number[] = [];
  for (let n = 2; n <= teamCount; n++) out.push(n);
  return out;
}
