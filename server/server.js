'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class TinyWebSocket extends EventEmitter {
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  constructor(socket, maxPayload = 8192) {
    super();
    this.socket = socket;
    this.readyState = 1;
    this.maxPayload = maxPayload;
    this.buffer = Buffer.alloc(0);
    this.closed = false;

    socket.on('data', chunk => this.consume(chunk));
    socket.on('error', () => this.finish());
    socket.on('close', () => this.finish());
  }

  send(value) {
    if (this.readyState !== 1) return;

    const data = Buffer.from(String(value));
    let head;

    if (data.length < 126) {
      head = Buffer.from([0x81, data.length]);
    } else if (data.length < 65536) {
      head = Buffer.alloc(4);
      head[0] = 0x81;
      head[1] = 126;
      head.writeUInt16BE(data.length, 2);
    } else {
      head = Buffer.alloc(10);
      head[0] = 0x81;
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(data.length), 2);
    }

    this.socket.write(Buffer.concat([head, data]));
  }

  close(code = 1000, reason = '') {
    if (this.readyState !== 1) return;

    this.readyState = 2;
    const text = Buffer.from(String(reason).slice(0, 100));
    const payload = Buffer.alloc(2 + text.length);

    payload.writeUInt16BE(code, 0);
    text.copy(payload, 2);

    this.socket.write(
      Buffer.concat([Buffer.from([0x88, payload.length]), payload]),
      () => this.socket.end()
    );
  }

  finish() {
    if (this.closed) return;

    this.closed = true;
    this.readyState = 3;
    this.emit('close');
  }

  consume(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const a = this.buffer[0];
      const b = this.buffer[1];
      const opcode = a & 15;
      const masked = !!(b & 128);

      let len = b & 127;
      let offset = 2;

      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;

        const big = this.buffer.readBigUInt64BE(2);

        if (big > BigInt(this.maxPayload)) {
          this.close(1009, 'message too large');
          return;
        }

        len = Number(big);
        offset = 10;
      }

      if (!masked || len > this.maxPayload) {
        this.close(1009, 'invalid frame');
        return;
      }

      if (this.buffer.length < offset + 4 + len) return;

      const mask = this.buffer.subarray(offset, offset + 4);
      offset += 4;

      const payload = Buffer.from(
        this.buffer.subarray(offset, offset + len)
      );

      this.buffer = this.buffer.subarray(offset + len);

      for (let i = 0; i < payload.length; i++) {
        payload[i] ^= mask[i & 3];
      }

      if (opcode === 8) {
        this.close(1000, '');
        this.finish();
        return;
      }

      if (opcode === 9) {
        const h = payload.length < 126
          ? Buffer.from([0x8a, payload.length])
          : Buffer.from([
              0x8a,
              126,
              payload.length >> 8,
              payload.length & 255
            ]);

        this.socket.write(Buffer.concat([h, payload]));
        continue;
      }

      if (opcode === 10) continue;

      if (opcode !== 1) {
        this.close(1003, 'text frames only');
        return;
      }

      this.emit('message', payload);
    }
  }
}

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(x => x.trim())
  .filter(Boolean);

class WebSocketServer extends EventEmitter {
  constructor({ server, maxPayload = 8192 } = {}) {
    super();
    this.maxPayload = maxPayload;

    server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      const origin = req.headers.origin;

      if (
        allowedOrigins.length &&
        origin &&
        !allowedOrigins.includes(origin)
      ) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      if (
        !key ||
        req.headers.upgrade?.toLowerCase() !== 'websocket'
      ) {
        socket.destroy();
        return;
      }

      const accept = crypto
        .createHash('sha1')
        .update(key + WS_GUID)
        .digest('base64');

      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
      );

      this.emit(
        'connection',
        new TinyWebSocket(socket, this.maxPayload),
        req
      );
    });
  }
}

const START_MONEY = 800;

const WEAPON_CONFIG = {
  'AK-47': {
    price: 2700,
    damage: 36,
    fireRate: 100,
    magazine: 30,
    reload: 2500,
    automatic: true
  },

  'M4A1': {
    price: 3100,
    damage: 33,
    fireRate: 90,
    magazine: 30,
    reload: 2500,
    automatic: true
  },

  'AWM': {
    price: 4750,
    damage: 100,
    fireRate: 1200,
    magazine: 5,
    reload: 3500,
    automatic: false
  }
};

