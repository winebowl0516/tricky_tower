# Tricky Tower｜奇巧高塔

一款靈感源自 **《Tricky Towers（難死塔）》** 的 2D 物理疊高塔網頁遊戲，採用 **Vite + TypeScript + HTML5 Canvas + Matter.js** 打造，支援純靜態部署至 **GitHub Pages**，並在架構上預留第二階段串接 **Firebase** 線上多人聯機。

## 目前完成功能（Phase 1：核心建造＋單人練習）

- **還原難死塔手感的物理系統**：
  - 空中階段採 Kinematic 精準操控，支援 **半格微調**、鍵盤長按連發（DAS / ARR）、90° 旋轉（含簡易 Wall Kick 推開）與沿塔側滑下。
  - 碰到底座或已堆疊方塊的瞬間，立刻轉交給 Matter.js 真實動態複合剛體接管，具備重力、摩擦力、碰撞與重心平衡。
  - 採用固定時間步長（60Hz）與高迭代物理求解，減少堆高時抖動並確保不同螢幕更新率手感一致。
- **視覺與回饋**：
  - 動態漸層天空：隨塔高從 **白晝 → 黃昏 → 星空** 平滑過渡，搭配視差雲朵、海面波浪與閃爍星塵。
  - 繪本石磚質感四格方塊、城堡底座、半格刻度、即時質心偏移指標、落點對齊輔助線與金色最高紀錄線。
  - 內建 Web Audio API 程式合成音效（無需外部音檔）、落地石粉粒子與微幅鏡頭震動。
  - 支援桌面鍵盤與行動裝置觸控按鈕，並透過 `localStorage` 記錄歷史最高高度。
- **為聯機預留的架構**：
  - `TowerEngine` 完全獨立於 DOM / Canvas，輸出可序列化的 `TowerSnapshot`。
  - 使用可指定種子的 **Mulberry32 + 7-Bag** 方塊生成器，只要輸入相同種子就會產生完全一致的方塊順序。

## 操作方式

| 按鍵 | 功能 |
| --- | --- |
| `←` / `→` 或 `A` / `D` | 左右移動（半格微調，可長按連發） |
| `↑` / `W` / `X` | 順時針旋轉 90° |
| `Z` / `Q` | 逆時針旋轉 90° |
| `↓` / `S` | 加速下降（Soft Drop） |
| `Space` | 急墜（Hard Drop） |
| `P` / `Esc` | 暫停／繼續 |
| `R` | 重新開始 |

## 本機開發與建置

```bash
npm install
npm run dev
npm run build
```

建置完成後的靜態檔案位於 `dist/`，`vite.config.ts` 已設定 `base: './'`，可直接部署至 GitHub Pages。

## 後續規劃（Phase 2：Firebase 多人聯機）

- 串接 Firebase Realtime Database（或 Firestore）建立房間碼與玩家配對大廳。
- 房主產生並廣播同一組 `seed`，各端獨立運行本地 `TowerEngine` 並定期同步 `TowerSnapshot`。
- 並排渲染多位玩家的高塔，加入競速（Race）／生存（Survival）規則與魔法干擾。
