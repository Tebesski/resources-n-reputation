import {t} from "./i18n.mjs";
import {number, whole} from "./model.mjs";

const GRID = "swade-grid-inventory";
const EFFECTS = "swade-better-effects";
const SETTING = "swade-better-setting";
let gridPromise;

export const isSwade = () => game.system.id === "swade";
const active = id => game.modules.get(id)?.active;
export const canTrackFlags = () => isSwade() && !!game.modules.get(EFFECTS)?.active;
const effects = () => canTrackFlags() ? game.modules.get(EFFECTS)?.api : null;

async function gridModel() {
  if (!isSwade() || !active(GRID)) return null;
  gridPromise ??= import("../../swade-grid-inventory/scripts/model.mjs").catch(error => {
    console.error(t("ModuleTitle"), t("GridInventoryLoadError"), error);
    return null;
  });
  return gridPromise;
}

function vaultInfo(actor, grid) {
  const info = actor.flags?.[SETTING]?.partyStorage;
  if (!grid || !info?.partyId) return null;
  const party = game.actors.get(info.partyId);
  const root = actor.items.get(info.rootId);
  return {rootId: info.rootId, name: root?.name || actor.name, party: party?.name};
}

function container(item, grid) {
  return grid && item && (item.type === grid.CONTAINER || grid.settings(item).container?.enabled);
}

const sourceKey = (actor, item) => item ? `${actor.id}.${item.id}` : actor.id;
const itemName = value => String(value ?? "").trim().normalize("NFKC").toLocaleLowerCase();

export async function inventoryChoices(selected = []) {
  if (!isSwade()) return [];
  const grid = await gridModel();
  const selectedIds = new Set(selected);
  const allIds = new Set();
  const inventories = game.actors.map(actor => {
    const vault = vaultInfo(actor, grid);
    const label = [vault?.party, vault?.name || actor.name].filter(Boolean).join(" › ");
    const entries = [{id: actor.id, label: vault ? t("EntireVault") : t("EntireInventory")}];
    for (const item of actor.items) {
      if (item.id !== vault?.rootId && container(item, grid)) entries.push({id: sourceKey(actor, item), label: item.name});
    }
    for (const entry of entries) {
      allIds.add(entry.id);
      entry.checked = selectedIds.has(entry.id);
    }
    return {label, entries, open: selectedIds.size > 0 && entries.some(entry => entry.checked)};
  }).sort((a, b) => a.label.localeCompare(b.label));
  const unavailable = selected.filter(id => !allIds.has(id));
  if (unavailable.length) inventories.push({label: t("UnavailableSources"), open: true,
    entries: unavailable.map(id => ({id, label: t("MissingInventoryOrContainer"), checked: true}))});
  return inventories;
}

export async function inventoryReader() {
  const grid = await gridModel();
  const cache = new Map();
  const api = effects();
  const gridAPI = game.modules.get(GRID)?.api;
  const itemFlags = new WeakMap();
  function inventory(actor) {
    if (!cache.has(actor.id)) {
      const vault = vaultInfo(actor, grid);
      const root = vault?.rootId;
      const items = actor.items.filter(item => item.id !== root && (grid
        ? grid.isGear(item) && !grid.isNaturalWeapon(item)
        : item.isPhysicalItem || item.system.quantity != null));
      const paths = new Map();
      let state;
      const pathOf = item => {
        if (!grid) return [];
        if (paths.has(item.id)) return paths.get(item.id);
        state ??= gridAPI?.inventory?.(actor) ?? grid.buildState(actor.items.contents, grid.baseSlots(actor));
        const path = [];
        for (let id = item.id; id;) {
          id = grid.inventoryParent(state, id)?.id;
          if (!id || path.includes(id)) break;
          path.push(id);
        }
        paths.set(item.id, path);
        return path;
      };
      cache.set(actor.id, {actor, vault, items, pathOf, label: [vault?.party, vault?.name || actor.name].filter(Boolean).join(" › ")});
    }
    return cache.get(actor.id);
  }
  const matchesFlag = (item, keyword, selector) => {
    if (!api || !selector) return false;
    if (!itemFlags.has(item)) itemFlags.set(item, new Set(api.getFlags(item)));
    return itemFlags.get(item).has(keyword) || gridAPI?.matchesFlag(item, selector) === true;
  };
  return link => {
    const name = itemName(link.name);
    const flag = api && link.flag ? api.normalizeFlag(link.flag) : "";
    const sources = new Set();
    const counted = new Set();
    let total = 0;
    let missing = 0;
    for (const identifier of link.sources) {
      const [actorId, containerId] = identifier.split(".");
      const actor = game.actors.get(actorId);
      const selected = containerId ? actor?.items.get(containerId) : null;
      if (!actor || (containerId && !container(selected, grid)) || !actor.testUserPermission(game.user, "OBSERVER")) {
        missing++;
        continue;
      }
      const {vault, items, pathOf, label} = inventory(actor);
      const source = selected?.id ?? vault?.rootId;
      const locations = new Set();
      if (source && !actor.items.has(source)) {
        missing++;
        continue;
      }
      for (const item of items) {
        if (!(name && itemName(item.name) === name) && !matchesFlag(item, flag, link.flag)) continue;
        const path = pathOf(item);
        if (source && !path.includes(source)) continue;
        if (!counted.has(item.uuid)) {
          total += number(item.system?.quantity ?? 1);
          counted.add(item.uuid);
        }
        const location = path.filter(id => id !== vault?.rootId).reverse().map(id => actor.items.get(id)?.name).filter(Boolean);
        locations.add([label, ...location].join(" › "));
      }
      if (!locations.size) locations.add(selected ? `${label} › ${selected.name}` : label);
      for (const location of locations) sources.add(location);
    }
    return {value: whole(total), sources: [...sources], missing, flagUnavailable: !!link.flag && !api};
  };
}
