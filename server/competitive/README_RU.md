# Neon Protocol — Competitive Match Framework (Node.js)

Это модульный серверный каркас для текущего проекта: CommonJS, Node.js >= 20,
собственный WebSocket-сервер. Он не использует Unity/Unreal/Photon.

## Что внутри
- `GameManager.js` — фазы, 15 раундов, таймеры, Half-Time после раунда 8, MVP.
- `EconomyManager.js` — стартовый баланс, hard cap, loss bonus, kill rewards.
- `TeamManager.js` — запрет смены команд в competitive, овербаланс и автобаланс casual.
- `InventorySystem.js` — слоты, броня, гранаты без дубликатов, дроп оружия, C4.
- `BombSystem.js` — 3.5 сек plant, 5 сек defuse, 40 сек таймер.
- `PenetrationSystem.js` — серверная формула прострела по материалам и нулевой fall damage.

## ВАЖНО: это модульный каркас, а не уже подключённый патч `server.js`
Текущий `server.js` проекта обрабатывает `game:event`, `player:state` и `round:next`
непосредственно в одном файле. Для реальной эксплуатации нужно подключить экземпляр
`GameManager` на каждую комнату и направить в него серверные события. Не удаляйте
текущий `server.js` и не загружайте этот каталог как замену ему.

## Подключение (пример)
```js
const GameManager = require('./competitive/GameManager');

const match = new GameManager({
  players: room.players,
  mode: 'competitive',
  broadcast: (type, data) => broadcast(room, type, data)
});

// В игровом цикле сервера:
setInterval(() => match.tick(), 50);

// При старте матча:
match.start();

// При установке бомбы:
const ok = match.requestPlantStart(player, site);

// После завершения серверного 3.5-секундного действия:
match.requestPlantComplete(player);

// При смерти:
match.onDeath(victim, killer, weaponClass);
```

## Обязательные интеграционные задачи
1. Создавать ровно один `GameManager` на каждую комнату при `room:start`.
2. Удалить клиентское право `round:next`; в competitive этот пакет должен отклоняться.
3. Маршрутизировать plant/defuse/buy/death/kill только через GameManager.
4. В `player:state` добавить серверную проверку скорости, ускорения, координат и заморозки.
5. Не принимать от клиента `damage`, `winner`, `money`, `team`, `weaponClass` как достоверные данные.
6. Добавить серверный hit validation: серверная трассировка луча/проверка геометрии, проверка дистанции, угла, скорострельности и ammo. Сейчас WebGL-клиент не предоставляет серверу авторитетную физику.
7. Подключить реальную геометрию карты к `PenetrationSystem`: сервер должен сам получать список поверхностей Raycast/Trace. Клиентский список материалов доверенным не является.
8. Для BuyZone/PlantZone задать серверные координаты и радиусы карты; не принимать флаг `inBuyZone` от клиента.
9. Для звука `wire-click` клиент должен проигрывать звук по событию `bomb:defuse-start`.
10. Для C4-крепления на Spine клиент должен визуализировать `inventory.c4`; сервер хранит только факт владения предметом.

## Текущие ограничения
- Для строгого server-authoritative FPS недостаточно пересылать координаты от клиента. Нужна серверная симуляция движения и hitbox/raycast.
- `PenetrationSystem` принимает результаты серверного Trace как вход; он не создаёт физический Trace сам, потому что в текущем проекте нет серверного 3D physics engine.
- Материальные коэффициенты — стартовые игровые параметры, их нужно плейтестить.
- Правило "все 15 раундов" означает, что матч не заканчивается досрочно при 8 победах. После 15-го раунда победитель определяется по счёту.
- Полная смена сторон после 8-го раунда сбрасывает деньги до $800 и экипировку, как запрошено.

## Сигналы для UI
`match:state`, `round:freeze`, `round:active`, `round:result`, `match:half-time`,
`match:ended`, `economy:update`, `inventory:update`, `bomb:planted`,
`bomb:defuse-start`, `bomb:defused`, `player:death`, `weapon:dropped`.
