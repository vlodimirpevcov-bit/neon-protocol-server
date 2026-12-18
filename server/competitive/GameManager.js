'use strict';
const { EventEmitter } = require('node:events');
const C = require('./MatchConfig');
const EconomyManager = require('./EconomyManager');
const TeamManager = require('./TeamManager');
const InventorySystem = require('./InventorySystem');
const BombSystem = require('./BombSystem');

class GameManager extends EventEmitter {
  constructor({ players, broadcast, mode = C.MODES.COMPETITIVE, now = () => Date.now(), random = Math.random }) {
    super();
    if (!(players instanceof Map)) throw new TypeError('players must be a Map');
    this.players = players;
    this.broadcast = broadcast || (() => {});
    this.mode = mode;
    this.now = now;
    this.random = random;
    this.economy = new EconomyManager();
    this.teams = new TeamManager();
    this.inventory = new InventorySystem(this.economy, (type, data) => this.emitNet(type, data));
    this.bomb = new BombSystem((type, data) => this.emitNet(type, data));
    this.phase = C.PHASES.WARMUP;
    this.round = 0;
    this.score = { T: 0, CT: 0 };
    this.phaseEndsAt = this.now() + C.WARMUP_MS;
    this.roundWinner = null;
    this.bombWasPlanted = false;
    this.lastDeadByTeam = {};
    this.matchId = null;
    for (const p of this.players.values()) {
      this.economy.ensure(p);
      p.alive = true;
      this.inventory.ensure(p);
    }
    this.publish('match:state');
  }

  emitNet(type, data) { this.broadcast(type, data); this.emit(type, data); }
  publish(type = 'match:state') {
    this.emitNet(type, this.snapshot());
  }
  snapshot() {
    return {
      phase: this.phase, round: this.round, totalRounds: C.TOTAL_ROUNDS,
      phaseEndsAt: this.phaseEndsAt, serverTime: this.now(),
      score: { ...this.score }, mode: this.mode,
      sidesSwapped: this.round > C.HALF_TIME_AFTER_ROUND,
      bomb: this.bomb.objective ? { site: this.bomb.objective.site, expiresAt: this.bomb.objective.expiresAt } : null,
      players: [...this.players.values()].map(p => ({
        id: p.id, team: p.team, money: p.money, alive: p.alive,
        frozen: p.frozen, inventory: p.inventory
      }))
    };
  }

  start() {
    // Разминка уже запущена конструктором; закупка начнётся автоматически через 60 секунд.
    if (this.phase !== C.PHASES.WARMUP) return false;
    this.emitNet('match:warmup', this.snapshot());
    return true;
  }

  beginFreeze() {
    this.round++;
    if (this.round > C.TOTAL_ROUNDS) return this.endMatch();
    this.phase = C.PHASES.FREEZE;
    this.phaseEndsAt = this.now() + C.FREEZE_MS;
    this.roundWinner = null;
    this.bombWasPlanted = false;
    this.bomb.reset();
    for (const p of this.players.values()) this.inventory.resetRound(p);
    const carrier = this.inventory.giveBomb(this.players, this.random);
    for (const p of this.players.values()) p.frozen = true;
    this.emitNet('round:freeze', { ...this.snapshot(), bombCarrier: carrier });
  }

  activateRound() {
    this.phase = C.PHASES.ACTIVE;
    this.phaseEndsAt = this.now() + C.ROUND_MS;
    for (const p of this.players.values()) p.frozen = false;
    this.emitNet('round:active', this.snapshot());
  }

  finishRound(winner, reason) {
    if (![C.TEAMS.T, C.TEAMS.CT].includes(winner) || [C.PHASES.ROUND_END, C.PHASES.MATCH_END].includes(this.phase)) return false;
    this.roundWinner = winner;
    this.score[winner]++;
    this.phase = C.PHASES.ROUND_END;
    this.phaseEndsAt = this.now() + C.ROUND_END_MS;
    const rewards = this.economy.onRoundResult([...this.players.values()], winner, this.bombWasPlanted);
    this.emitNet('round:result', { round: this.round, winner, reason, score: { ...this.score }, rewards, mvp: this.chooseMvp() });
    return true;
  }

  chooseMvp() {
    const rows = [...this.players.values()].map(p => ({ id: p.id, kills: p.kills || 0, plants: p.plants || 0, defuses: p.defuses || 0 }));
    rows.sort((a, b) => (b.kills * 2 + b.plants * 3 + b.defuses * 3) - (a.kills * 2 + a.plants * 3 + a.defuses * 3));
    return rows[0]?.id || null;
  }

  handleBombResult(team) {
    if (team === 'CT') {
      const defuserId = this.bomb.action?.playerId;
      if (defuserId) {
        const p = this.players.get(defuserId);
        if (p) p.defuses = (p.defuses || 0) + 1;
      }
    }
    this.bomb.reset();
    this.finishRound(team, team === 'CT' ? 'bomb_defused' : 'bomb_exploded');
  }

