import { getActiveSeason, getPokemon } from "@/lib/data";
import { DraftWorkspace, type DraftedInfo, type LoadedPlan, type LoadedRoster, type PlanContext } from "@/components/draft-workspace";
import { canEditTeam, canReport, getCurrentUser } from "@/lib/auth";
import { getMyTeam, getPlan } from "@/lib/plans";
import { getSeasonRosters, getTeams } from "@/lib/data";
import { getDominantTypeColor } from "@/lib/team-theme";
import { abilitiesOf, filterAvailable, formatLabel, moveOptions } from "@/lib/dex";

export const revalidate = 0;

export default async function DraftPage({ searchParams }: { searchParams: Promise<{ plan?: string; roster?: string }> }) {
  const season = await getActiveSeason();
  const [allPokemon, user] = await Promise.all([getPokemon(), getCurrentUser()]);

  if (!season) {
    return (
      <div className="space-y-6">
        <h1 className="text-4xl font-black">Draft Room</h1>
        <p className="text-muted-foreground">No active season found. Set an active season in Settings.</p>
      </div>
    );
  }

  // ── Format: Champions seasons only offer Pokémon that are in Champions ──
  const pokemon = filterAvailable(allPokemon, season.format);
  const abilitiesById = Object.fromEntries(pokemon.map((p) => [p.id, abilitiesOf(p)]));

  // ── Who can save plans, and to which team ──
  const myTeam = canReport(user) ? await getMyTeam(user, season.id) : undefined;
  const planContext: PlanContext = myTeam
    ? { canSave: true, teamId: myTeam.id, teamName: myTeam.teamName }
    : {
        canSave: false,
        reason: !user
          ? "Sign in to save this team as a private draft plan."
          : "Your account isn't linked to a team, so plans can't be saved yet.",
      };

  // ── Who already has each Pokémon on their roster this season ──
  const [teams, rosters] = await Promise.all([getTeams(season.id), getSeasonRosters(season.id)]);
  const draftedBy: Record<string, DraftedInfo> = {};
  for (const team of teams) {
    const slots = rosters.get(team.id) ?? [];
    const color = getDominantTypeColor(slots.flatMap((s) => (s.pokemon ? [s.pokemon] : []))).color;
    for (const slot of slots) {
      draftedBy[slot.pokemonId] ??= { teamId: team.id, teamName: team.teamName, color, mine: team.id === myTeam?.id };
    }
  }

  // ── Plan opened with "Open in Draft Room" (only for people who can see it) ──
  const { plan: planId, roster: rosterTeamId } = await searchParams;
  let initialPlan: LoadedPlan | null = null;
  if (planId) {
    const plan = await getPlan(planId);
    if (plan) {
      const team = teams.find((t) => t.id === plan.teamId);
      if (team && canEditTeam(user, team.coachId)) {
        initialPlan = { id: plan.id, name: plan.name, teamId: plan.teamId, picks: plan.picks };
      }
    }
  }

  // ── A team's current roster ("Open in Draft Room" on a team page): that team's coach, admins, owner ──
  let initialRoster: LoadedRoster | null = null;
  if (rosterTeamId && !initialPlan) {
    const team = teams.find((t) => t.id === rosterTeamId);
    if (team && canEditTeam(user, team.coachId)) {
      initialRoster = { teamId: team.id, teamName: team.teamName, picks: (rosters.get(team.id) ?? []).map((s) => s.pokemonId) };
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-black">Draft Room</h1>
        <p className="text-muted-foreground">
          Browse legal Pokémon, edit costs, and test builds against a {season.draftBudget} point budget.
        </p>
      </div>
      <DraftWorkspace
        pokemon={pokemon}
        budget={season.draftBudget}
        seasonName={season.name}
        planContext={planContext}
        initialPlan={initialPlan}
        abilitiesById={abilitiesById}
        moveOptions={moveOptions(season.format)}
        formatLabel={formatLabel(season.format)}
        draftedBy={draftedBy}
        initialRoster={initialRoster}
      />
    </div>
  );
}