const WebSocket = {
  OPEN: TinyWebSocket.OPEN
};

const PORT = Number(process.env.PORT || 3001);
const MAX_PLAYERS = 10;
const ROOM_TTL_MS = 120000;

const BUY_PHASE_MS = Number(
  process.env.NP_BUY_PHASE_MS || 15000
);

const ROUND_PHASE_MS = Number(
  process.env.NP_ROUND_PHASE_MS || 120000
);

const BOMB_TIMER_MS = Number(
  process.env.NP_BOMB_TIMER_MS || 35000
);

const rooms = new Map();
const sockets = new Map();

const now = () => Date.now();

const id = (n = 12) =>
  crypto.randomBytes(n).toString('hex');

const code = () =>
  crypto.randomBytes(4).toString('hex').toUpperCase();

const clean = (v, max = 20) =>
  String(v ?? '')
    .replace(/[<>\u0000-\u001f]/g, '')
    .trim()
    .slice(0, max) || 'PLAYER';

const send = (ws, type, data = {}) => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...data }));
  }
};

function publicPlayer(p) {
  return {
    id: p.id,
    nick: p.nick,
    team: p.team,
    ready: p.ready,
    online: p.online,
    ping: p.ping || 0,
    avatar: p.nick.slice(0, 2).toUpperCase(),
    x: p.state.x,
    y: p.state.y,
    z: p.state.z,
    yaw: p.state.yaw,
    pitch: p.state.pitch,
    weapon: p.state.weapon,
    firing: p.state.firing,
    money: p.money,
    inventory: p.inventory,
    ammo: p.ammo
  };
}

function roomSummary(r) {
  return {
    code: r.code,
    name: r.name,
    host: r.host,
    privacy: r.privacy,
    count: [...r.players.values()].filter(p => p.online).length,
    max: r.max,
    playing: r.playing
  };
}

function snapshot(r) {
  return {
    room: roomSummary(r),
    players: [...r.players.values()]
      .filter(p => p.online)
      .map(publicPlayer),
    chat: r.chat.slice(-30)
  };
}

function broadcast(r, type, data = {}) {
  const msg = JSON.stringify({ type, ...data });

  for (const p of r.players.values()) {
    if (
      p.online &&
      p.ws?.readyState === WebSocket.OPEN
    ) {
      p.ws.send(msg);
    }
  }
}

function emitRoom(r) {
  broadcast(r, 'room:update', snapshot(r));
}

function removePlayer(r, p, reason = 'left') {
  if (!r.players.has(p.id)) return;

  r.players.delete(p.id);

  if (p.ws) {
    sockets.delete(p.ws);
  }

  if (r.host === p.id) {
    const next = [...r.players.values()].find(x => x.online);
    r.host = next?.id || null;
  }

  broadcast(r, 'player:left', {
    id: p.id,
    reason
  });

  if (!r.players.size) {
    rooms.delete(r.code);
    return;
  }

  emitRoom(r);
}

function sendError(ws, message) {
  send(ws, 'error', { message });
}

function joinRoom(ws, msg) {
  const c = String(msg.code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);

  const r = rooms.get(c);

  if (!r) {
    return sendError(
      ws,
      'Комната не найдена или уже закрыта.'
    );
  }

  let p = null;

  if (msg.resumeToken) {
    p = [...r.players.values()].find(
      x => x.resumeToken === msg.resumeToken
    );
  }

  if (r.playing && !p) {
    return sendError(
      ws,
      'Матч уже начался. Новые игроки не принимаются.'
    );
  }

  if (!p) {
    if (
      [...r.players.values()].filter(x => x.online).length >= r.max
    ) {
      return sendError(
        ws,
        'В комнате нет свободных мест.'
      );
    }

    const ctCount = [...r.players.values()]
      .filter(x => x.team === 'CT').length;

    const tCount = [...r.players.values()]
      .filter(x => x.team === 'T').length;

    const team = ctCount <= tCount ? 'CT' : 'T';

    p = {
      id: id(8),
      resumeToken: id(24),
      nick: clean(msg.nick),
      team,
      ready: false,
      online: true,
      ws,
      ping: 0,
      lastState: now(),
      lastPos: null,

      state: {
        x: 0,
        y: 0,
        z: 58,
        yaw: 0,
        pitch: 0,
        weapon: 0,
        firing: false
      },

      money: START_MONEY,
      inventory: [],
      ammo: {}
    };
  } else {
    p.online = true;
    p.ws = ws;
    p.nick = clean(msg.nick || p.nick);
    p.lastState = now();
  }

  sockets.set(ws, {
    room: r,
    player: p
  });

  send(ws, 'room:joined', {
    self: p.id,
    resumeToken: p.resumeToken,
    ...snapshot(r)
  });

  emitRoom(r);
}

