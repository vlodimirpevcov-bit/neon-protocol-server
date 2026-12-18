'use strict';

// Толщина и плотность задаются физическим слоем карты, а не клиентом.
const MATERIALS = Object.freeze({
  wood:      { maxThickness: 0.55, damageFactor: 0.65 },
  plywood:   { maxThickness: 0.35, damageFactor: 0.72 },
  sheetmetal:{ maxThickness: 0.18, damageFactor: 0.45 },
  glass:     { maxThickness: 0.12, damageFactor: 0.80 },
  concrete:  { maxThickness: 0, damageFactor: 0 },
  steel:     { maxThickness: 0, damageFactor: 0 },
  unknown:   { maxThickness: 0, damageFactor: 0 }
});

class PenetrationSystem {
  constructor({ maxSurfaces = 3 } = {}) { this.maxSurfaces = maxSurfaces; }

  resolve(baseDamage, tracedSurfaces = []) {
    let damage = Math.max(0, Number(baseDamage) || 0);
    let penetrations = 0;
    for (const surface of tracedSurfaces.slice(0, this.maxSurfaces)) {
      const rule = MATERIALS[surface.material] || MATERIALS.unknown;
      const thickness = Math.max(0, Number(surface.thickness) || 0);
      if (!rule.maxThickness || thickness > rule.maxThickness) {
        return { damage: 0, penetrations, stoppedBy: surface.material || 'unknown' };
      }
      damage *= rule.damageFactor;
      penetrations++;
      if (damage < 1) return { damage: 0, penetrations, stoppedBy: surface.material || 'unknown' };
    }
    return { damage: Math.round(damage), penetrations, stoppedBy: null };
  }

  // Урон от падения намеренно всегда равен нулю.
  fallDamage() { return 0; }

  headshotDamage({ damage, helmet, weakWeapon = false }) {
    if (helmet && weakWeapon) return Math.max(1, Math.round(damage * 0.65));
    return damage;
  }
}
module.exports = PenetrationSystem;
