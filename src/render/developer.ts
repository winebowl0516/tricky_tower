/** 只看 Firebase 核准的公開識別碼，不解析暱稱或房主提供的頭銜。 */
let developerUid: string | null = null;

export function isDeveloper(uid: string): boolean {
  return !!uid && uid === developerUid;
}

export function markPlayer(label: HTMLElement, uid: string): void {
  if (label.dataset.playerId !== uid) label.dataset.playerId = uid;
  const verified = isDeveloper(uid);
  label.classList.toggle('developer-name', verified);
  if (verified) label.title = '已驗證的遊戲開發者';
  else label.removeAttribute('title');
}

export function updateDeveloper(uid: string | null): void {
  developerUid = uid;
  // 排行榜及頒獎頁可能先於身分資料載入，直接更新標記，避免重播頒獎。
  for (const label of document.querySelectorAll<HTMLElement>('[data-player-id]')) {
    markPlayer(label, label.dataset.playerId ?? '');
  }
}
