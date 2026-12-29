import { skinRequirements } from '../career';
import { skins, validSkin, type Skin } from './skins';
import { TowerRenderer } from './TowerRenderer';

const key = 'tricky_tower_skin_v1';

export function saveGuestSkin(skin: Skin): void {
  try { localStorage.setItem(key, skin); } catch { /* 本次遊戲仍可使用 */ }
}

export function loadSkin(accountSkin?: string): Skin {
  try {
    const skin = validSkin(accountSkin ?? localStorage.getItem(key));
    return skinRequirements()[skin] ? 'classic' : skin;
  } catch { return 'classic'; }
}

export function showSkins(panel: HTMLElement, selected: Skin, equip: (skin: Skin) => void): void {
  const requirements = skinRequirements();
  const section = document.createElement('section');
  section.innerHTML = '<h3>方塊外觀 <small>點選已解鎖的外觀套用</small></h3>';
  const list = document.createElement('div');
  list.className = 'skin-list';
  const choices = Object.keys(skins) as Skin[];
  const buttons = choices.map(skin => {
    const button = document.createElement('button');
    button.type = 'button';
    button.disabled = !!requirements[skin];
    const preview = document.createElement('canvas');
    preview.setAttribute('aria-hidden', 'true');
    TowerRenderer.renderNextPreview(preview, 'T', skin);
    const name = document.createElement('strong');
    name.textContent = skins[skin];
    button.append(preview, name, document.createElement('small'));
    button.addEventListener('click', () => {
      equip(skin);
      refresh(skin);
    });
    return button;
  });
  function refresh(current: Skin): void {
    buttons.forEach((button, i) => {
      const skin = choices[i];
      button.setAttribute('aria-pressed', String(skin === current));
      button.querySelector('small')!.textContent = requirements[skin] ? '🔒 ' + requirements[skin]
        : current === skin ? '✓ 使用中' : '套用';
    });
  }
  refresh(selected);
  list.append(...buttons);
  section.append(list);
  panel.querySelector('.milestones')?.before(section);
}
