# AGENTS.md — Tricky Tower｜奇巧高塔

本專案為純前端 2D 物理疊高塔遊戲（Vite + TypeScript + HTML5 Canvas + Matter.js + Firebase Realtime Database），透過 GitHub Actions 部署至 GitHub Pages。

## 1. 常用指令與測試
- **建置與型別檢查**（Windows PowerShell 請使用 `.cmd`）：`npm.cmd run build`（執行 `tsc --noEmit && vite build`）
- **本機開發**：`npm.cmd run dev`
- **單人快速測試魔法**：網址加上 `?debugMagic=1`（僅限本機／測試，不計入全球榜）。
  - 按 `B` 立刻充能（連按可重抽法術）、`E` 施放白魔法、`C` 施放黑魔法（會直接套用於自身）。
  - 多人等待室點「1 人先開局練習」時，施放黑魔法同樣會套用於自身。
- 本專案目前無自動化測試框架；修改程式碼後至少執行 `npm.cmd run build` 驗證，若改動 `database.rules.json` 需確認 JSON 語法正確。

## 2. 專案結構
- `src/core/`：完全獨立於 DOM 與 Canvas 的核心模擬。
  - `TowerEngine.ts`：物理步進、操控、勝負規則、天氣干擾與黑白魔法邏輯。
  - `constants.ts` / `types.ts` / `pieces.ts` / `rng.ts`：平衡數值、型別、合併碰撞盒、程序化地形生成（`getPlatformSegments`）與可重現亂數（方塊用 `seed`、天氣用 `seed + '_HAZARD'`、魔法用 `seed + '_MAGIC'`、隨機地形用 `seed + '_MAP'`、隨機底座抽取用 `seed + '_PLAT_'`）。
- `src/render/TowerRenderer.ts`：主畫布與對手迷你畫布共用渲染器（`compact: true` 時自動套用省效能模式）。
- `src/net/`：Firebase 初始化（`firebase.ts`）、多人房間與事件同步（`MultiplayerManager.ts`）、壓縮快照編解碼（`types.ts`）、全球排行榜（`leaderboard.ts`）。
- `src/input/InputManager.ts`：DAS/ARR 鍵盤與觸控輸入。
- `src/audio/SoundEngine.ts`：Web Audio API 合成音效（含動態壓縮限幅器）。
- `src/main.ts`、`index.html`、`src/style.css`：UI 狀態機、HUD、覆蓋層與主迴圈。

## 3. 核心物理不變量（避免穿模與炸塔）
- **雙階段操控**：空中方塊為 Kinematic 精準操控；落地後轉為 Matter.js 複合剛體（`PIECE_COLLIDERS` 合併為 1～2 個平整長方形，避免接縫抖動）。
- **120Hz 雙子步進與限速**：`TowerEngine.step()` 以 `dt / 2` 呼叫 `Matter.Engine.update` 兩次，並透過 `clampDynamicVelocities()` 限制最高線速度（`13`）與角速度（`0.35`），`sleepThreshold` 須配合子步進維持在 `72` 左右。
- **禁止極端質量比**：Matter.js 序列衝量求解器在重塊壓輕塊（超過 ~5:1）時會壓穿模。請維持目前密度區間（岩石 `2.5×`、巨型化 `2×` 搭配 `0.65×` 密度補償、氣球 `0.85×`），重量感與彈跳感請靠摩擦係數、落地鎮壓光環與主動碰撞衝量表現。
- **複合剛體去重（藤蔓融合）**：白魔法「藤蔓」會將周圍 3～4 個方塊合併為單一 `Matter.Body`（若連到底座／浮島則整團 `isStatic: true`），各 `StackedPiece` 透過 `localOffsetX / localOffsetY / localAngle` 記錄相對偏移。任何對 `this.stacked` 剛體施加外力、喚醒、計質心或移除的迴圈，**必須依 `body.id` 去重**，並用 `getPieceWorldTransform()` 取得世界座標。
- **碰撞與推出保護**：
  - `findCollision` 垂直落地探測僅忽略 `hit.depth <= 2.2px` 的純左右擦邊；實質嵌入一律判定碰撞，避免穿透傾斜方塊。
  - 空中方塊在下落前與 `releaseActivePiece` 前須呼叫 `depenetrateActivePiece()`，防止被動態方塊（如彈力氣球）撞入後生成在重疊處。
  - 巨型化（`scale = 2`）使用獨立的 `probeExactGiant` / `probeSlideGiant` 探測剛體，不動態縮放頂點。

## 4. 遊戲規則與同步約定
- **魔法開放範圍**：僅多人對戰開啟（房主於等待室切換，預設開）；單人練習維持純物理。
- **模式例外**：益智模式（`puzzle`）停用自然災害與黑魔法，並改為每放置 `4` 塊充能 1 次白魔法（競速／生存為每 `4m` 一次性高度能量線）。生存模式（`survival`）且未滿血時，白魔法抽池才加入「回血」。
- **全球排行榜**：所有未開啟魔法（`!snap.magic.enabled`）的 Google 登入成績皆可依「模式 × 干擾強度 × 實際底座」上傳（含 5 種固定底座與 `procedural` 隨機地形專屬榜；選 `random` 抽中固定底座時自動歸入該底座榜）。`normal` 底座沿用既有 key 保留舊紀錄，其餘底座附加 `_p_${platformType}`。
- **`CompactPiece` 第 5 欄 `flags` 位元**：bit 0–2 詞綴（`1=vine, 2=rock, 3=ice, 4=bouncy`）、bit 3 巨型化（`8`）、bit 4 藤蔓融合外觀（`16`）、bit 5 競速封頂（`32`）。浮島座標透過 `CompactSnapshot.is`（`[cx, topY][]`）同步。
- **Firebase 規則部署**：`.github/workflows/deploy.yml` **只部署前端 `dist/` 至 GitHub Pages**，不會自動更新資料庫規則。修改 `database.rules.json` 後，必須手動同步至 Firebase Console（專案 `tricky-tower-a5e6c` → Realtime Database → 規則）。

## 5. 語言與風格
- 面向使用者的介面文字、註解、文件與 Git commit message 一律使用繁體中文（台灣）。
