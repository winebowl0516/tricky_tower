const es = require('esbuild');
const assert = require('node:assert/strict');

const bundled = es.buildSync({
  stdin: {
    contents: [
      "export * from './src/core/constants';",
      "export * from './src/core/rng';",
      "export * from './src/core/challenge';",
      "export * from './src/core/TowerEngine';",
      "export * from './src/input/keybinds';",
      "export * from './src/net/types';",
      "export * from './src/net/ranking';",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
}).outputFiles[0].text;

const mod = { exports: {} };
new Function('module', 'exports', 'require', bundled)(mod, mod.exports, require);
const api = mod.exports;

// 1. 程序化地形與隨機底座決定性測試
{
  const segA = api.getPlatformSegments('procedural', 'TOWER2026');
  const segB = api.getPlatformSegments('procedural', 'TOWER2026');
  assert.deepEqual(segA, segB, '相同種子的程序化地形必須完全一致');
  assert.ok(segA.length >= 2, '程序化地形至少應包含 2 塊平台');
  assert.ok(segA.some((s) => s.topY === 0), '程序化地形至少有一塊位於基準頂面 topY === 0');
  for (const s of segA) {
    assert.equal(Math.abs(s.w % api.HALF_BLOCK), 0, '平台寬度須對齊半格');
    assert.equal(Math.abs(s.cx % api.HALF_BLOCK), 0, '平台中心須對齊半格');
  }

  const pickA = api.resolvePlatformChoice('random', 'SEED99', '1');
  const pickB = api.resolvePlatformChoice('random', 'SEED99', '1');
  assert.equal(pickA, pickB, '同種子同局數的隨機底座必須一致');
  assert.ok(api.FIXED_PLATFORMS.includes(pickA), '隨機底座須落在 5 種固定底座內');
}

// 2. 每日挑戰與分享參數往返測試
{
  const d1 = api.getDailyChallenge(new Date('2026-12-31T01:00:00+08:00'));
  const d2 = api.getDailyChallenge(new Date('2026-12-31T22:30:00+08:00'));
  assert.equal(d1.date, '20261231');
  assert.deepEqual(d1, d2, '台北時區同一天應產出相同每日挑戰');

  const params = api.challengeParams(d1.config);
  const parsed = api.parseChallenge(params);
  assert.deepEqual(parsed, d1.config, 'challengeParams 與 parseChallenge 往返應完全一致');

  const speedCfg = {
    seed: 'AC2K',
    mode: 'race',
    raceTargetMeters: 15,
    hazardLevel: 'normal',
    platformType: 'normal',
    score: 24.85,
    challenger: '高塔大師',
  };
  assert.deepEqual(
    api.parseChallenge(api.challengeParams(speedCfg)),
    speedCfg,
    '帶速度成績與發起人名稱的挑戰連結往返應完全一致'
  );

  const puzzleParams = api.challengeParams({
    seed: 'PUZ123',
    mode: 'puzzle',
    raceTargetMeters: 15,
    hazardLevel: 'chaos',
    platformType: 'stepped',
  });
  const parsedPuzzle = api.parseChallenge(puzzleParams);
  assert.equal(parsedPuzzle.hazardLevel, 'off', '益智模式解析後干擾強度須強制為 off');
  assert.equal(api.parseChallenge(new URLSearchParams('challenge=1&seed=')), null, '缺少種子應回傳 null');
}

// 3. 壓縮快照編解碼（詞綴、巨型化、藤蔓融合、封頂旗標、浮島）
{
  const engine = new api.TowerEngine('SNAPTEST', {
    mode: 'race',
    raceTargetMeters: 15,
    maxLives: 3,
    hazardLevel: 'off',
    platformType: 'procedural',
    magicEnabled: true,
  });
  const snap = engine.getSnapshot(1);
  snap.stacked = [
    { id: 1, kind: 'T', x: 12, y: -42, angle: 0.25, stable: true, modifier: 'rock', scale: 1, vineWrapped: true, crown: false },
    { id: 2, kind: 'O', x: -20, y: -84, angle: 0, stable: true, modifier: 'ice', scale: 2, vineWrapped: false, crown: false },
    { id: 3, kind: 'cap', x: 0, y: -630, angle: 0, stable: true, modifier: null, scale: 1, vineWrapped: false, crown: true },
  ];
  snap.magic.islands = [{ id: 1, cx: 84, topY: -210, w: api.MAGIC.islandWidth, h: api.MAGIC.islandHeight }];

  const compact = api.encodeCompactSnapshot(snap);
  const decoded = api.decodeCompactSnapshot(compact, 'race', 15, 'procedural', 'SNAPTEST');
  assert.equal(decoded.stacked.length, 3);
  assert.equal(decoded.stacked[0].modifier, 'rock');
  assert.equal(decoded.stacked[0].vineWrapped, true);
  assert.equal(decoded.stacked[1].modifier, 'ice');
  assert.equal(decoded.stacked[1].scale, 2);
  assert.equal(decoded.stacked[2].kind, 'cap');
  assert.equal(decoded.stacked[2].crown, true);
  assert.equal(decoded.magic.islands.length, 1);
  assert.equal(decoded.magic.islands[0].cx, 84);
  assert.equal(decoded.magic.islands[0].topY, -210);
}

// 4. 錦標賽排序與勝負判定
{
  const raceRoom = {
    code: 'TEST',
    hostId: 'a',
    status: 'playing',
    mode: 'race',
    raceTargetMeters: 15,
    seed: 'S1',
    startAt: 0,
    roundId: 2,
    raceHostResolves: true,
    createdAt: 1,
    players: {
      a: { uid: 'a', name: 'A', joinedAt: 1 },
      b: { uid: 'b', name: 'B', joinedAt: 2 },
      c: { uid: 'c', name: 'C', joinedAt: 3 },
    },
    snapshots: {
      a: { h: 14, bh: 14, l: 3, rh: 0, st: 0, cy: 0, hy: 0, p: 10, t: 100, r: 2 },
      b: { h: 15, bh: 15, l: 3, rh: 3, st: 1, cy: 0, hy: 0, p: 12, t: 250, r: 2 },
      c: { h: 15, bh: 15, l: 3, rh: 3, st: 1, cy: 0, hy: 0, p: 12, t: 200, r: 2 },
    },
  };
  const raceRes = api.rankRound(raceRoom);
  assert.equal(raceRes.decided, true);
  assert.deepEqual(raceRes.ranked.map((p) => p.uid), ['c', 'b', 'a'], '競速應以先封頂完成者為第一名');

  const survivalRoom = {
    ...raceRoom,
    mode: 'survival',
    initialPlayers: 2,
    players: {
      a: { uid: 'a', name: 'A', joinedAt: 1 },
      b: { uid: 'b', name: 'B', joinedAt: 2 },
    },
    snapshots: {
      a: { h: 8, bh: 10, l: 0, rh: 0, st: 2, cy: 0, hy: 0, p: 8, t: 300, r: 2 },
      b: { h: 7, bh: 7, l: 2, rh: 0, st: 0, cy: 0, hy: 0, p: 7, t: 310, r: 2 },
    },
  };
  const survRes = api.rankRound(survivalRoom);
  assert.equal(survRes.decided, true, '2 人生存剩 1 人存活即應判定結算');
  assert.deepEqual(survRes.ranked.map((p) => p.uid), ['b', 'a'], '存活者應排在已淘汰者前面');
}

// 5. TowerEngine 物理步進與輕量 getPublishMeta 一致性
{
  const engine = new api.TowerEngine('PHYS01', {
    mode: 'survival',
    raceTargetMeters: 15,
    maxLives: 3,
    hazardLevel: 'normal',
    platformType: 'normal',
    magicEnabled: false,
  });
  for (let i = 0; i < 120; i++) {
    engine.step(api.FIXED_DT);
  }
  const meta = engine.getPublishMeta();
  const snap = engine.getSnapshot(1);
  assert.equal(meta.status, snap.status);
  assert.equal(meta.lives, snap.lives);
  assert.equal(meta.racePhase, null);
}

// 6. 自訂鍵位衝突交換、系統保留鍵防護與名稱格式化
{
  const def = api.cloneDefaultKeybinds();
  assert.equal(api.resolveActionForCode(def, 'ArrowLeft'), 'left');
  assert.equal(api.resolveActionForCode(def, 'KeyA'), 'left', '預設輔助鍵應生效');

  // 將左移與右移互換
  const swapped = api.assignKeybind(def, 'left', 'ArrowRight');
  assert.equal(swapped.left, 'ArrowRight');
  assert.equal(swapped.right, 'ArrowLeft', '衝突按鍵應自動互換');

  // 系統保留鍵不可覆蓋
  const blocked = api.assignKeybind(def, 'left', 'Escape');
  assert.equal(blocked.left, 'ArrowLeft', 'Escape 為保留鍵不可綁定');

  assert.equal(api.formatKeyCode('ArrowUp'), '↑');
  assert.equal(api.formatKeyCode('KeyE'), 'E');
  assert.equal(api.formatKeyCode('Space'), 'Space');
}

// 7. 彩蛋單一方塊種子測試（全 I 長條等）
{
  assert.equal(api.isFunSeed('ALLI'), true);
  assert.equal(api.isFunSeed('long'), true);
  assert.equal(api.isFunSeed('ABC123'), false);

  const bagI = new api.PieceBag('ALLI');
  for (let i = 0; i < 20; i++) {
    assert.equal(bagI.draw(), 'I', 'ALLI 種子每塊都必須是長條 I');
  }
  const bagO = new api.PieceBag('CUBE');
  for (let i = 0; i < 10; i++) {
    assert.equal(bagO.draw(), 'O', 'CUBE 種子每塊都必須是正方塊 O');
  }
}

console.log('CORE_LOGIC_OK');
