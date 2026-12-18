'use strict';
const C = require('./MatchConfig');

class BombSystem {
  constructor(broadcast = () => {}) {
    this.broadcast = broadcast;
    this.objective = null;
    this.action = null;
  }

  nearSite(player, site) {
    const point = C.SITES[site];
    if (!point) return false;
    const s = player.state || {};
    return Math.hypot((s.x || 0) - point.x, (s.z || 0) - point.z) <= C.PLANT_ZONE_RADIUS;
  }

  startPlant(player, site, now) {
    if (player.team !== 'T' || !player.alive || player.inventory?.c4 !== true || this.objective || !this.nearSite(player, site)) return false;
    this.action = { kind: 'plant', playerId: player.id, site, startedAt: now };
    return true;
  }

  completePlant(player, now) {
    const a = this.action;
    if (!a || a.kind !== 'plant' || a.playerId !== player.id || now - a.startedAt < C.PLANT_MS || !this.nearSite(player, a.site) || !player.alive) return false;
    this.objective = { site: a.site, planterId: player.id, plantedAt: now, expiresAt: now + C.BOMB_MS };
    this.action = null;
    player.inventory.c4 = false;
    this.broadcast('bomb:planted', { site: a.site, by: player.id, plantedAt: now, expiresAt: this.objective.expiresAt });
    return true;
  }

  startDefuse(player, now) {
    if (player.team !== 'CT' || !player.alive || !this.objective || !this.nearSite(player, this.objective.site)) return false;
    this.action = { kind: 'defuse', playerId: player.id, startedAt: now };
    this.broadcast('bomb:defuse-start', { by: player.id, sound: 'wire-click' });
    return true;
  }

  completeDefuse(player, now) {
    const a = this.action;
    if (!a || a.kind !== 'defuse' || a.playerId !== player.id || now - a.startedAt < C.DEFUSE_MS || !this.objective || !this.nearSite(player, this.objective.site) || !player.alive) return false;
    this.action = null;
    this.objective = null;
    this.broadcast('bomb:defused', { by: player.id });
    return true;
  }

  cancel(playerId) {
    if (this.action?.playerId === playerId) this.action = null;
  }

  tick(players, now) {
    if (this.action) {
      const p = players.get(this.action.playerId);
      const site = this.action.kind === 'plant' ? this.action.site : this.objective?.site;
      if (!p || !p.alive || p.online === false || !site || !this.nearSite(p, site)) this.action = null;
    }
    if (this.objective && now >= this.objective.expiresAt) {
      this.objective = null;
      this.action = null;
      return 'T';
    }
    return null;
  }

  reset() { this.objective = null; this.action = null; }
}
module.exports = BombSystem;
