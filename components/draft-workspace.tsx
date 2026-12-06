"use client";

import { createContext, useContext, useMemo, useState, useEffect, useRef, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, X, LayoutList, LayoutGrid, ChevronUp, ChevronDown, Share2, Download, Trash2, Bookmark, Swords, Sparkles, SlidersHorizontal } from "lucide-react";
import { savePlan } from "@/lib/plan-actions";
import { PokemonSprite } from "@/components/pokemon-sprite";
import { TypeBadge } from "@/components/type-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { multiplier, pokemonTypes, pokemonTypesFor, typeColors } from "@/lib/type-chart";
import type { Pokemon, PokemonType } from "@/lib/types";
import { STAT_BAR_MAX } from "@/lib/utils";

// ─── Types ────────────────────────────────────────────────────────────────────

type ViewMode = "list" | "tier";
type SortKey = "pointValue" | "bst" | "hp" | "attack" | "defense" | "specialAttack" | "specialDefense" | "speed" | "dexNumber" | "name";
type SortDir = "asc" | "desc";
type PageSize = 25 | 50 | 100 | "ALL";

const TIER_STEP = 60;

export interface BuilderSlot {
  pokemon: Pokemon;
  note: string;
}

// ─── Stat helpers ─────────────────────────────────────────────────────────────

const STAT_KEYS: { key: keyof Pick<Pokemon, "hp" | "attack" | "defense" | "specialAttack" | "specialDefense" | "speed">; label: string }[] = [
  { key: "hp",             label: "HP"     },
  { key: "attack",         label: "Atk"    },
  { key: "defense",        label: "Def"    },
  { key: "specialAttack",  label: "Sp.Atk" },
  { key: "specialDefense", label: "Sp.Def" },
  { key: "speed",          label: "Speed"  },
];

function statColor(v: number) {
  if (v >= 150) return "bg-blue-500";
  if (v >= 120) return "bg-green-700";
  if (v >= 90)  return "bg-green-500";
  if (v >= 60)  return "bg-yellow-400";
  if (v >= 30)  return "bg-orange-400";
  return "bg-red-500";
}

function StatBar({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = Math.min(100, Math.round((value / max) * 100));
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-11 shrink-0 text-right text-muted-foreground">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full ${statColor(value)}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-8 shrink-0 font-mono font-semibold">{value}</span>
    </div>
  );
}

// ─── Sort button ──────────────────────────────────────────────────────────────

function SortBtn({ label, sortKey, current, dir, onClick }: {
  label: string; sortKey: SortKey; current: SortKey; dir: SortDir;
  onClick: (k: SortKey) => void;
}) {
  const active = current === sortKey;
  return (
    <button onClick={() => onClick(sortKey)}
      className={`flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors ${active ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/80"}`}>
      {label}
      {active ? (dir === "desc" ? <ChevronDown size={12} /> : <ChevronUp size={12} />) : null}
    </button>
  );
}

// ─── Drafted Pokémon (on a team's roster this season) ─────────────────────────

/** Who has a Pokémon on their roster in the active season. */
export type DraftedInfo = { teamId: string; teamName: string; color: string; mine: boolean };
const DraftedContext = createContext<Record<string, DraftedInfo>>({});
/** Team whose roster was opened in the builder: its own Pokémon aren't flagged there */
const LoadedTeamContext = createContext<string | null>(null);
const useDrafted = (id: string) => useContext(DraftedContext)[id];

function DraftedBadge({ info, compact = false }: { info: DraftedInfo; compact?: boolean }) {
  const label = info.mine ? "On your team" : compact ? info.teamName : `Drafted · ${info.teamName}`;
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 truncate rounded-full border font-bold ${compact ? "px-1.5 py-0 text-[9px]" : "px-2 py-0.5 text-[11px]"}`}
      style={{ borderColor: `${info.color}aa`, background: `${info.color}26`, color: info.mine ? undefined : "#fff" }}
      title={info.mine ? "On your roster" : `Drafted by ${info.teamName}`}
    >
      <span className="size-1.5 shrink-0 rounded-full" style={{ background: info.color }} />
      <span className="truncate">{label}</span>
    </span>
  );
}

// ─── Tier cell ────────────────────────────────────────────────────────────────

function TierCell({ mon, inBuilder, onToggle }: {
  mon: Pokemon; inBuilder: boolean; onToggle: () => void;
}) {
  const types = pokemonTypesFor(mon);
  const drafted = useDrafted(mon.id);
  return (
    <div onClick={onToggle}
      className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-center cursor-pointer transition-colors ${
        inBuilder ? "border-primary bg-primary/10 ring-1 ring-primary" : "bg-card hover:border-primary/40 hover:bg-muted/30"
      } ${drafted && !inBuilder && !drafted.mine ? "opacity-60 hover:opacity-100" : ""}`}
      title={`${inBuilder ? `Remove ${mon.name}` : `Add ${mon.name}`}${drafted ? (drafted.mine ? " · on your team" : ` · drafted by ${drafted.teamName}`) : ""}`}
    >
      <PokemonSprite src={mon.spriteUrl} name={mon.name} size={48} stillOnTouch className="size-12" />
      <p className="text-xs font-semibold leading-tight">{mon.name}</p>
      <div className="flex flex-wrap justify-center gap-0.5">
        {types.map((t) => <TypeBadge key={t} type={t} />)}
      </div>
      {drafted && <DraftedBadge info={drafted} compact />}
      {inBuilder && <p className="text-[10px] text-primary font-bold">✓</p>}
    </div>
  );
}

/** In the Team Builder: warn when a picked Pokémon is already on another team. */
function BuilderDraftedNote({ id }: { id: string }) {
  const drafted = useDrafted(id);
  const loadedTeam = useContext(LoadedTeamContext);
  if (!drafted || drafted.mine || drafted.teamId === loadedTeam) return null;
  return (
    <p className="truncate rounded px-1.5 py-0.5 text-[10px] font-semibold text-amber-300" style={{ background: `${drafted.color}22` }}>
      ⚠ Drafted by {drafted.teamName}
    </p>
  );
}

// ─── Coverage map ─────────────────────────────────────────────────────────────

export function CoverageMap({ slots }: { slots: BuilderSlot[] }) {
  const pokemon = slots.map(s => s.pokemon);

  const coverage = useMemo(() => {
    return pokemonTypes.map(defType => {
      // How many of our Pokémon can hit this type super effectively
      const hits = pokemon.filter(mon =>
        pokemonTypesFor(mon).some(atkType => {
              return multiplier(atkType, [defType]) > 1;
        })
      ).length;
      // How many of our Pokémon are weak to this type
      const weakTo = pokemon.filter(mon => {
          return multiplier(defType, pokemonTypesFor(mon)) > 1;
      }).length;
      return { type: defType, hits, weakTo };
    });
  }, [pokemon]);

  if (pokemon.length === 0) return (
    <p className="text-xs text-muted-foreground italic">Add Pokémon to see coverage</p>
  );

  return (
    <div className="grid grid-cols-6 gap-1">
      {coverage.map(({ type, hits, weakTo }) => {
        const bg = hits >= 3 ? "bg-green-500/30 border-green-500/50" :
                   hits >= 1 ? "bg-green-500/10 border-green-500/20" :
                   "bg-muted/30 border-border";
        const weakBadge = weakTo >= 3 ? "text-red-400 font-black" :
                          weakTo >= 2 ? "text-orange-400 font-bold" :
                          weakTo === 1 ? "text-yellow-400" : "text-muted-foreground";
        return (
          <div key={type} className={`rounded border p-1 text-center ${bg}`} title={`${type}: ${hits} hits, ${weakTo} weak`}>
            <p className="text-[9px] font-semibold truncate" style={{ color: typeColors[type] }}>{type.slice(0, 3)}</p>
            <p className="text-[10px] font-bold text-green-400">{hits > 0 ? `↑${hits}` : "—"}</p>
            <p className={`text-[10px] ${weakBadge}`}>{weakTo > 0 ? `↓${weakTo}` : ""}</p>
          </div>
        );
      })}
    </div>
  );
}

