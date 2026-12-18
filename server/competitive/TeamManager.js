'use strict';
const C = require('./MatchConfig');

class TeamManager {
  counts(players) {
    const online = [...players.values()].filter(p => p.online !== false);
    return {
      T: online.filter(p => p.team === 'T').length,
      CT: online.filter(p => p.team === 'CT').length
    };
  }

  canJoin(players, team, mode) {
    if (![C.TEAMS.T, C.TEAMS.CT].includes(team)) return false;
    if (mode === C.MODES.COMPETITIVE) return false;
    const c = this.counts(players);
    const next = { ...c, [team]: c[team] + 1 };
    return Math.abs(next.T - next.CT) <= 1;
  }

  swapSides(players) {
    for (const p of players.values()) {
      p.team = p.team === 'T' ? 'CT' : 'T';
      p.skinSide = p.team;
      p.spawnSide = p.team;
    }
  }

  autoBalance(players, lastDeadByTeam = {}) {
    const c = this.counts(players);
    if (Math.abs(c.T - c.CT) <= 1) return null;
    const larger = c.T > c.CT ? 'T' : 'CT';
    const smaller = larger === 'T' ? 'CT' : 'T';
    const candidateId = lastDeadByTeam[larger];
    const candidate = candidateId && players.get(candidateId);
    if (!candidate || candidate.alive !== false) return null;
    candidate.team = smaller;
    candidate.skinSide = smaller;
    candidate.spawnSide = smaller;
    return { playerId: candidate.id, from: larger, to: smaller };
  }
}
module.exports = TeamManager;
