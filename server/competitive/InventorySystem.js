'use strict';
const C = require('./MatchConfig');

class InventorySystem {
  constructor(economy, broadcast = () => {}) {
    this.economy = economy;
    this.broadcast = broadcast;
  }

  ensure(p) {
    p.inventory ||= { primary: null, pistol: null, knife: 'knife', c4: false, grenades: [], armor: 0, helmet: false };
    p.inventory.grenades ||= [];
    p.inventory.knife = 'knife';
  }

  resetRound(p) {
    this.ensure(p);
    const knife = p.inventory.knife || 'knife';
    p.inventory = { primary: null, pistol: null, knife, c4: false, grenades: [], armor: 0, helmet: false };
    p.alive = true;
    p.frozen = true;
  }

  wipeForHalfTime(p) { this.resetRound(p); }

  giveBomb(players, random = Math.random) {
    const terrorists = [...players.values()].filter(p => p.online !== false && p.team === 'T');
    for (const p of players.values()) { this.ensure(p); p.inventory.c4 = false; }
    if (!terrorists.length) return null;
    const carrier = terrorists[Math.floor(random() * terrorists.length)];
    carrier.inventory.c4 = true;
    return carrier.id;
  }

  buyWeapon(p, item, slot, context) {
    this.ensure(p);
    if (context.phase !== C.PHASES.FREEZE || !context.inBuyZone || !p.alive) return { ok: false, error: 'Покупка разрешена только живым игрокам в BuyZone во время закупки.' };
    if (!['primary', 'pistol'].includes(slot)) return { ok: false, error: 'Недопустимый слот оружия.' };
    if (p.inventory[slot] && !context.allowReplace) return { ok: false, error: 'Слот уже занят.' };
    const cost = Math.max(0, Math.floor(Number(item.cost)));
    if (!Number.isFinite(cost) || !this.economy.spend(p, cost)) return { ok: false, error: 'Недостаточно денег.' };
    p.inventory[slot] = { id: String(item.id), class: String(item.class || 'rifle'), cost };
    this.broadcast('inventory:update', { playerId: p.id, inventory: p.inventory });
    return { ok: true, money: p.money };
  }

  buyArmor(p, type, context) {
    this.ensure(p);
    if (context.phase !== C.PHASES.FREEZE || !context.inBuyZone || !p.alive) return { ok: false, error: 'Покупка доступна только в BuyZone во время закупки.' };
    const full = type === 'full';
    const cost = full ? C.ARMOR_COST.full : C.ARMOR_COST.vest;
    if (!this.economy.spend(p, cost)) return { ok: false, error: 'Недостаточно денег.' };
    p.inventory.armor = 100;
    p.inventory.helmet = full;
    return { ok: true, money: p.money, armor: p.inventory.armor, helmet: p.inventory.helmet };
  }

  buyGrenade(p, type, cost, context) {
    this.ensure(p);
    if (context.phase !== C.PHASES.FREEZE || !context.inBuyZone || !p.alive) return { ok: false, error: 'Гранаты можно покупать только во время закупки в BuyZone.' };
    if (!C.GRENADE_TYPES.includes(type)) return { ok: false, error: 'Неизвестный тип гранаты.' };
    if (p.inventory.grenades.includes(type)) return { ok: false, error: 'Дубликаты гранат запрещены.' };
    if (p.inventory.grenades.length >= C.GRENADE_LIMIT) return { ok: false, error: 'Достигнут лимит в 3 гранаты.' };
    if (!this.economy.spend(p, cost)) return { ok: false, error: 'Недостаточно денег.' };
    p.inventory.grenades.push(type);
    return { ok: true, money: p.money, grenades: [...p.inventory.grenades] };
  }

  drop(p, slot) {
    this.ensure(p);
    if (!['primary', 'pistol'].includes(slot) || !p.inventory[slot]) return null;
    const item = p.inventory[slot];
    p.inventory[slot] = null;
    const s = p.state || {};
    const drop = { id: item.id, class: item.class, x: s.x || 0, y: s.y || 0, z: s.z || 0, ownerId: p.id };
    this.broadcast('weapon:dropped', drop);
    return drop;
  }

  onDeath(p) {
    this.ensure(p);
    p.alive = false;
    p.frozen = false;
    const drops = [];
    for (const slot of ['primary', 'pistol']) {
      const d = this.drop(p, slot);
      if (d) drops.push(d);
    }
    p.inventory.c4 = false;
    // Нож не выпадает. Броня и гранаты теряются по завершении раунда.
    return drops;
  }
}
module.exports = InventorySystem;