  onDeath(victim, killer, weaponClass = 'rifle') {
    if (!victim || !victim.alive || ![C.PHASES.ACTIVE, C.PHASES.PLANTED].includes(this.phase)) return false;
    victim.alive = false;
    this.lastDeadByTeam[victim.team] = victim.id;
    this.inventory.onDeath(victim);
    this.bomb.cancel(victim.id);
    if (killer && killer.id !== victim.id) {
      killer.kills = (killer.kills || 0) + 1;
      this.economy.onKill(killer, weaponClass);
    }
    this.emitNet('player:death', { victimId: victim.id, killerId: killer?.id || null });
    this.checkElimination();
    return true;
  }

  checkElimination() {
    const alive = { T: 0, CT: 0 };
    for (const p of this.players.values()) if (p.online !== false && p.alive) alive[p.team]++;
    if (alive.T === 0 && this.phase === C.PHASES.ACTIVE) this.finishRound('CT', 'team_eliminated');
    else if (alive.CT === 0 && this.phase === C.PHASES.ACTIVE) {
      // Если C4 уже установлена, террористы всё ещё должны защищать её.
      this.finishRound('T', 'team_eliminated');
    }
  }

  requestPlantStart(player, site) {
    if (this.phase !== C.PHASES.ACTIVE || !this.bomb.startPlant(player, site, this.now())) return false;
    this.emitNet('bomb:plant-start', { by: player.id, site, duration: C.PLANT_MS });
    return true;
  }
  requestPlantComplete(player) {
    if (this.phase !== C.PHASES.ACTIVE || !this.bomb.completePlant(player, this.now())) return false;
    this.phase = C.PHASES.PLANTED;
    this.phaseEndsAt = this.bomb.objective.expiresAt;
    this.bombWasPlanted = true;
    player.plants = (player.plants || 0) + 1;
    this.economy.credit(player, 300, 'bomb_plant');
    this.emitNet('economy:update', { playerId: player.id, money: player.money });
    return true;
  }
  requestDefuseStart(player) {
    if (this.phase !== C.PHASES.PLANTED || !this.bomb.startDefuse(player, this.now())) return false;
    this.emitNet('bomb:defuse-progress', { by: player.id, duration: C.DEFUSE_MS });
    return true;
  }
  requestDefuseComplete(player) {
    if (this.phase !== C.PHASES.PLANTED || !this.bomb.completeDefuse(player, this.now())) return false;
    player.defuses = (player.defuses || 0) + 1;
    this.bomb.reset();
    this.finishRound('CT', 'bomb_defused');
    return true;
  }

  tick() {
    const t = this.now();
    if (this.phase === C.PHASES.WARMUP && t >= this.phaseEndsAt) this.beginFreeze();
    else if (this.phase === C.PHASES.FREEZE && t >= this.phaseEndsAt) this.activateRound();
    else if (this.phase === C.PHASES.ACTIVE && t >= this.phaseEndsAt) this.finishRound('CT', 'time_expired');
    else if (this.phase === C.PHASES.PLANTED) {
      const winner = this.bomb.tick(this.players, t);
      if (winner) this.handleBombResult(winner);
    } else if (this.phase === C.PHASES.ROUND_END && t >= this.phaseEndsAt) {
      if (this.round === C.HALF_TIME_AFTER_ROUND) this.halfTime();
      if (this.round >= C.TOTAL_ROUNDS) this.endMatch();
      else this.beginFreeze();
    }
  }

  halfTime() {
    this.teams.swapSides(this.players);
    this.economy.resetForHalfTime(this.players);
    for (const p of this.players.values()) this.inventory.wipeForHalfTime(p);
    this.emitNet('match:half-time', {
      round: this.round, score: { ...this.score },
      players: [...this.players.values()].map(p => ({ id: p.id, team: p.team, skinSide: p.skinSide, spawnSide: p.spawnSide, money: p.money }))
    });
  }

  endMatch() {
    this.phase = C.PHASES.MATCH_END;
    this.phaseEndsAt = 0;
    const winner = this.score.T === this.score.CT ? 'draw' : (this.score.T > this.score.CT ? 'T' : 'CT');
    this.emitNet('match:ended', { score: { ...this.score }, winner, roundsPlayed: this.round, mvp: this.chooseMvp() });
  }

  requestBuy(player, item, slot, inBuyZone) {
    const result = this.inventory.buyWeapon(player, item, slot, { phase: this.phase, inBuyZone });
    this.emitNet('economy:update', { playerId: player.id, money: player.money });
    return result;
  }

  requestGrenadeBuy(player, type, cost, inBuyZone) {
    const result = this.inventory.buyGrenade(player, type, cost, { phase: this.phase, inBuyZone });
    this.emitNet('economy:update', { playerId: player.id, money: player.money });
    return result;
  }

  requestArmorBuy(player, type, inBuyZone) {
    const result = this.inventory.buyArmor(player, type, { phase: this.phase, inBuyZone });
    this.emitNet('economy:update', { playerId: player.id, money: player.money });
    return result;
  }

  canMove(player) { return this.phase !== C.PHASES.FREEZE && player.frozen !== true; }
}
module.exports = GameManager;
