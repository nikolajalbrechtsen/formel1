// Team identities. The live feed supplies current names and colours; this list
// maps the different spellings (F1 feed, Jolpica) to one id and gives fallbacks.
export const TEAMS = [
  { id: 'mclaren', name: 'McLaren', code: 'MCL', color: '#F47600', aliases: ['mclaren', 'mclarenf1team'] },
  { id: 'mercedes', name: 'Mercedes', code: 'MER', color: '#00D7B6', aliases: ['mercedes', 'mercedesamg', 'mercedesamgpetronas'] },
  { id: 'red_bull', name: 'Red Bull Racing', code: 'RBR', color: '#4781D7', aliases: ['redbull', 'redbullracing', 'oracleredbullracing'] },
  { id: 'ferrari', name: 'Ferrari', code: 'FER', color: '#ED1131', aliases: ['ferrari', 'scuderiaferrari'] },
  { id: 'williams', name: 'Williams', code: 'WIL', color: '#1868DB', aliases: ['williams', 'williamsracing'] },
  { id: 'rb', name: 'Racing Bulls', code: 'RB', color: '#6C98FF', aliases: ['racingbulls', 'rb', 'rbf1team', 'visacashapprb', 'alphatauri'] },
  { id: 'aston_martin', name: 'Aston Martin', code: 'AMR', color: '#229971', aliases: ['astonmartin', 'astonmartinaramco'] },
  { id: 'haas', name: 'Haas', code: 'HAA', color: '#9C9FA2', aliases: ['haas', 'haasf1team', 'moneygramhaas'] },
  { id: 'alpine', name: 'Alpine', code: 'ALP', color: '#00A1E8', aliases: ['alpine', 'alpinef1team', 'bwtalpine'] },
  { id: 'audi', name: 'Audi', code: 'AUD', color: '#F50537', aliases: ['audi', 'audif1team', 'sauber', 'kicksauber', 'stakef1team', 'alfaromeo'] },
  { id: 'cadillac', name: 'Cadillac', code: 'CAD', color: '#909090', aliases: ['cadillac', 'cadillacf1team'] },
];

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function teamIdFor(name) {
  if (!name) return '';
  const n = norm(name);
  const t = TEAMS.find((x) => x.id === name || x.aliases.includes(n));
  return t ? t.id : n;
}

export function staticTeam(id) {
  return TEAMS.find((t) => t.id === id) || null;
}

// Teams with their drivers, from the live driver list when present,
// otherwise from the standings, otherwise the static list.
export function teamList(state, standings) {
  const map = new Map();
  const add = (id, name, color) => {
    if (!id) return null;
    if (!map.has(id)) {
      const s = staticTeam(id);
      map.set(id, { id, name: s?.name || name, code: s?.code || (s?.name || name).slice(0, 3).toUpperCase(), color: color || s?.color || '#888888', drivers: [] });
    } else if (color) {
      map.get(id).color = color;
    }
    return map.get(id);
  };
  for (const [num, d] of Object.entries(state?.DriverList || {})) {
    if (!d || !d.Tla) continue;
    const team = add(teamIdFor(d.TeamName), d.TeamName, d.TeamColour ? `#${d.TeamColour}` : '');
    team?.drivers.push({ num, tla: d.Tla, name: `${d.FirstName || ''} ${d.LastName || ''}`.trim() });
  }
  if (!map.size && standings?.drivers?.length) {
    for (const d of standings.drivers) {
      const team = add(teamIdFor(d.teamId), d.team, '');
      team?.drivers.push({ num: d.number, tla: d.code, name: `${d.first} ${d.last}` });
    }
  }
  if (!map.size) for (const t of TEAMS) add(t.id, t.name, t.color);
  const order = TEAMS.map((t) => t.id);
  return [...map.values()].sort((a, b) => {
    const ia = order.indexOf(a.id);
    const ib = order.indexOf(b.id);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.name.localeCompare(b.name);
  });
}

export function teamById(state, standings, id) {
  if (!id) return null;
  return teamList(state, standings).find((t) => t.id === id) || (staticTeam(id) ? { ...staticTeam(id), drivers: [] } : null);
}
