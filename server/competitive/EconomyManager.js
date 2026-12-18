'use strict';
const C = require('./MatchConfig');

class EconomyManager {
  constructor() { this.lossStreak = new Map(); }

  ensure(player) {
    if (!Number.isFinite(player.money)) player.money = C.START_MONEY;
    player.money = Math.max(0, Math.min(C.MONEY_CAP, Math.floor(player.money)));
    if (!this.lossStreak.has(player.id)) this.lossStreak.set(player.id, 0);
  }

  credit(player, amount, reason = 'reward') {
    this.ensure(player);
    const value = Math.max(0, Math.floor(Number(amount) || 0));
    const before = player.money;
    player.money = Math.min(C.MONEY_CAP, before + value);
    return { playerId: player.id, reason, requested: value, paid: player.money - before, money: player.money };
  }

  spend(player, amount) {
    this.ensure(player);
    const cost = Math.floor(Number(amount));
    if (!Number.isFinite(cost) || cost < 0 || player.money < cost) return false;
    player.money -= cost;
    return true;
  }

  onRoundResult(players, winner, bombWasPlanted) {
    const results = [];
    for (const p of players) {
      this.ensure(p);
      const won = p.team === winner;
      if (won) {
        this.lossStreak.set(p.id, 0);
        results.push(this.credit(p, C.WIN_REWARD, 'round_win'));
      } else {
        const streak = (this.lossStreak.get(p.id) || 0) + 1;
        this.lossStreak.set(p.id, streak);
        const index = Math.min(streak - 1, C.LOSS_BONUS.length - 1);
        results.push(this.credit(p, C.LOSS_BONUS[index], 'loss_bonus'));
        if (bombWasPlanted && p.team === 'T') {
          results.push(this.credit(p, 800, 'bomb_plant_team_loss_bonus'));
        }
      }
    }
    return results;
  }

  onKill(killer, weaponClass) {
    const key = String(weaponClass || 'rifle').toLowerCase();
    const reward = C.KILL_REWARD[key] ?? C.KILL_REWARD.rifle;
    return this.credit(killer, reward, 'kill');
  }

  resetForHalfTime(players) {
    for (const p of players) {
      p.money = C.START_MONEY;
      this.lossStreak.set(p.id, 0);
    }
  }

  remove(playerId) { this.lossStreak.delete(playerId); }
}
module.exports = EconomyManager;