function handle(ws, msg) {
  const link = sockets.get(ws);

  if (msg.type === 'rooms:list') {
    send(ws, 'rooms:list', {
      rooms: [...rooms.values()]
        .filter(r => r.privacy === 'public' && !r.playing)
        .map(roomSummary)
    });
    return;
  }

  if (msg.type === 'room:create') {
    if (link) {
      return sendError(
        ws,
        'Вы уже находитесь в комнате.'
      );
    }

    let c = code();

    while (rooms.has(c)) {
      c = code();
    }

    const r = {
      code: c,
      name: clean(msg.name || 'NEON LOBBY', 32),
      privacy: msg.privacy === 'private' ? 'private' : 'public',
      max: Math.max(
        2,
        Math.min(MAX_PLAYERS, Number(msg.max) || 5)
      ),
      host: null,
      players: new Map(),
      chat: [],
      playing: false,
      createdAt: now()
    };

    rooms.set(c, r);

    joinRoom(ws, {
      code: c,
      nick: msg.nick
    });

    const p = sockets.get(ws)?.player;

    if (p) {
      r.host = p.id;
      p.ready = true;
      emitRoom(r);
    }

    return;
  }

  if (msg.type === 'room:join') {
    if (link) {
      return sendError(
        ws,
        'Сначала покиньте текущую комнату.'
      );
    }

    return joinRoom(ws, msg);
  }

  if (!link) {
    return sendError(
      ws,
      'Сначала подключитесь к комнате.'
    );
  }

  const { room: r, player: p } = link;

  if (msg.type === 'shop:buy') {
    if (!r.playing) {
      return sendError(ws, 'Матч ещё не начался.');
    }

    if (r.phase !== 'buy') {
      return sendError(
        ws,
        'Покупка доступна только во время закупки.'
      );
    }

    const weapon = String(msg.weapon || '');
    const config = WEAPON_CONFIG[weapon];

    if (!config) {
      return sendError(
        ws,
        'Такого оружия нет в магазине.'
      );
    }

    if (p.inventory.includes(weapon)) {
      return sendError(
        ws,
        'Это оружие уже куплено.'
      );
    }

    if (p.money < config.price) {
      return sendError(
        ws,
        'Недостаточно денег.'
      );
    }

    p.money -= config.price;
    p.inventory.push(weapon);
    p.ammo[weapon] = config.magazine;

    send(ws, 'shop:result', {
      success: true,
      weapon,
      money: p.money,
      inventory: p.inventory,
      ammo: p.ammo
    });

    emitRoom(r);
    return;
  }

  if (msg.type === 'shop:state') {
    send(ws, 'shop:state', {
      money: p.money,
      inventory: p.inventory,
      ammo: p.ammo,
      weapons: WEAPON_CONFIG
    });

    return;
  }

  if (msg.type === 'room:leave') {
    p.online = false;
    removePlayer(r, p, 'left');
    return;
  }

  if (msg.type === 'player:ready') {
    p.ready = !!msg.ready;
    emitRoom(r);
    return;
  }

  if (msg.type === 'room:settings') {
    if (r.host !== p.id) {
      return sendError(
        ws,
        'Настройки доступны только создателю.'
      );
    }

    r.name = clean(msg.name || r.name, 32);
    r.privacy = msg.privacy === 'private'
      ? 'private'
      : 'public';

    r.max = Math.max(
      2,
      Math.min(MAX_PLAYERS, Number(msg.max) || r.max)
    );

    emitRoom(r);
    return;
  }

  if (msg.type === 'room:kick') {
    if (r.host !== p.id) {
      return sendError(
        ws,
        'Исключать игроков может только создатель.'
      );
    }

    const target = r.players.get(String(msg.playerId));

    if (!target || target.id === p.id) return;

    send(target.ws, 'room:kicked', {});
    removePlayer(r, target, 'kicked');
    return;
  }

  if (msg.type === 'room:start') {
    if (r.host !== p.id) {
      return sendError(
        ws,
        'Начать матч может только создатель.'
      );
    }

    const online = [...r.players.values()]
      .filter(x => x.online);

    if (online.length < 2) {
      return sendError(
        ws,
        'Для сетевого матча нужно минимум два игрока.'
      );
    }

    if (!online.every(x => x.ready)) {
      return sendError(
        ws,
        'Все игроки должны нажать «Готов».'
      );
    }

    r.playing = true;
    r.phase = 'buy';
    r.round = 1;
    r.buyEnds = now() + BUY_PHASE_MS;
    r.roundEnds = now() + BUY_PHASE_MS + ROUND_PHASE_MS;
    r.objective = null;
    r.action = null;
    r.score = { CT: 0, T: 0 };

    broadcast(r, 'match:start', {
      seed: crypto.randomInt(1, 0x7fffffff),
      startedAt: now(),
      round: r.round,
      players: online.map(publicPlayer)
    });

    return;
  }

  if (msg.type === 'game:event') {
    if (!r.playing) {
      return sendError(ws, 'Матч ещё не начался.');
    }

    if (msg.event === 'plant:start') {
      const site =
        msg.site === 'A' ? 'A' :
        msg.site === 'B' ? 'B' : null;

      const sx = site === 'A' ? -19 : 19;
      const sz = -88;

      if (
        p.team !== 'T' ||
        r.phase !== 'live' ||
        r.objective ||
        !site ||
        Math.hypot(
          p.state.x - sx,
          p.state.z - sz
        ) > 13
      ) {
        return sendError(
          ws,
          'Сервер отклонил начало установки.'
        );
      }

      r.action = {
        kind: 'plant',
        playerId: p.id,
        site,
        startedAt: now()
      };

      return;
    }

    if (msg.event === 'plant:cancel') {
      if (r.action?.playerId === p.id) {
        r.action = null;
      }

      return;
    }

    if (msg.event === 'plant') {
      const site =
        msg.site === 'A' ? 'A' :
        msg.site === 'B' ? 'B' : null;

      const sx = site === 'A' ? -19 : 19;
      const sz = -88;

      if (
        p.team !== 'T' ||
        r.phase !== 'live' ||
        r.objective ||
        !site ||
        r.action?.kind !== 'plant' ||
        r.action.playerId !== p.id ||
        r.action.site !== site ||
        now() - r.action.startedAt < 2800 ||
        Math.hypot(
          p.state.x - sx,
          p.state.z - sz
        ) > 13
      ) {
        return sendError(
          ws,
          'Сервер отклонил установку устройства.'
        );
      }

      r.action = null;

      r.objective = {
        site,
        plantedAt: now(),
        expiresAt: now() + BOMB_TIMER_MS
      };

      r.phase = 'planted';

      broadcast(r, 'match:event', {
        event: 'plant',
        site,
        by: p.id,
        at: now()
      });

      return;
    }

    if (msg.event === 'defuse:start') {
      if (
        p.team !== 'CT' ||
        r.phase !== 'planted' ||
        !r.objective
      ) {
        return sendError(
          ws,
          'Нельзя начать обезвреживание.'
        );
      }

      const sx = r.objective.site === 'A' ? -19 : 19;
      const sz = -88;

      if (
        Math.hypot(
          p.state.x - sx,
          p.state.z - sz
        ) > 13
      ) {
        return sendError(
          ws,
          'Слишком далеко от устройства.'
        );
      }

      r.action = {
        kind: 'defuse',
        playerId: p.id,
        startedAt: now()
      };

      return;
    }

    if (msg.event === 'defuse:cancel') {
      if (r.action?.playerId === p.id) {
        r.action = null;
      }

      return;
    }

    if (msg.event === 'defuse') {
      if (
        p.team !== 'CT' ||
        r.phase !== 'planted' ||
        !r.objective ||
        r.action?.kind !== 'defuse' ||
        r.action.playerId !== p.id ||
        now() - r.action.startedAt < 4800
      ) {
        return sendError(
          ws,
          'Сервер отклонил обезвреживание.'
        );
      }

      const sx = r.objective.site === 'A' ? -19 : 19;
      const sz = -88;

      if (
        Math.hypot(
          p.state.x - sx,
          p.state.z - sz
        ) > 13
      ) {
        return sendError(
          ws,
          'Слишком далеко от устройства.'
        );
      }

      r.action = null;
      r.objective = null;
      r.phase = 'result';
      r.score.CT++;

      broadcast(r, 'match:event', {
        event: 'defuse',
        by: p.id,
        score: r.score
      });

      return;
    }

    if (msg.event === 'grenade') {
      if (!['smoke', 'flash', 'he'].includes(msg.grenade)) {
        return;
      }

      if (!p.lastGrenade || now() - p.lastGrenade > 800) {
        p.lastGrenade = now();

        broadcast(r, 'match:event', {
          event: 'grenade',
          grenade: msg.grenade,
          by: p.id,
          x: p.state.x,
          y: p.state.y,
          z: p.state.z
        });
      }

      return;
    }

    if (msg.event === 'shot') {
      if (!p.lastShot || now() - p.lastShot > 45) {
        p.lastShot = now();

        broadcast(r, 'match:event', {
          event: 'shot',
          by: p.id,
          x: p.state.x,
          y: p.state.y + 1.5,
          z: p.state.z,
          yaw: p.state.yaw,
          pitch: p.state.pitch,
          weapon: p.state.weapon
        });
      }

      return;
    }
  }

  if (msg.type === 'round:next') {
    if (r.host !== p.id) {
      return sendError(
        ws,
        'Следующий раунд может начать только создатель.'
      );
    }

    if (r.phase !== 'result') {
      return sendError(
        ws,
        'Раунд ещё не завершён.'
      );
    }

    r.round = (r.round || 1) + 1;

    if (r.round > 12) {
      r.round = 1;
      r.score = { CT: 0, T: 0 };
    }

    if (r.round === 7) {
      for (const pl of r.players.values()) {
        pl.team = pl.team === 'T' ? 'CT' : 'T';
      }
    }

    r.phase = 'buy';
    r.buyEnds = now() + BUY_PHASE_MS;
    r.roundEnds = now() + BUY_PHASE_MS + ROUND_PHASE_MS;
    r.objective = null;
    r.action = null;

    broadcast(r, 'match:event', {
      event: 'round',
      round: r.round,
      teams: [...r.players.values()].map(x => ({
        id: x.id,
        team: x.team
      })),
      score: r.score
    });

    return;
  }

  if (msg.type === 'chat:send') {
    const text = String(msg.text || '')
      .replace(/[\u0000-\u001f]/g, '')
      .trim()
      .slice(0, 300);

    if (!text) return;

    const item = {
      id: id(6),
      playerId: p.id,
      nick: p.nick,
      text,
      at: now()
    };

    r.chat.push(item);

    if (r.chat.length > 100) {
      r.chat.shift();
    }

    broadcast(r, 'chat:message', { item });
    return;
  }

  if (msg.type === 'player:state') {
    const s = msg.state || {};
    const nums = ['x', 'y', 'z', 'yaw', 'pitch'];

    if (!nums.every(k => Number.isFinite(s[k]))) {
      return;
    }

    const x = Math.max(-155, Math.min(155, s.x));
    const y = Math.max(-2, Math.min(40, s.y));
    const z = Math.max(-155, Math.min(155, s.z));

    const t = now();
    const elapsed = Math.max(
      0.02,
      (t - p.lastState) / 1000
    );

    if (p.lastPos) {
      const dist = Math.hypot(
        x - p.lastPos.x,
        z - p.lastPos.z
      );

      if (dist > Math.max(2.5, elapsed * 14 + 1)) {
        return;
      }
    }

    p.lastState = t;
    p.lastPos = { x, z };

    p.state = {
      x,
      y,
      z,
      yaw: Math.max(
        -Math.PI * 4,
        Math.min(Math.PI * 4, s.yaw)
      ),
      pitch: Math.max(
        -1.3,
        Math.min(1.3, s.pitch)
      ),
      weapon: Math.max(
        0,
        Math.min(4, Math.trunc(s.weapon) || 0)
      ),
      firing: !!s.firing
    };

    return;
  }

  if (msg.type === 'ping') {
    send(ws, 'pong', {
      sent: msg.sent,
      serverTime: now()
    });

    return;
  }
}

