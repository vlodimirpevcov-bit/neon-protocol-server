'use strict';

module.exports = Object.freeze({
  MODES: { COMPETITIVE: 'competitive', CASUAL: 'casual' },
  TEAMS: { T: 'T', CT: 'CT' },
  PHASES: {
    WARMUP: 'warmup',
    FREEZE: 'freeze',
    ACTIVE: 'active',
    PLANTED: 'planted',
    ROUND_END: 'round_end',
    MATCH_END: 'match_end'
  },
  TOTAL_ROUNDS: 15,
  HALF_TIME_AFTER_ROUND: 8,
  WARMUP_MS: 60_000,
  FREEZE_MS: 15_000,
  ROUND_MS: 120_000,
  BOMB_MS: 40_000,
  PLANT_MS: 3_500,
  DEFUSE_MS: 5_000,
  ROUND_END_MS: 6_000,
  START_MONEY: 800,
  MONEY_CAP: 10_000,
  WIN_REWARD: 3_250,
  LOSS_BONUS: [1_400, 1_900, 2_400, 2_900, 3_400],
  BUY_ZONE_RADIUS: 12,
  PLANT_ZONE_RADIUS: 13,
  SITES: {
    A: { x: -19, z: -88 },
    B: { x: 19, z: -88 }
  },
  ARMOR_COST: { vest: 650, full: 1_000 },
  GRENADE_LIMIT: 3,
  GRENADE_TYPES: ['flash', 'he', 'smoke'],
  KILL_REWARD: {
    knife: 1_500, shotgun: 900, smg: 600, p90: 300,
    rifle: 300, grenade: 300, sniper: 100, awm: 100
  }
});