// ─── Role balance ─────────────────────────────────────────────────────────────

export function RoleBalance({ slots }: { slots: BuilderSlot[] }) {
  const pokemon = slots.map(s => s.pokemon);
  if (pokemon.length === 0) return <p className="text-xs text-muted-foreground italic">No Pokémon added</p>;

  const roles = pokemon.map(mon => {
    const stats = { atk: mon.attack, spA: mon.specialAttack, def: mon.defense, spD: mon.specialDefense };
    const maxStat = Math.max(stats.atk, stats.spA, stats.def, stats.spD);
    if (maxStat === stats.atk) return "Physical";
    if (maxStat === stats.spA) return "Special";
    return "Defensive";
  });

  const counts = {
    Physical: roles.filter(r => r === "Physical").length,
    Special:  roles.filter(r => r === "Special").length,
    Defensive:roles.filter(r => r === "Defensive").length,
  };
  const total = pokemon.length;

  return (
    <div className="space-y-1.5">
      {(["Physical", "Special", "Defensive"] as const).map(role => {
        const count = counts[role];
        const pct = Math.round(count / total * 100);
        const color = role === "Physical" ? "bg-red-500" : role === "Special" ? "bg-blue-500" : "bg-green-600";
        return (
          <div key={role} className="flex items-center gap-2 text-xs">
            <span className="w-16 shrink-0 text-muted-foreground">{role}</span>
            <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
              <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
            </div>
            <span className="w-6 text-right font-bold">{count}</span>
          </div>
        );
      })}
    </div>
  );
}

// ─── Threat score ─────────────────────────────────────────────────────────────

export function ThreatScore({ slots }: { slots: BuilderSlot[] }) {
  const pokemon = slots.map(s => s.pokemon);
  if (pokemon.length === 0) return <p className="text-xs text-muted-foreground italic">No Pokémon added</p>;

  const weaknessCounts = pokemonTypes.map(type => ({
    type,
    count: pokemon.filter(mon => {
      return multiplier(type, pokemonTypesFor(mon)) > 1;
    }).length,
  })).filter(r => r.count > 0).sort((a, b) => b.count - a.count).slice(0, 5);

  return (
    <div className="space-y-1.5">
      {weaknessCounts.map(({ type, count }) => (
        <div key={type} className="flex items-center gap-2 text-xs">
          <TypeBadge type={type} />
          <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
            <div className="h-full rounded-full bg-red-500/70"
              style={{ width: `${Math.min(100, count / pokemon.length * 100)}%` }} />
          </div>
          <span className={`w-6 text-right font-bold ${count >= 3 ? "text-red-400" : count >= 2 ? "text-orange-400" : "text-yellow-400"}`}>
            {count}
          </span>
        </div>
      ))}
    </div>
  );
}

// ─── Speed tiers ──────────────────────────────────────────────────────────────

export function SpeedTiers({ slots }: { slots: BuilderSlot[] }) {
  const pokemon = slots.map(s => s.pokemon);
  if (pokemon.length === 0) return <p className="text-xs text-muted-foreground italic">No Pokémon added</p>;

  const sorted = [...pokemon].sort((a, b) => b.speed - a.speed);
  const maxSpe = sorted[0].speed;

  return (
    <div className="space-y-1.5">
      {sorted.map((mon, i) => (
        <div key={mon.id} className="flex items-center gap-2 text-xs">
          <span className="w-4 text-muted-foreground">{i + 1}</span>
          <PokemonSprite src={mon.spriteUrl} name={mon.name} size={16} stillOnTouch className="size-4" />
          <span className="w-20 truncate font-medium">{mon.name}</span>
          <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
            <div className="h-full rounded-full bg-yellow-400"
              style={{ width: `${Math.round(mon.speed / maxSpe * 100)}%` }} />
          </div>
          <span className="w-8 text-right font-bold">{mon.speed}</span>
        </div>
      ))}
    </div>
  );
}

// ─── URL encoding ─────────────────────────────────────────────────────────────

function encodeTeam(slots: BuilderSlot[]): string {
  const data = slots.map(s => ({
    id: s.pokemon.id,
    note: s.note,
  }));
  return btoa(JSON.stringify(data));
}

function decodeTeam(encoded: string, allPokemon: Pokemon[]): BuilderSlot[] {
  try {
    const data = JSON.parse(atob(encoded)) as { id: string; note: string }[];
    return data.flatMap(({ id, note }) => {
      const mon = allPokemon.find(p => p.id === id);
      return mon ? [{ pokemon: mon, note }] : [];
    });
  } catch {
    return [];
  }
}

// ─── PDF export ───────────────────────────────────────────────────────────────