const server = http.createServer((req, res) => {
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*'
  });

  res.end(JSON.stringify({
    name: 'Neon Protocol Match Server',
    status: 'online',
    rooms: rooms.size,
    protocol: 1
  }));
});

const wss = new WebSocketServer({
  server,
  maxPayload: 8192
});

wss.on('connection', ws => {
  let count = 0;
  let windowStart = now();

  ws.on('message', raw => {
    try {
      const t = now();

      if (t - windowStart > 1000) {
        windowStart = t;
        count = 0;
      }

      if (++count > 40) {
        sendError(ws, 'Слишком много запросов.');
        ws.close(1008, 'rate limit');
        return;
      }

      const msg = JSON.parse(raw.toString());

      if (!msg || typeof msg.type !== 'string') {
        return;
      }

      handle(ws, msg);
    } catch {
      sendError(ws, 'Некорректный сетевой пакет.');
    }
  });

  ws.on('close', () => {
    const link = sockets.get(ws);

    if (!link) return;

    const { room: r, player: p } = link;

    sockets.delete(ws);

    if (p.ws !== ws) return;

    p.online = false;
    p.ws = null;
    p.disconnectedAt = now();

    broadcast(r, 'player:offline', {
      id: p.id
    });

    emitRoom(r);

    setTimeout(() => {
      if (
        r.players.get(p.id) === p &&
        !p.online &&
        now() - p.disconnectedAt >= ROOM_TTL_MS
      ) {
        removePlayer(r, p, 'timeout');
      }
    }, ROOM_TTL_MS + 100);
  });
});

