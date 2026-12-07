import { cache } from "react";
import { unstable_cache } from "next/cache";
import { hasSupabaseEnv, createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { coaches, pokemon, rulesHtml, schedule, seasons, stats, teamPokemon, teams } from "@/lib/mock-data";
import type { PointList, Season, Team, Pokemon, TeamPokemon, ScheduleMatch, PokemonStats, Coach, PokemonType } from "@/lib/types";

// ─── Seasons ─────────────────────────────────────────────────────────────────

export const getSeasons = cache(loadSeasons);

async function loadSeasons(): Promise<Season[]> {
  if (!hasSupabaseEnv()) return seasons;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("seasons")
    .select("*")
    .order("created_at", { ascending: false });

  return (data ?? []).map(row => ({
    id:           row.id,
    name:         row.name,
    draftBudget:  row.draft_budget,
    rosterSize:   row.roster_size ?? undefined,
    format:       row.format ?? undefined,
    playoffTeams: row.playoff_teams ?? undefined,
    pointListId:  row.point_list_id ?? undefined,
    activeSeason: row.active_season,
    archived:     row.archived,
    createdAt:    row.created_at,
  }));
}

export async function getActiveSeason(): Promise<Season> {
  const all = await getSeasons();
  return all.find(s => s.activeSeason) ?? all[0];
}

// ─── Coaches ─────────────────────────────────────────────────────────────────

export async function getCoaches(): Promise<Coach[]> {
  if (!hasSupabaseEnv()) return [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("coaches").select("*").order("name");

  return (data ?? []).map(row => ({
    id:       row.id,
    name:     row.name,
    imageUrl: row.image_url ?? null,
    bio:      row.bio ?? null,
  }));
}

// ─── Teams ───────────────────────────────────────────────────────────────────

export async function getTeams(seasonId?: string): Promise<Team[]> {
  if (!hasSupabaseEnv()) {
    return teams
      .filter(t => !seasonId || t.seasonId === seasonId)
      .map(t => ({ ...t, coach: t.coach ?? coaches.find(c => c.id === t.coachId) }));
  }
  const supabase = await createSupabaseServerClient();
  const id = seasonId ?? (await getActiveSeason()).id;
  const [{ data }, { data: results }] = await Promise.all([
    supabase.from("teams").select("*, coach:coaches(*)").eq("season_id", id),
    supabase.from("schedule_matches").select("home_team, away_team, winner, is_bye").eq("season_id", id),
  ]);

  // Records come straight from the reported regular-season results, so they're always
  // in step with the schedule (the stored wins/losses columns can go stale, e.g. after
  // the schedule is wiped). Falls back to the stored numbers if the schedule can't be read.
  const record = new Map<string, { wins: number; losses: number }>();
  for (const m of results ?? []) {
    if (!m.winner || m.is_bye) continue;
    const loser = m.home_team === m.winner ? m.away_team : m.home_team;
    const w = record.get(m.winner) ?? { wins: 0, losses: 0 };
    const l = record.get(loser) ?? { wins: 0, losses: 0 };
    w.wins++;
    l.losses++;
    record.set(m.winner, w);
    record.set(loser, l);
  }
  const recordOf = (row: { id: string; wins: number; losses: number }) =>
    results ? record.get(row.id) ?? { wins: 0, losses: 0 } : { wins: row.wins, losses: row.losses };

  return (data ?? [])
    .map(row => ({ row, rec: recordOf(row) }))
    .sort((a, b) => b.rec.wins - a.rec.wins)
    .map(({ row, rec }) => ({
    id:         row.id,
    seasonId:   row.season_id,
    coachId:    row.coach_id,
    teamName:   row.team_name,
    logoUrl:    row.logo_url ?? null,
    wins:       rec.wins,
    losses:     rec.losses,
    draftOrder: row.draft_order ?? undefined,
    acePokemonId: row.ace_pokemon_id ?? null,
    coach: row.coach
      ? { id: row.coach.id, name: row.coach.name, imageUrl: row.coach.image_url ?? null, bio: row.coach.bio ?? null }
      : undefined,
  }));
}

export async function getTeam(id: string): Promise<Team | undefined> {
  const all = await getTeams();
  return all.find(t => t.id === id);
}

// ─── Pokémon ─────────────────────────────────────────────────────────────────

// ─── Season point values ──────────────────────────────────────────────────────
// A season can override any Pokémon's points (Point Restructure / CSV import /
// "Copy Points"). Everything below uses the season's value when one exists.

// The Pokédex and season points rarely change but are used on most pages, so they're kept
// in Next's data cache instead of being re-read from Supabase on every page view.
// Anything that changes points or bans calls revalidateTag(POKEDEX_TAG); the cache
// also refreshes on its own every 10 minutes (e.g. after edits made directly in Supabase).
export const POKEDEX_TAG = "pokedex";
const POKEDEX_TTL = 600;

/** Supabase returns at most 1,000 rows per request, so read big tables in pages. */
async function readAllPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    // Throwing keeps a failed read out of the cache (callers fall back to empty)
    if (error) throw new Error(String((error as { message?: string }).message ?? error));
    if (!data) break;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

/** [pokemonId, points, banned (null = keep the Pokédex value)] */
type ListEntry = [string, number, boolean | null];

async function readListValues(listId: string): Promise<ListEntry[]> {
  const rows = await readAllPages<{ pokemon_id: string; point_value: number; banned: boolean }>((from, to) =>
    createSupabaseAdminClient()
      .from("point_list_values")
      .select("pokemon_id, point_value, banned")
      .eq("list_id", listId)
      .order("pokemon_id")
      .range(from, to),
  );
  return rows.map((r) => [r.pokemon_id, r.point_value, r.banned]);
}

const cachedListValues = unstable_cache(readListValues, ["point-list-values"], {
  tags: [POKEDEX_TAG],
  revalidate: POKEDEX_TTL,
});

const cachedSeasonValues = unstable_cache(
  async (seasonId: string): Promise<ListEntry[]> => {
    const admin = createSupabaseAdminClient();
    const { data: season, error } = await admin.from("seasons").select("point_list_id").eq("id", seasonId).single();
    if (!error && season?.point_list_id) return readListValues(season.point_list_id as string);

    // Database without point lists yet (supabase/point-lists.sql not run): old per-season points
    const rows = await readAllPages<{ pokemon_id: string; point_value: number }>((from, to) =>
      admin
        .from("season_point_values")
        .select("pokemon_id, point_value")
        .eq("season_id", seasonId)
        .order("pokemon_id")
        .range(from, to),
    ).catch(() => []);
    return rows.map((r) => [r.pokemon_id, r.point_value, null]);
  },
  ["season-point-values"],
  { tags: [POKEDEX_TAG], revalidate: POKEDEX_TTL },
);

type ListValue = { points: number; banned: boolean | null };

const toMap = (entries: ListEntry[]) => new Map<string, ListValue>(entries.map(([id, points, banned]) => [id, { points, banned }]));

const getSeasonPoints = cache(async (seasonId: string): Promise<Map<string, ListValue>> => {
  if (!hasSupabaseEnv() || !seasonId) return new Map();
  return toMap(await cachedSeasonValues(seasonId).catch(() => []));
});

function applyPoints<T extends { id: string; pointValue: number; banned?: boolean }>(mon: T, points: Map<string, ListValue>): T {
  const v = points.get(mon.id);
  if (!v) return mon;
  return { ...mon, pointValue: v.points, banned: v.banned ?? mon.banned };
}

async function applySlotPoints(slots: TeamPokemon[]): Promise<TeamPokemon[]> {
  const seasonId = slots[0]?.seasonId;
  if (!seasonId) return slots;
  const points = await getSeasonPoints(seasonId);
  if (points.size === 0) return slots;
  return slots.map((s) => (s.pokemon ? { ...s, pokemon: applyPoints(s.pokemon, points) } : s));
}

/** Pokémon with points for a season (default: the active season). */
export async function getPokemon(seasonId?: string): Promise<Pokemon[]> {
  const base = await getBasePokemon();
  const id = seasonId ?? (await getActiveSeason())?.id;
  const points = id ? await getSeasonPoints(id) : new Map<string, ListValue>();
  return points.size === 0 ? base : base.map((p) => applyPoints(p, points));
}

const cachedBasePokemon = unstable_cache(
  async (): Promise<Pokemon[]> => {
    const rows = await readAllPages<Record<string, unknown>>((from, to) =>
      createSupabaseAdminClient()
        .from("pokemon")
        .select("*")
        .order("point_value", { ascending: false })
        .order("id")
        .range(from, to),
    );
    return rows.map(mapPokemon);
  },
  ["pokedex-base"],
  { tags: [POKEDEX_TAG], revalidate: POKEDEX_TTL },
);

/** Pokémon with their base (Pokédex) points, ignoring season overrides. */
export const getBasePokemon = cache(async (): Promise<Pokemon[]> => {
  if (!hasSupabaseEnv()) return pokemon;
  return cachedBasePokemon().catch(() => [] as Pokemon[]);
});

export const getAllPokemon = getPokemon;

// ─── Point lists ─────────────────────────────────────────────────────────────

const MOCK_LIST_ID = "default";

/** Every point list and the seasons using it ([] before supabase/point-lists.sql is run). */
export const getPointLists = cache(async (): Promise<PointList[]> => {
  const allSeasons = await getSeasons();
  const using = (listId: string) =>
    allSeasons
      .filter((s) => (hasSupabaseEnv() ? s.pointListId === listId : true))
      .map((s) => ({ id: s.id, name: s.name, format: s.format, activeSeason: s.activeSeason }));
  if (!hasSupabaseEnv()) return [{ id: MOCK_LIST_ID, name: "Default", seasons: using(MOCK_LIST_ID) }];

  const { data, error } = await createSupabaseAdminClient().from("point_lists").select("id, name").order("created_at");
  if (error) return [];
  return (data ?? []).map((l) => ({ id: l.id as string, name: l.name as string, seasons: using(l.id as string) }));
});

/** Every Pokémon with this list's points and bans (Pokédex values for any it doesn't cover). */
export async function getListPokemon(listId: string): Promise<Pokemon[]> {
  const base = await getBasePokemon();
  if (!hasSupabaseEnv()) return base;
  const values = toMap(await cachedListValues(listId));
  return base.map((p) => applyPoints(p, values));
}

// ─── Team Pokémon ─────────────────────────────────────────────────────────────

export async function getTeamPokemon(seasonId: string): Promise<TeamPokemon[]> {
  if (!hasSupabaseEnv()) return teamPokemon.filter(s => s.seasonId === seasonId);
  const supabase = await createSupabaseServerClient();
  const data = await selectSlotsInOrder(supabase, "season_id", seasonId);

  return applySlotPoints((data ?? []).map(row => ({
    id:        row.id,
    seasonId:  row.season_id,
    teamId:    row.team_id,
    pokemonId: row.pokemon_id,
    pokemon: row.pokemon ? mapPokemon(row.pokemon) : undefined,
  })));
}

/** Every team's roster for a season in one query: teamId → slots (in saved order). */
export const getSeasonRosters = cache(async (seasonId: string): Promise<Map<string, TeamPokemon[]>> => {
  const map = new Map<string, TeamPokemon[]>();
  for (const slot of await getTeamPokemon(seasonId)) {
    const list = map.get(slot.teamId) ?? [];
    list.push(slot);
    map.set(slot.teamId, list);
  }
  return map;
});

export async function getRoster(teamId: string): Promise<TeamPokemon[]> {
  if (!hasSupabaseEnv()) return teamPokemon.filter(s => s.teamId === teamId);
  const supabase = await createSupabaseServerClient();
  const data = await selectSlotsInOrder(supabase, "team_id", teamId);

  return applySlotPoints((data ?? []).map(row => ({
    id:        row.id,
    seasonId:  row.season_id,
    teamId:    row.team_id,
    pokemonId: row.pokemon_id,
    pokemon: row.pokemon ? mapPokemon(row.pokemon) : undefined,
  })));
}

/**
 * Roster slots in their saved drag-and-drop order (slot_order).
 * Falls back to an unordered query if the slot_order column is missing.
 */
async function selectSlotsInOrder(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  column: "team_id" | "season_id",
  value: string,
) {
  const ordered = await supabase
    .from("team_pokemon")
    .select("*, pokemon(*)")
    .eq(column, value)
    .order("slot_order", { ascending: true, nullsFirst: false });
  if (!ordered.error) return ordered.data ?? [];

  const { data } = await supabase.from("team_pokemon").select("*, pokemon(*)").eq(column, value);
  return data ?? [];
}

// ─── Schedule ─────────────────────────────────────────────────────────────────

export async function getSchedule(seasonId: string): Promise<ScheduleMatch[]> {
  if (!hasSupabaseEnv()) return schedule.filter(m => m.seasonId === seasonId);
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("schedule_matches")
    .select("*")
    .eq("season_id", seasonId)
    .order("week")
    // Game ids are random, so this mixes up the order within each week (no team is
    // always listed first) while keeping it the same on every page load
    .order("id");

  return (data ?? []).map(row => ({
    id:       row.id,
    seasonId: row.season_id,
    week:     row.week,
    homeTeam: row.home_team,
    awayTeam: row.away_team,
    winner:   row.winner ?? null,
    bo3Score: row.bo3_score ?? null,
    homeDiff: row.home_diff ?? undefined,
    awayDiff: row.away_diff ?? undefined,
    isBye:    row.is_bye ?? false,
    replay1:  row.replay_1 ?? null,
    replay2:  row.replay_2 ?? null,
    replay3:  row.replay_3 ?? null,
  }));
}

// ─── Pokémon Stats ────────────────────────────────────────────────────────────

export async function getStats(seasonId?: string): Promise<PokemonStats[]> {
  if (!hasSupabaseEnv()) return stats.filter(r => !seasonId || r.seasonId === seasonId);
  const supabase = await createSupabaseServerClient();
  const id = seasonId ?? (await getActiveSeason()).id;
  const { data } = await supabase
    .from("pokemon_stats")
    .select("*, pokemon(*), team:teams(*)")
    .eq("season_id", id);
  const points = await getSeasonPoints(id);

  return (data ?? []).map(row => ({
    id:          row.id,
    seasonId:    row.season_id,
    pokemonId:   row.pokemon_id,
    teamId:      row.team_id ?? null,
    gamesPlayed: row.games_played,
    wins:        row.wins,
    losses:      row.losses,
    kos:         row.kos,
    deaths:      row.deaths,
    pokemon: row.pokemon ? applyPoints(mapPokemon(row.pokemon), points) : undefined,
    team: row.team
      ? {
          id:       row.team.id,
          seasonId: row.team.season_id,
          coachId:  row.team.coach_id,
          teamName: row.team.team_name,
          logoUrl:  row.team.logo_url ?? null,
          wins:     row.team.wins,
          losses:   row.team.losses,
        }
      : undefined,
  }));
}

// ─── Rules ────────────────────────────────────────────────────────────────────

export async function getRules(): Promise<string> {
  if (!hasSupabaseEnv()) return rulesHtml;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("league_rules").select("content").eq("id", "default").single();
  return data?.content ?? rulesHtml;
}

/** Rules content plus when it was last saved. */
export async function getRulesDoc(): Promise<{ content: string; updatedAt: string | null }> {
  if (!hasSupabaseEnv()) return { content: rulesHtml, updatedAt: null };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("league_rules")
    .select("content, updated_at")
    .eq("id", "default")
    .single();
  return { content: data?.content ?? rulesHtml, updatedAt: data?.updated_at ?? null };
}

// ─── Internal helper ─────────────────────────────────────────────────────────

function mapPokemon(p: Record<string, unknown>): Pokemon {
  return {
    id:             p.id as string,
    dexNumber:      p.dex_number as number,
    name:           p.name as string,
    spriteUrl:      p.sprite_url as string,
    primaryType:    p.primary_type as PokemonType,
    secondaryType:  (p.secondary_type as PokemonType) ?? null,
    hp:             p.hp as number,
    attack:         p.attack as number,
    defense:        p.defense as number,
    specialAttack:  p.special_attack as number,
    specialDefense: p.special_defense as number,
    speed:          p.speed as number,
    bst:            p.bst as number,
    pointValue:     p.point_value as number,
    legendary:      p.legendary as boolean,
    mythical:       p.mythical as boolean,
    paradox:        p.paradox as boolean,
    ultraBeast:     (p.ultra_beast as boolean) ?? false,
    banned:         (p.banned as boolean) ?? undefined,
  };
}