export function exportToPdf(slots: BuilderSlot[], budget: number, seasonName?: string) {
  const used    = slots.reduce((sum, s) => sum + s.pokemon.pointValue, 0);
  const avgBst  = Math.round(slots.reduce((s, b) => s + b.pokemon.bst, 0) / Math.max(1, slots.length));
  const date    = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  // Type coverage: count how many mons cover each type offensively
  const allTypes = ["Normal","Fire","Water","Electric","Grass","Ice","Fighting","Poison","Ground","Flying","Psychic","Bug","Rock","Ghost","Dragon","Dark","Steel","Fairy"];
  const typeColorMap: Record<string, string> = {
    Normal:"#9099A1",Fire:"#FF9C54",Water:"#4D90D5",Electric:"#F3D23B",Grass:"#63BB5B",
    Ice:"#74CEC0",Fighting:"#CE4069",Poison:"#AB6AC8",Ground:"#D97746",Flying:"#89AAE3",
    Psychic:"#F97176",Bug:"#90C12C",Rock:"#C9B78B",Ghost:"#5269AC",Dragon:"#0A6DC4",
    Dark:"#5A5366",Steel:"#5A8EA1",Fairy:"#EC8FE6",
  };

  // Speed tiers sorted
  const bySpeed = [...slots].sort((a, b) => b.pokemon.speed - a.pokemon.speed);
  const maxSpeed = bySpeed[0]?.pokemon.speed ?? 1;

  // Role breakdown
  const roles = slots.map(({ pokemon: mon }) => {
    const max = Math.max(mon.attack, mon.specialAttack, mon.defense, mon.specialDefense);
    if (max === mon.attack)        return "Physical";
    if (max === mon.specialAttack) return "Special";
    return "Defensive";
  });
  const roleCount = { Physical: roles.filter(r => r === "Physical").length, Special: roles.filter(r => r === "Special").length, Defensive: roles.filter(r => r === "Defensive").length };

  // Stat bar helper
  function bar(val: number, max: number, color: string): string {
    const pct = Math.min(100, Math.round((val / max) * 100));
    return `<div style="display:flex;align-items:center;gap:6px;margin:2px 0;">
      <div style="width:100%;height:5px;background:#333;border-radius:3px;overflow:hidden;">
        <div style="width:${pct}%;height:100%;background:${color};border-radius:3px;"></div>
      </div>
      <span style="font-size:10px;width:24px;text-align:right;color:#ccc;">${val}</span>
    </div>`;
  }

  function statColor(v: number): string {
    if (v >= 150) return "#60a5fa";
    if (v >= 120) return "#4ade80";
    if (v >= 90)  return "#86efac";
    if (v >= 60)  return "#facc15";
    if (v >= 30)  return "#fb923c";
    return "#f87171";
  }

  const html = `<!DOCTYPE html>
<html>
<head>
  <title>PPL Draft Team Sheet</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Segoe UI', system-ui, sans-serif; background: #0f1117; color: #e2e8f0; padding: 32px; }

    /* Header */
    .header { margin-bottom: 28px; padding-bottom: 20px; border-bottom: 2px solid #1e293b; }
    .league-label { font-size: 11px; font-weight: 700; letter-spacing: .25em; color: #f97316; text-transform: uppercase; margin-bottom: 6px; }
    .title { font-size: 36px; font-weight: 900; line-height: 1; margin-bottom: 6px; }
    .title span { color: #dc2626; }
    .title span.league { color: #f97316; }
    .subtitle { font-size: 13px; color: #64748b; }

    /* Summary bar */
    .summary-bar { display: flex; gap: 24px; background: #1e293b; border-radius: 12px; padding: 16px 24px; margin-bottom: 28px; }
    .summary-item { text-align: center; }
    .summary-item .val { font-size: 28px; font-weight: 900; color: #f97316; line-height: 1; }
    .summary-item .lbl { font-size: 11px; color: #64748b; margin-top: 2px; }

    /* Pokemon grid */
    .pokemon-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 28px; }
    .poke-card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 12px; text-align: center; }
    .poke-card img { width: 72px; height: 72px; object-fit: contain; image-rendering: pixelated; }
    .poke-name { font-weight: 800; font-size: 13px; margin: 6px 0 2px; }
    .poke-pts { font-size: 22px; font-weight: 900; color: #f97316; line-height: 1; margin-bottom: 4px; }
    .poke-pts span { font-size: 11px; font-weight: 500; color: #64748b; }
    .types { display: flex; gap: 4px; justify-content: center; flex-wrap: wrap; margin: 6px 0; }
    .type-badge { font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 4px; color: white; text-transform: uppercase; }
    .bst-row { font-size: 10px; color: #f97316; font-weight: 700; margin: 6px 0 4px; }
    .note { font-size: 10px; color: #94a3b8; margin-top: 8px; font-style: italic; text-align: left; border-top: 1px solid #334155; padding-top: 6px; }

    /* Bottom sections */
    .bottom-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; margin-bottom: 20px; }
    .section { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 14px; }
    .section-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .1em; color: #f97316; margin-bottom: 10px; }

    /* Speed tiers */
    .speed-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 11px; }
    .speed-rank { color: #64748b; width: 14px; }
    .speed-name { width: 80px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .speed-bar-wrap { flex: 1; height: 5px; background: #334155; border-radius: 3px; overflow: hidden; }
    .speed-bar { height: 100%; background: #facc15; border-radius: 3px; }
    .speed-val { color: #ccc; width: 28px; text-align: right; }

    /* Role balance */
    .role-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 11px; }
    .role-name { width: 70px; color: #94a3b8; }
    .role-bar-wrap { flex: 1; height: 8px; background: #334155; border-radius: 4px; overflow: hidden; }
    .role-count { color: #e2e8f0; font-weight: 700; width: 16px; text-align: right; }

    /* Type coverage */
    .type-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
    .type-cell { border-radius: 4px; padding: 3px 2px; text-align: center; }
    .type-cell .tn { font-size: 8px; font-weight: 700; }
    .type-cell .tc { font-size: 9px; font-weight: 900; }

    @media print {
      body { padding: 16px; background: #0f1117 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>

  <!-- Header -->
  <div class="header">
    <div class="league-label">Pokémon Draft League</div>
    <div class="title"><span>Pinheads</span> Premier <span class="league">League</span></div>
    <div class="subtitle">Draft Team Sheet &nbsp;·&nbsp; ${seasonName ?? "Draft Room"} &nbsp;·&nbsp; ${slots.length} Pokémon &nbsp;·&nbsp; ${date}</div>
  </div>

  <!-- Summary bar -->
  <div class="summary-bar">
    <div class="summary-item"><div class="val">${used}</div><div class="lbl">Points Used</div></div>
    <div class="summary-item"><div class="val" style="color:${used > budget ? "#f87171" : "#4ade80"}">${budget - used}</div><div class="lbl">Points Left</div></div>
    <div class="summary-item"><div class="val">${slots.length}</div><div class="lbl">Pokémon</div></div>
    <div class="summary-item"><div class="val">${avgBst}</div><div class="lbl">Avg BST</div></div>
    <div class="summary-item"><div class="val">${bySpeed[0]?.pokemon.speed ?? "—"}</div><div class="lbl">Fastest Speed</div></div>
  </div>

  <!-- Pokémon grid -->
  <div class="pokemon-grid">
    ${slots.map(({ pokemon: mon, note }) => {
      const types = [mon.primaryType, mon.secondaryType].filter(Boolean) as PokemonType[];
      const typeHtml = types.map(t => `<span class="type-badge" style="background:${typeColorMap[t]}">${t}</span>`).join("");
      return `
        <div class="poke-card">
          <img src="${mon.spriteUrl}" alt="${mon.name}" />
          <div class="poke-name">${mon.name}</div>
          <div class="poke-pts">${mon.pointValue}<span>pts</span></div>
          <div class="types">${typeHtml}</div>
          ${bar(mon.hp,             STAT_BAR_MAX, statColor(mon.hp))}
          ${bar(mon.attack,         STAT_BAR_MAX, statColor(mon.attack))}
          ${bar(mon.defense,        STAT_BAR_MAX, statColor(mon.defense))}
          ${bar(mon.specialAttack,  STAT_BAR_MAX, statColor(mon.specialAttack))}
          ${bar(mon.specialDefense, STAT_BAR_MAX, statColor(mon.specialDefense))}
          ${bar(mon.speed,          STAT_BAR_MAX, statColor(mon.speed))}
          <div class="bst-row">BST ${mon.bst}</div>
          ${note ? `<div class="note">${note}</div>` : ""}
        </div>
      `;
    }).join("")}
  </div>

  <!-- Bottom: Speed tiers, Role balance, Type coverage -->
  <div class="bottom-grid">

    <!-- Speed tiers -->
    <div class="section">
      <div class="section-title">⚡ Speed Tiers</div>
      ${bySpeed.map((s, i) => `
        <div class="speed-row">
          <span class="speed-rank">${i + 1}</span>
          <img src="${s.pokemon.spriteUrl}" width="16" height="16" style="object-fit:contain;" />
          <span class="speed-name">${s.pokemon.name}</span>
          <div class="speed-bar-wrap"><div class="speed-bar" style="width:${Math.round(s.pokemon.speed / maxSpeed * 100)}%"></div></div>
          <span class="speed-val">${s.pokemon.speed}</span>
        </div>
      `).join("")}
    </div>

    <!-- Role balance -->
    <div class="section">
      <div class="section-title">⚔️ Role Balance</div>
      ${[
        { role: "Physical",  color: "#f87171", count: roleCount.Physical  },
        { role: "Special",   color: "#60a5fa", count: roleCount.Special   },
        { role: "Defensive", color: "#4ade80", count: roleCount.Defensive },
      ].map(({ role, color, count }) => `
        <div class="role-row">
          <span class="role-name">${role}</span>
          <div class="role-bar-wrap">
            <div style="width:${Math.round(count / slots.length * 100)}%;height:100%;background:${color};border-radius:4px;"></div>
          </div>
          <span class="role-count">${count}</span>
        </div>
      `).join("")}

      <div style="margin-top:16px;">
        <div class="section-title" style="margin-bottom:6px;">📝 Notes</div>
        ${slots.filter(s => s.note).map(({ pokemon: mon, note }) =>
          `<div style="font-size:10px;margin-bottom:4px;color:#94a3b8;"><span style="color:#e2e8f0;font-weight:700;">${mon.name}:</span> ${note}</div>`
        ).join("") || `<div style="font-size:10px;color:#475569;font-style:italic;">No notes added.</div>`}
      </div>
    </div>

    <!-- Type coverage -->
    <div class="section">
      <div class="section-title">🗺️ Type Coverage</div>
      <div class="type-grid">
        ${allTypes.map(type => {
          const color = typeColorMap[type];
          return `
            <div class="type-cell" style="background:${color}22;border:1px solid ${color}44;">
              <div class="tn" style="color:${color}">${type.slice(0,3).toUpperCase()}</div>
            </div>
          `;
        }).join("")}
      </div>
      <div style="font-size:10px;color:#475569;margin-top:8px;">Your team's type spread</div>
    </div>

  </div>

</body>
</html>`;

  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => { win.print(); }, 600);
}