setInterval(() => {
  for (const r of rooms.values()) {
    if (
      r.playing &&
      r.phase === 'buy' &&
      now() >= r.buyEnds
    ) {
      r.phase = 'live';
      r.roundEnds = now() + ROUND_PHASE_MS;

      broadcast(r, 'match:event', {
        event: 'phase',
        phase: 'live',
        round: r.round
      });
    }

    if (
      r.playing &&
      r.phase === 'live' &&
      r.roundEnds &&
      now() >= r.roundEnds
    ) {
      r.phase = 'result';
      r.score.CT++;

      broadcast(r, 'match:event', {
        event: 'round-timeout',
        score: r.score
      });
    }

    if (r.action) {
      const ap = r.players.get(r.action.playerId);

      const ax = r.action.kind === 'plant'
        ? (r.action.site === 'A' ? -19 : 19)
        : (r.objective?.site === 'A' ? -19 : 19);

      if (
        !ap ||
        !ap.online ||
        Math.hypot(
          ap.state.x - ax,
          ap.state.z + 88
        ) > 13
      ) {
        r.action = null;
      }
    }

    if (
      r.playing &&
      r.phase === 'planted' &&
      r.objective &&
      now() >= r.objective.expiresAt
    ) {
      r.action = null;
      r.objective = null;
      r.phase = 'result';
      r.score.T++;

      broadcast(r, 'match:event', {
        event: 'explode',
        score: r.score
      });
    }

    const players = [...r.players.values()]
      .filter(p =>
        p.online &&
        p.ws?.readyState === WebSocket.OPEN
      );

    if (!players.length) continue;

    const states = players.map(p => ({
      id: p.id,
      ...p.state,
      team: p.team,
      nick: p.nick
    }));

    for (const p of players) {
      send(p.ws, 'world:state', {
        players: states.filter(x => x.id !== p.id),
        serverTime: now()
      });
    }
  }
}, 50);

setInterval(() => {
  for (const r of rooms.values()) {
    for (const p of r.players.values()) {
      if (
        p.online &&
        p.ws?.readyState === WebSocket.OPEN
      ) {
        send(p.ws, 'ping', {
          sent: now()
        });
      }
    }
  }
}, 5000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(
    `Neon Protocol server listening on :${PORT}`
  );
});