// ─── Team Builder sidebar ─────────────────────────────────────────────────────

function TeamBuilder({
  slots, onRemove, onNoteChange, onClear, budget, seasonName, planPanel, inSheet = false,
}: {
  /** Shown in the phone slide-up sheet (no sticky columns) */
  inSheet?: boolean;
  /** Save-plan controls (shown when the member can save plans) */
  planPanel?: React.ReactNode;
  slots: BuilderSlot[];
  onRemove: (id: string) => void;
  onNoteChange: (id: string, note: string) => void;
  onClear: () => void;
  budget: number;
  seasonName?: string;
}) {
  const [shareMsg, setShareMsg] = useState("");
  const used    = slots.reduce((s, b) => s + b.pokemon.pointValue, 0);
  const avgBst  = slots.length ? Math.round(slots.reduce((s, b) => s + b.pokemon.bst, 0) / slots.length) : 0;
  const pctUsed = Math.min(100, Math.round(used / budget * 100));
  const overBudget = used > budget;

  function handleShare() {
    const encoded = encodeTeam(slots);
    const url = `${window.location.origin}${window.location.pathname}?team=${encoded}`;
    navigator.clipboard.writeText(url).then(() => {
      setShareMsg("Link copied!");
      setTimeout(() => setShareMsg(""), 2000);
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      {/* LEFT — team list, sticky */}
      <div className={`${inSheet ? "" : "sticky top-[100px]"} space-y-3`}>
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-black">Team Builder</h2>
            <div className="flex gap-1.5">
              <button onClick={handleShare} title="Copy shareable link"
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                <Share2 size={15} />
              </button>
              <button onClick={() => exportToPdf(slots, budget, seasonName)} title="Export as PDF"
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                <Download size={15} />
              </button>
              {slots.length > 0 && (
                <button onClick={onClear} title="Clear team"
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/20 hover:text-destructive transition-colors">
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          </div>
          {shareMsg && <p className="text-xs text-green-400">{shareMsg}</p>}
          {planPanel}
          <p className="text-xs text-muted-foreground">Click any Pokémon to add · click again to remove</p>

          {/* Budget bar */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Budget</span>
              <span className={`font-bold ${overBudget ? "text-red-400" : ""}`}>{used} / {budget} pts</span>
            </div>
            <div className="h-2.5 rounded-full bg-muted overflow-hidden">
              <div className={`h-full rounded-full transition-all ${overBudget ? "bg-red-500" : pctUsed > 80 ? "bg-yellow-400" : "bg-green-500"}`}
                style={{ width: `${pctUsed}%` }} />
            </div>
          </div>

          {/* Stats summary */}
          <div className="grid grid-cols-3 gap-2 text-center text-sm">
            <div className="rounded-md bg-muted p-2">
              <p className="text-lg font-black">{slots.length}</p>
              <p className="text-xs text-muted-foreground">Pokémon</p>
            </div>
            <div className="rounded-md bg-muted p-2">
              <p className={`text-lg font-black ${overBudget ? "text-red-400" : ""}`}>{budget - used}</p>
              <p className="text-xs text-muted-foreground">Pts left</p>
            </div>
            <div className="rounded-md bg-muted p-2">
              <p className="text-lg font-black">{avgBst}</p>
              <p className="text-xs text-muted-foreground">Avg BST</p>
            </div>
          </div>

          {/* Pokémon list — 2 per row */}
          <div className="grid grid-cols-2 gap-2">
            {slots.length === 0 && (
              <p className="col-span-2 text-xs text-muted-foreground italic">No Pokémon added yet</p>
            )}
            {slots.map(({ pokemon: mon, note }) => (
              <div key={mon.id} className="rounded-lg border bg-muted/30 p-2 space-y-1.5">
                <BuilderDraftedNote id={mon.id} />
                <div className="flex items-center gap-1.5">
                  <PokemonSprite src={mon.spriteUrl} name={mon.name} size={28} stillOnTouch className="size-7 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold truncate">{mon.name}</p>
                    <div className="flex items-center gap-1 flex-wrap">
                      {pokemonTypesFor(mon).map(t => <TypeBadge key={t} type={t} />)}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="text-xs font-bold text-primary">{mon.pointValue}pts</span>
                    <button onClick={() => onRemove(mon.id)}
                      className="rounded p-0.5 text-muted-foreground hover:bg-destructive/20 hover:text-destructive transition-colors">
                      <X size={12} />
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  placeholder="Notes…"
                  value={note}
                  onChange={e => onNoteChange(mon.id, e.target.value)}
                  className="w-full rounded border bg-background px-2 py-1 text-xs text-muted-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* RIGHT — analytics, sticky */}
      <div className={`${inSheet ? "" : "sticky top-[100px]"} space-y-3`}>
        <Card className="p-4 space-y-2">
          <h3 className="font-bold text-sm">Type Coverage</h3>
          <p className="text-xs text-muted-foreground">↑ = your hits · ↓ = your weaknesses</p>
          <CoverageMap slots={slots} />
        </Card>

        <Card className="p-4 space-y-2">
          <h3 className="font-bold text-sm">Role Balance</h3>
          <RoleBalance slots={slots} />
        </Card>

        <Card className="p-4 space-y-2">
          <h3 className="font-bold text-sm">Top Threats</h3>
          <p className="text-xs text-muted-foreground">Types that hit the most of your team</p>
          <ThreatScore slots={slots} />
        </Card>

        <Card className="p-4 space-y-2">
          <h3 className="font-bold text-sm">Speed Tiers</h3>
          <SpeedTiers slots={slots} />
        </Card>
      </div>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

// ─── Save plan panel ──────────────────────────────────────────────────────────

export type PlanContext = {
  /** Signed in and linked to a team this season */
  canSave: boolean;
  teamId?: string;
  teamName?: string;
  /** Why saving isn't available (shown as a hint) */
  reason?: string;
};

export type LoadedPlan = { id: string; name: string; teamId: string; picks: { id: string; note: string }[] };
/** A team's current roster, opened from its team page to try swaps */
export type LoadedRoster = { teamId: string; teamName: string; picks: string[] };

function PlanPanel({
  slots, context, loaded, onLoadedChange,
}: {
  slots: BuilderSlot[];
  context: PlanContext;
  loaded: LoadedPlan | null;
  onLoadedChange: (plan: LoadedPlan | null) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const [pending, startTransition] = useTransition();

  if (!context.canSave && !loaded) {
    return context.reason ? <p className="text-xs text-muted-foreground">{context.reason}</p> : null;
  }

  const picks = slots.map((s) => ({ id: s.pokemon.id, note: s.note }));

  function save(planId: string | null, planName: string) {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await savePlan({ planId, name: planName, picks });
        if (result.error || !result.id) return setMessage({ ok: false, text: result.error ?? "Couldn't save the plan." });
        const teamId = result.teamId ?? loaded?.teamId ?? context.teamId ?? "";
        onLoadedChange({ id: result.id, name: planName, teamId, picks });
        setOpen(false);
        setName("");
        setMessage({ ok: true, text: planId ? `✓ Saved changes to “${planName}”` : `✓ Saved “${planName}”`, href: `/teams/${teamId}/plans/${result.id}` });
        router.refresh();
      } catch {
        setMessage({ ok: false, text: "Couldn't save the plan. Try again." });
      }
    });
  }

  return (
    <div className="space-y-2 rounded-lg border border-blue-500/30 bg-blue-500/5 p-2.5">
      {loaded ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">Editing plan</span>
          <span className="font-bold">“{loaded.name}”</span>
          <button onClick={() => { onLoadedChange(null); setMessage(null); }} className="ml-auto text-muted-foreground underline hover:text-foreground">
            Stop editing
          </button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Plans save privately to <span className="font-semibold text-foreground">{context.teamName}</span>.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {loaded && (
          <Button onClick={() => save(loaded.id, loaded.name)} disabled={pending || slots.length === 0} className="h-8 px-3 text-xs">
            <Bookmark size={13} className="mr-1.5" /> {pending ? "Saving…" : "Save changes"}
          </Button>
        )}
        {context.canSave && (
          <Button variant="secondary" onClick={() => setOpen((o) => !o)} disabled={pending || slots.length === 0} className="h-8 px-3 text-xs">
            <Bookmark size={13} className="mr-1.5" /> {loaded ? "Save as new plan" : "Save plan"}
          </Button>
        )}
      </div>

      {open && (
        <form
          className="flex gap-2"
          onSubmit={(e) => { e.preventDefault(); save(null, name); }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Plan name, e.g. Plan A: Rain team" className="h-8 text-xs" autoFocus maxLength={80} />
          <Button disabled={pending || !name.trim()} className="h-8 shrink-0 px-3 text-xs">{pending ? "Saving…" : "Save"}</Button>
        </form>
      )}

      {message && (
        <p className={`text-xs ${message.ok ? "text-green-400" : "text-red-400"}`}>
          {message.text}
          {message.href && <> · <Link href={message.href} className="underline">View plan</Link></>}
        </p>
      )}
    </div>
  );
}

export type MoveOption = { id: string; name: string; type: PokemonType };

const EMPTY_ABILITIES: Record<string, string[]> = {};
const EMPTY_MOVES: MoveOption[] = [];
const EMPTY_DRAFTED: Record<string, DraftedInfo> = {};

export function DraftWorkspace({
  pokemon, budget, seasonName, planContext, initialPlan, abilitiesById = EMPTY_ABILITIES, moveOptions = EMPTY_MOVES, formatLabel,
  draftedBy = EMPTY_DRAFTED, initialRoster = null,
}: {
  pokemon: Pokemon[];
  budget: number;
  seasonName?: string;
  planContext?: PlanContext;
  /** Plan opened with "Open in Draft Room" */
  initialPlan?: LoadedPlan | null;
  /** Pokémon id → abilities (shown on list cards, searchable) */
  abilitiesById?: Record<string, string[]>;
  /** Moves learnable in the season's format (move search suggestions) */
  moveOptions?: MoveOption[];
  formatLabel?: string;
  /** Pokémon on a roster this season: id → team */
  draftedBy?: Record<string, DraftedInfo>;
  /** Team roster to start the builder with */
  initialRoster?: LoadedRoster | null;
}) {
  // ── Drafted filter ──
  const [draftFilter, setDraftFilter] = useState<"all" | "available" | "drafted">("all");
  // ── Move + ability search ──
  const [abilityQuery, setAbilityQuery] = useState("");
  const [moveInput, setMoveInput] = useState("");
  const [selectedMoves, setSelectedMoves] = useState<MoveOption[]>([]);
  const [moveMatches, setMoveMatches] = useState<Set<string> | null>(null);
  const [moveLoading, setMoveLoading] = useState(false);
  const [moveError, setMoveError] = useState("");
  const allAbilities = useMemo(
    () => [...new Set(Object.values(abilitiesById).flat())].sort((a, b) => a.localeCompare(b)),
    [abilitiesById],
  );

  useEffect(() => {
    if (selectedMoves.length === 0) { setMoveMatches(null); return; }
    let cancelled = false;
    setMoveLoading(true);
    setMoveError("");
    fetch(`/api/move-search?moves=${selectedMoves.map(m => m.id).join(",")}`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: { ids: string[] }) => { if (!cancelled) setMoveMatches(new Set(data.ids)); })
      .catch(() => { if (!cancelled) setMoveError("Move search failed. Try again."); })
      .finally(() => { if (!cancelled) setMoveLoading(false); });
    return () => { cancelled = true; };
  }, [selectedMoves]);

  function addMove(raw: string) {
    const q = raw.trim().toLowerCase();
    if (!q) return;
    const match =
      moveOptions.find(m => m.name.toLowerCase() === q) ??
      moveOptions.find(m => m.name.toLowerCase().startsWith(q));
    if (!match) { setMoveError(`No move called “${raw.trim()}” in this format.`); return; }
    setMoveError("");
    setMoveInput("");
    setPage(1);
    setSelectedMoves(prev => (prev.some(m => m.id === match.id) || prev.length >= 4 ? prev : [...prev, match]));
  }

  const [loadedPlan, setLoadedPlan] = useState<LoadedPlan | null>(initialPlan ?? null);
  const legal = useMemo(
    () => pokemon.filter((m) => !m.banned && !m.legendary && !m.mythical && !m.paradox),
    [pokemon]
  );

  // ── Filters ──
  const [query,   setQuery]   = useState("");
  const [types,   setTypes]   = useState<PokemonType[]>([]);
  // Point values to show (nothing shows until one is picked, or a name is searched)
  const [pts,       setPts]       = useState<Set<number>>(new Set());
  const [rangeMode, setRangeMode] = useState(false);
  const [anchor,    setAnchor]    = useState<number | null>(null);

  // ── Sort ──
  const [sortKey, setSortKey] = useState<SortKey>("dexNumber");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  // ── Pagination ──
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const [page,     setPage]     = useState(1);

  // ── View ──
  const [view, setView] = useState<ViewMode>("list");
  // Tier view draws this many Pokémon, then "Show more"
  const [tierLimit, setTierLimit] = useState(TIER_STEP);
  // Phone-only UI state
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Sticky offsets: the site header's height changes with screen width, the team bar only shows below desktop width
  const barRef = useRef<HTMLDivElement>(null);
  const [headerH, setHeaderH] = useState(0);
  const [barH, setBarH] = useState(0);
  useEffect(() => {
    const header = document.querySelector("header");
    const measure = () => {
      setHeaderH(header ? Math.round(header.getBoundingClientRect().height) : 0);
      setBarH(barRef.current ? barRef.current.offsetHeight : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (header) ro.observe(header);
    if (barRef.current) ro.observe(barRef.current);
    window.addEventListener("resize", measure);
    return () => { ro.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  // ── Builder state ──
  const [slots, setSlots] = useState<BuilderSlot[]>([]);

  // ── Load a saved plan ("Open in Draft Room") ──
  useEffect(() => {
    if (!initialPlan) return;
    const byId = new Map(pokemon.map(p => [p.id, p]));
    const loaded = initialPlan.picks.flatMap(({ id, note }) => {
      const mon = byId.get(id);
      return mon ? [{ pokemon: mon, note: note ?? "" }] : [];
    });
    setSlots(loaded);
  }, [initialPlan, pokemon]);

  // ── Load a team's current roster ("Open in Draft Room" on a team page) ──
  const [rosterNotice, setRosterNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!initialRoster || initialPlan) return;
    const byId = new Map(pokemon.map(p => [p.id, p]));
    const loaded = initialRoster.picks.flatMap(id => {
      const mon = byId.get(id);
      return mon ? [{ pokemon: mon, note: "" }] : [];
    });
    setSlots(loaded);
    const missing = initialRoster.picks.length - loaded.length;
    setRosterNotice(
      `Loaded ${initialRoster.teamName}${/s$/i.test(initialRoster.teamName) ? "'" : "'s"} roster. Try swaps here; the real roster isn't changed.` +
        (missing > 0 ? ` ${missing} Pokémon not in this season's format ${missing === 1 ? "was" : "were"} left out.` : ""),
    );
  }, [initialRoster, initialPlan, pokemon]);

  // ── Load team from URL on mount ──
  useEffect(() => {
    if (initialPlan || initialRoster) return;
    const params = new URLSearchParams(window.location.search);
    const encoded = params.get("team");
    if (encoded) {
      const loaded = decodeTeam(encoded, pokemon);
      if (loaded.length > 0) setSlots(loaded);
    }
  }, [pokemon, initialPlan, initialRoster]);

  // ── Load picks from Randomizer (sessionStorage) ──
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("randomizer_picks");
      if (!raw) return;
      const ids: string[] = JSON.parse(raw);
      sessionStorage.removeItem("randomizer_picks");
      const loaded = ids.flatMap(id => {
        const mon = pokemon.find(p => p.id === id);
        return mon ? [{ pokemon: mon, note: "" }] : [];
      });
      if (loaded.length > 0) {
        setSlots(prev => {
          const existingIds = new Set(prev.map(s => s.pokemon.id));
          const newSlots = loaded.filter(s => !existingIds.has(s.pokemon.id));
          return [...prev, ...newSlots].slice(0, 10);
        });
      }
    } catch {
      // sessionStorage unavailable (private browsing, etc.)
    }
  }, [pokemon]);

  // ── Builder helpers ──
  function toggleBuilder(mon: Pokemon) {
    setSlots(prev => {
      if (prev.some(s => s.pokemon.id === mon.id)) {
        return prev.filter(s => s.pokemon.id !== mon.id);
      }
      if (prev.length >= 10) return prev;
      return [...prev, { pokemon: mon, note: "" }];
    });
  }

  function updateNote(pokemonId: string, note: string) {
    setSlots(prev => prev.map(s => s.pokemon.id === pokemonId ? { ...s, note } : s));
  }

  // ── Type toggle ──
  function toggleType(t: PokemonType) {
    setTypes(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);
    setPage(1);
  }

  // ── Sort ──
  function handleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === "desc" ? "asc" : "desc");
    else { setSortKey(key); setSortDir(key === "name" || key === "dexNumber" ? "asc" : "desc"); }
    setPage(1);
  }

  // ── Filtered + sorted ──
  // Everything the other filters allow, before the point values are applied
  const pool = useMemo(() => {
    const q = query.toLowerCase();
    const aq = abilityQuery.trim().toLowerCase();
    return legal.filter(m => {
      if (!m.name.toLowerCase().includes(q)) return false;
      if (aq && !(abilitiesById[m.id] ?? []).some(a => a.toLowerCase().includes(aq))) return false;
      if (selectedMoves.length > 0 && moveMatches && !moveMatches.has(m.id)) return false;
      if (types.length > 0 && !types.every(t => pokemonTypesFor(m).includes(t))) return false;
      if (draftFilter === "available" && draftedBy[m.id]) return false;
      if (draftFilter === "drafted" && !draftedBy[m.id]) return false;
      return true;
    });
  }, [legal, query, types, abilityQuery, abilitiesById, selectedMoves, moveMatches, draftFilter, draftedBy]);

  const chipCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const m of legal) counts.set(m.pointValue, 0);
    for (const m of pool) counts.set(m.pointValue, (counts.get(m.pointValue) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[0] - a[0]);
  }, [legal, pool]);

  const searching = query.trim().length > 0;
  const draftedCount = useMemo(() => legal.filter(m => draftedBy[m.id]).length, [legal, draftedBy]);
  const showing = pts.size > 0 || searching;

  const filtered = useMemo(() => {
    if (!showing) return [];
    return pool
      .filter(m => pts.size === 0 || pts.has(m.pointValue))
      .sort((a, b) => {
        const diff = sortKey === "name" ? a.name.localeCompare(b.name) : (a[sortKey] as number) - (b[sortKey] as number);
        return sortDir === "asc" ? diff : -diff;
      });
  }, [pool, pts, showing, sortKey, sortDir]);

  // New selection or filters: start the tier view from the top again
  useEffect(() => { setTierLimit(TIER_STEP); }, [pts, query, types, abilityQuery, selectedMoves, draftFilter]);

  function pickPoints(v: number) {
    setPage(1);
    if (!rangeMode) {
      setPts(prev => {
        const next = new Set(prev);
        if (next.has(v)) next.delete(v); else next.add(v);
        return next;
      });
      return;
    }
    // Range: first tap starts it, second tap fills in everything between
    if (anchor === null) {
      setPts(new Set([v]));
      setAnchor(v);
    } else {
      const lo = Math.min(anchor, v), hi = Math.max(anchor, v);
      setPts(new Set(chipCounts.map(([x]) => x).filter(x => x >= lo && x <= hi)));
      setAnchor(null);
    }
  }

  const PAGE_SIZES: PageSize[] = [25, 50, 100, "ALL"];
  const totalPages = pageSize === "ALL" ? 1 : Math.ceil(filtered.length / (pageSize as number));
  const paginated  = pageSize === "ALL" ? filtered : filtered.slice((page - 1) * (pageSize as number), page * (pageSize as number));

  // ── Tier groups ──
  const tierSorted = useMemo(
    () => [...filtered].sort((a, b) => b.pointValue - a.pointValue || a.name.localeCompare(b.name)),
    [filtered],
  );
  const tierGroups = useMemo(() => {
    const byPts = new Map<number, Pokemon[]>();
    tierSorted.slice(0, tierLimit).forEach(m => {
      const arr = byPts.get(m.pointValue) ?? [];
      arr.push(m);
      byPts.set(m.pointValue, arr);
    });
    return [...byPts.entries()].sort((a, b) => b[0] - a[0]);
  }, [tierSorted, tierLimit]);

  // ── Filter bar ──
  // Phones: only the name search shows until "Filters" is tapped (max-md:* = under 768px only)
  const activeFilters = [abilityQuery].filter(Boolean).length + selectedMoves.length + types.length;
  const phoneHidden = filtersOpen ? "" : "max-md:hidden";
  const filterBar = (
    <div className="space-y-3 rounded-lg border bg-card p-4 max-md:p-3">
      <div className="grid gap-3 max-md:grid-cols-6">
        <label className="relative max-md:col-span-4">
          <Search className="absolute left-3 top-2.5 text-muted-foreground" size={16} />
          <Input className="pl-9" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} placeholder="Search by name" />
        </label>
        <button
          onClick={() => setFiltersOpen(v => !v)}
          className={`flex h-10 items-center justify-center gap-1.5 rounded-md border px-2 text-sm font-semibold md:hidden max-md:col-span-2 ${activeFilters ? "border-primary text-primary" : ""}`}
        >
          <SlidersHorizontal size={14} /> Filters{activeFilters ? ` (${activeFilters})` : ""}
        </button>
      </div>

      {/* Point values (always visible, also on phones) */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Point values</p>
          {draftedCount > 0 && (
            <div className="flex overflow-hidden rounded-full border text-xs font-semibold" role="group" aria-label="Drafted Pokémon">
              {([["all", "Show all"], ["available", "Available only"], ["drafted", `Drafted (${draftedCount})`]] as const).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => { setDraftFilter(key); setPage(1); }}
                  className={`px-2.5 py-0.5 transition-colors ${draftFilter === key ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => { setRangeMode(r => !r); setAnchor(null); }}
            className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors ${rangeMode ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}
            title="Tap two values to pick everything between them"
          >
            Range {rangeMode ? "on" : "off"}
          </button>
          <button onClick={() => { setPts(new Set(chipCounts.map(([v]) => v))); setAnchor(null); setPage(1); }} className="text-xs text-muted-foreground underline hover:text-foreground">All</button>
          {pts.size > 0 && (
            <button onClick={() => { setPts(new Set()); setAnchor(null); setPage(1); }} className="text-xs text-muted-foreground underline hover:text-foreground">Clear</button>
          )}
          {rangeMode && (
            <span className="text-xs text-primary">{anchor === null ? "Tap the first value" : `From ${anchor}: tap the last value`}</span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {chipCounts.map(([v, n]) => {
            const on = pts.has(v);
            return (
              <button
                key={v}
                onClick={() => pickPoints(v)}
                disabled={n === 0 && !on}
                className={`min-w-[2.75rem] rounded-lg border px-1.5 py-1 text-center transition-colors disabled:opacity-35 ${
                  on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"
                } ${anchor === v ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`}
              >
                <span className="block text-base font-black leading-tight max-md:text-sm">{v}</span>
                <span className={`block text-[10px] ${on ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{n}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Moves + abilities */}
      <div className={`grid gap-3 sm:grid-cols-2 ${phoneHidden}`}>
        <div className="space-y-1.5">
          <form
            className="relative"
            onSubmit={e => { e.preventDefault(); addMove(moveInput); }}
          >
            <Swords className="absolute left-3 top-2.5 text-muted-foreground" size={16} />
            <Input
              className="pl-9"
              list="draft-move-options"
              value={moveInput}
              onChange={e => {
                const v = e.target.value;
                setMoveInput(v);
                if (moveOptions.some(m => m.name.toLowerCase() === v.trim().toLowerCase())) addMove(v);
              }}
              placeholder={selectedMoves.length >= 4 ? "Up to 4 moves" : "Search by move (learns all)"}
              disabled={selectedMoves.length >= 4}
            />
            <datalist id="draft-move-options">
              {moveOptions.map(m => <option key={m.id} value={m.name} />)}
            </datalist>
          </form>
          {(selectedMoves.length > 0 || moveError) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedMoves.map(m => (
                <button
                  key={m.id}
                  onClick={() => { setSelectedMoves(prev => prev.filter(x => x.id !== m.id)); setPage(1); }}
                  className="flex items-center gap-1 rounded px-2 py-0.5 text-xs font-bold text-white"
                  style={{ background: typeColors[m.type], textShadow: "0 1px 1px rgba(0,0,0,0.45)" }}
                  title="Remove"
                >
                  {m.name} <X size={11} />
                </button>
              ))}
              {moveLoading && <span className="text-xs text-muted-foreground">Searching…</span>}
              {moveError && <span className="text-xs text-red-400">{moveError}</span>}
            </div>
          )}
        </div>
        <label className="relative block">
          <Sparkles className="absolute left-3 top-2.5 text-muted-foreground" size={16} />
          <Input
            className="pl-9 pr-8"
            list="draft-ability-options"
            value={abilityQuery}
            onChange={e => { setAbilityQuery(e.target.value); setPage(1); }}
            placeholder="Search by ability"
          />
          {abilityQuery && (
            <button type="button" onClick={() => setAbilityQuery("")} className="absolute right-2 top-2.5 text-muted-foreground hover:text-foreground" aria-label="Clear ability">
              <X size={14} />
            </button>
          )}
          <datalist id="draft-ability-options">
            {allAbilities.map(a => <option key={a} value={a} />)}
          </datalist>
        </label>
      </div>
      {formatLabel && <p className={`text-[11px] text-muted-foreground ${phoneHidden}`}>Moves follow this season&apos;s format: {formatLabel}</p>}
      <div className={phoneHidden}>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Type {types.length > 0 && `(${types.length} — must have ALL)`}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {types.length > 0 && (
            <button onClick={() => { setTypes([]); setPage(1); }} className="rounded px-2 py-1 text-xs bg-destructive/20 text-destructive hover:bg-destructive/30">Clear</button>
          )}
          {pokemonTypes.map(t => (
            <button key={t} onClick={() => toggleType(t)}
              className={`rounded-md border px-2 py-1 transition-colors ${types.includes(t) ? "border-primary bg-primary/20 ring-1 ring-primary" : "bg-muted/50 hover:bg-muted"}`}>
              <TypeBadge type={t} />
            </button>
          ))}
        </div>
      </div>
      {view === "list" && (
        <>
          <div className={phoneHidden}>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Sort By</p>
            <div className="flex flex-wrap gap-1.5">
              {([
                { key: "dexNumber", label: "Pokédex #" }, { key: "name", label: "A–Z" },
                { key: "pointValue", label: "Points" }, { key: "bst", label: "BST" },
                { key: "hp", label: "HP" }, { key: "attack", label: "Attack" },
                { key: "defense", label: "Defense" }, { key: "specialAttack", label: "Sp.Atk" },
                { key: "specialDefense", label: "Sp.Def" }, { key: "speed", label: "Speed" },
              ] as { key: SortKey; label: string }[]).map(({ key, label }) => (
                <SortBtn key={key} label={label} sortKey={key} current={sortKey} dir={sortDir} onClick={handleSort} />
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs">
            <p className="text-muted-foreground">{filtered.length} Pokémon</p>
            <div className="flex items-center gap-1.5">
              <span className="text-muted-foreground">Show:</span>
              {PAGE_SIZES.map(s => (
                <button key={s} onClick={() => { setPageSize(s); setPage(1); }}
                  className={`rounded px-2 py-1 font-medium transition-colors ${pageSize === s ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/80"}`}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      {view === "tier" && (
        <div className="flex items-center justify-between border-t pt-2 text-xs text-muted-foreground">
          <p>{filtered.length} Pokémon · alphabetical within each tier</p>
        </div>
      )}
    </div>
  );

  const pointsUsed = slots.reduce((n, s) => n + s.pokemon.pointValue, 0);
  const pickPrompt = (
    <Card className="p-10 text-center text-muted-foreground max-md:p-6">
      <p className="font-semibold text-foreground">Pick one or more point values above to see Pokémon.</p>
      <p className="mt-1 text-sm">Turn on Range to pick everything between two values, or search by name.</p>
    </Card>
  );

  return (
    <DraftedContext.Provider value={draftedBy}>
    <LoadedTeamContext.Provider value={initialRoster?.teamId ?? null}>
    <div className="space-y-4 xl:space-y-0">
      {rosterNotice && (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
          <p className="flex-1">{rosterNotice}</p>
          <button onClick={() => setRosterNotice(null)} className="text-muted-foreground hover:text-foreground" aria-label="Dismiss">✕</button>
        </div>
      )}
      {/* ── Phones + tablets: team bar frozen at the top, opens the Team Builder ── */}
      <div ref={barRef} className="sticky z-20 -mx-1 bg-background/90 px-1 py-1.5 backdrop-blur xl:hidden" style={{ top: headerH }}>
        <button
          onClick={() => setSheetOpen(true)}
          className="flex w-full items-center gap-3 rounded-xl border border-primary/40 bg-card px-4 py-2.5 text-left shadow-lg"
        >
          <div className="min-w-0 shrink-0">
            <p className="text-sm font-black">My team · {slots.length}</p>
            <p className={`text-xs ${pointsUsed > budget ? "text-red-400" : "text-muted-foreground"}`}>{pointsUsed} / {budget} pts</p>
          </div>
          <div className="flex min-w-0 flex-1 justify-end -space-x-1.5 overflow-hidden">
            {slots.map(s => (
              <PokemonSprite key={s.pokemon.id} src={s.pokemon.spriteUrl} name={s.pokemon.name} size={32} stillOnTouch className="size-8 shrink-0 rounded-full bg-muted ring-2 ring-card" />
            ))}
            {slots.length === 0 && <span className="text-xs text-muted-foreground">Tap Pokémon to add them</span>}
          </div>
          <ChevronDown size={18} className="shrink-0 text-muted-foreground" />
        </button>
      </div>

    <div className="grid gap-6 xl:grid-cols-[2fr_1fr_1fr] max-md:gap-4">
      <section className="space-y-4 xl:col-span-1">        {/* View toggle */}
        <div className="flex items-center gap-2">
          <button onClick={() => setView("list")}
            className={`flex items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold transition-colors ${view === "list" ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/80"}`}>
            <LayoutList size={16} /> List View
          </button>
          <button onClick={() => setView("tier")}
            className={`flex items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold transition-colors ${view === "tier" ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/80"}`}>
            <LayoutGrid size={16} /> Tier View
          </button>
        </div>

        {filterBar}

        {!showing && pickPrompt}
        {showing && filtered.length === 0 && (
          <Card className="p-10 text-center text-muted-foreground">No Pokémon match these filters.</Card>
        )}

        {/* ── LIST VIEW ── */}
        {view === "list" && showing && (
          <>
            <div className="space-y-3">
              {paginated.map(mon => {
                const inBuilder = slots.some(s => s.pokemon.id === mon.id);
                const canAdd = !inBuilder && slots.length < 10;
                const drafted = draftedBy[mon.id];
                return (
                  <Card key={mon.id} onClick={() => toggleBuilder(mon)}
                    className={`p-4 max-md:p-2.5 cursor-pointer transition-all ${
                      inBuilder ? "border-primary/60 bg-primary/5 ring-1 ring-primary/40" :
                      canAdd    ? "hover:border-primary/40 hover:bg-muted/30" :
                      "opacity-50 cursor-not-allowed"
                    } ${drafted && !drafted.mine && !inBuilder && canAdd ? "opacity-70 hover:opacity-100" : ""}`}>
                    <div className="flex items-center gap-4 max-md:gap-2.5">
                      <PokemonSprite src={mon.spriteUrl} name={mon.name} size={112} stillOnTouch className="size-28 shrink-0 max-md:size-14" />
                      <div className="min-w-0 flex-1 space-y-2 max-md:space-y-1">
                        <div className="flex flex-wrap items-center gap-2 max-md:gap-1.5">
                          <span className="text-xs text-muted-foreground font-mono max-md:hidden">#{String(mon.dexNumber).padStart(4, "0")}</span>
                          <h3 className="text-lg font-bold leading-tight max-md:text-base">{mon.name}</h3>
                          <div className="flex flex-wrap gap-1">{pokemonTypesFor(mon).map(t => <TypeBadge key={t} type={t} />)}</div>
                          {drafted && <DraftedBadge info={drafted} />}
                          {inBuilder && <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">✓ Added</span>}
                        </div>
                        {(abilitiesById[mon.id]?.length ?? 0) > 0 && (
                          <p className={`text-xs text-muted-foreground ${expanded === mon.id ? "" : "max-md:hidden"}`}>{abilitiesById[mon.id].join(" · ")}</p>
                        )}
                        <div className={`grid max-w-md grid-cols-2 gap-x-6 gap-y-1 max-md:gap-x-3 ${expanded === mon.id ? "" : "max-md:hidden"}`}>
                          {[0, 3, 1, 4, 2, 5].map(i => {
                            const { key, label } = STAT_KEYS[i];
                            return <StatBar key={key} label={label} value={mon[key]} max={STAT_BAR_MAX} />;
                          })}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-2 self-stretch max-md:gap-1">
                        <div className="text-right">
                          <p className="text-3xl font-black leading-none max-md:text-2xl">{mon.pointValue}</p>
                          <p className="text-xs text-muted-foreground">pts</p>
                        </div>
                        <button
                          onClick={e => { e.stopPropagation(); setExpanded(x => (x === mon.id ? null : mon.id)); }}
                          className="mt-auto flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground md:hidden"
                          aria-label="Show stats"
                        >
                          BST {mon.bst} {expanded === mon.id ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                        </button>
                        <div className="mt-auto rounded-md bg-muted px-2 py-1 text-right max-md:hidden">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">BST</p>
                          <p className="font-mono text-sm font-black leading-none">{mon.bst}</p>
                        </div>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
            {pageSize !== "ALL" && totalPages > 1 && (
              <div className="flex items-center justify-center gap-2">
                <Button variant="secondary" disabled={page === 1} onClick={() => setPage(p => p - 1)}>← Prev</Button>
                <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
                <Button variant="secondary" disabled={page === totalPages} onClick={() => setPage(p => p + 1)}>Next →</Button>
              </div>
            )}
          </>
        )}

        {/* ── TIER VIEW ── */}
        {view === "tier" && showing && (
          <div className="space-y-0">
            {tierGroups.map(([pts_, mons]) => (
              <div key={pts_}>
                <div className="sticky z-10 flex items-center gap-3 border-b border-t bg-background/95 backdrop-blur px-2 py-2" style={{ top: headerH + barH }}>
                  <span className="text-2xl font-black">{pts_}</span>
                  <span className="text-sm font-semibold text-muted-foreground">pts</span>
                  <span className="ml-auto text-xs text-muted-foreground">{filtered.filter(m => m.pointValue === pts_).length} Pokémon</span>
                </div>
                <div className="grid grid-cols-3 gap-2 py-3 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {mons.map(mon => (
                    <TierCell key={mon.id} mon={mon}
                      inBuilder={slots.some(s => s.pokemon.id === mon.id)}
                      onToggle={() => toggleBuilder(mon)} />
                  ))}
                </div>
              </div>
            ))}
            {tierSorted.length > tierLimit && (
              <div className="flex flex-col items-center gap-1 py-4">
                <Button variant="secondary" onClick={() => setTierLimit(n => n + TIER_STEP)}>
                  Show {Math.min(TIER_STEP, tierSorted.length - tierLimit)} more
                </Button>
                <p className="text-xs text-muted-foreground">Showing {tierLimit} of {tierSorted.length}</p>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ── TEAM BUILDER — right side, spans 2 cols, sticky ── */}
      <aside className="xl:col-span-2 max-xl:hidden">
        <div className="sticky top-[100px]">
          <TeamBuilder
            slots={slots}
            onRemove={id => setSlots(prev => prev.filter(s => s.pokemon.id !== id))}
            onNoteChange={updateNote}
            onClear={() => setSlots([])}
            budget={budget}
            seasonName={seasonName}
            planPanel={
              planContext ? (
                <PlanPanel slots={slots} context={planContext} loaded={loadedPlan} onLoadedChange={setLoadedPlan} />
              ) : undefined
            }
          />
        </div>
      </aside>

    </div>

      {sheetOpen && (
        <div className="fixed inset-0 z-50 xl:hidden" role="dialog" aria-modal="true">
          <button className="absolute inset-0 bg-black/60" onClick={() => setSheetOpen(false)} aria-label="Close team" />
          <div className="absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-2xl border-t bg-background p-3 pb-8 shadow-2xl">
            <div className="sticky top-0 z-10 -mx-3 -mt-3 mb-2 flex items-center justify-between bg-background/95 px-4 py-3 backdrop-blur">
              <span className="mx-auto h-1 w-10 rounded-full bg-white/20" />
              <button onClick={() => setSheetOpen(false)} className="absolute right-3 rounded-md p-1.5 text-muted-foreground hover:bg-muted" aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <TeamBuilder
              inSheet
            slots={slots}
            onRemove={id => setSlots(prev => prev.filter(s => s.pokemon.id !== id))}
            onNoteChange={updateNote}
            onClear={() => setSlots([])}
            budget={budget}
            seasonName={seasonName}
            planPanel={
              planContext ? (
                <PlanPanel slots={slots} context={planContext} loaded={loadedPlan} onLoadedChange={setLoadedPlan} />
              ) : undefined
            }
          />
          </div>
        </div>
      )}
    </div>
    </LoadedTeamContext.Provider>
    </DraftedContext.Provider>
  );
}
