import {t} from "./i18n.mjs";
import {ID, number, whole} from "./model.mjs";

const GRID = "swade-grid-inventory";
const EFFECTS = "swade-better-effects";
const SETTING = "swade-better-setting";
const MONEY = "swade-better-money.money";
export const PARTY_INVENTORIES = `${SETTING}.partyInventories`;
const PARTY_SOURCE = "party:";
const CONTAINER_ID = "inventorySourceId";
const INVENTORY_PANELS = {stored: "InventoryStored", carried: "InventoryCarried", unplaced: "InventoryUnplaced"};
export const isSwade = () => game.system.id === "swade";
const active = id => game.modules.get(id)?.active;
export const canTrackFlags = () => isSwade() && !!game.modules.get(EFFECTS)?.active;
const effects = () => canTrackFlags() ? game.modules.get(EFFECTS)?.api : null;

const inventoryAPI = () => isSwade() && active(GRID) ? game.modules.get(GRID).api : undefined;
export const inventorySourceOwner = source => source.split(".")[0];
export const partyInventorySource = actorId => PARTY_SOURCE + actorId;
export const inventoryLinkKey = ({name, flag, sources}) => JSON.stringify({name, flag, sources});
const partyForSource = key => game.actors.get(key.slice(PARTY_SOURCE.length));
const canRead = actor => actor?.testUserPermission(game.user, "OBSERVER");

export function partyInventoryFromFolder(folder) {
  if (!active(SETTING) || folder?.type !== "Actor" || game.folders.get(folder.id) !== folder) return null;
  const party = game.actors.get(folder.flags?.[SETTING]?.partyActor);
  return party?.type === "group" && !party.flags?.[SETTING]?.partyStorage?.partyId
    ? party : game.actors.find(actor => actor.type === "group" && actor.flags?.[SETTING]?.partyFolder === folder.id);
}

export function isPartyInventory(actor) {
  return active(SETTING) && actor?.type === "group" && !actor.flags?.[SETTING]?.partyStorage?.partyId
    && !!game.folders.get(actor.flags?.[SETTING]?.partyFolder);
}

function mountedVaults(party, grid) {
  if (!party || !grid || !active(SETTING) || !game.settings.settings.has(PARTY_INVENTORIES)) return null;
  const state = game.settings.get(SETTING, "partyInventories")?.[party.id];
  if (!state?.grid) return null;
  return (state.slots ?? []).flatMap(({actorId, rootId}) => {
    const actor = game.actors.get(actorId);
    return actor?.flags?.[SETTING]?.partyStorage?.partyId === party.id && actor.items.has(rootId) ? [actor] : [];
  });
}

function vaultInfo(actor, grid) {
  const info = actor.flags?.[SETTING]?.partyStorage;
  if (!grid || !info?.partyId) return null;
  const party = game.actors.get(info.partyId);
  const root = actor.items.get(info.rootId);
  return {rootId: info.rootId, name: root?.name || actor.name, party: party?.name};
}

function container(item, grid) {
  return grid && item && grid.isContainer(item);
}

function containerBySource(actor, id, grid) {
  if (!actor || !grid) return null;
  const exact = actor.items.get(id);
  if (container(exact, grid)) return exact;
  const matches = actor.items.filter(item => item.flags?.[ID]?.[CONTAINER_ID] === id && container(item, grid));
  return matches.length === 1 ? matches[0] : null;
}

export async function rememberInventoryContainers(sources) {
  const grid = inventoryAPI()?.containerStorage;
  for (const source of new Set(sources)) {
    const [actorId, itemId] = source.split(".");
    if (!itemId) continue;
    const item = containerBySource(game.actors.get(actorId), itemId, grid);
    if (item?.isOwner && !item.flags?.[ID]?.[CONTAINER_ID]) await item.setFlag(ID, CONTAINER_ID, itemId);
  }
}

const sourceKey = (actor, item) => item ? `${actor.id}.${item.id}` : actor.id;
const itemName = value => String(value ?? "").trim().normalize("NFKC").toLocaleLowerCase();

export function savedInventoryGroups(link) {
  const groups = new Map(Object.entries(link?.sourceGroups ?? {}).map(([key, values]) => [key, new Set(values)]));
  for (const source of link?.sources ?? []) {
    if ([...groups.values()].some(values => values.has(source))) continue;
    const key = inventorySourceOwner(source);
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(source);
  }
  return groups;
}

export function inventoryChoices(groups) {
  const grid = inventoryAPI()?.containerStorage;
  function actorChoices(actor, selected, root = true) {
    const vault = vaultInfo(actor, grid);
    const entries = root ? [{id: actor.id, label: t(vault ? "EntireVault" : "EntireInventory")}] : [];
    for (const item of actor.items) {
      if (item.id === vault?.rootId || !container(item, grid)) continue;
      const stableId = item.flags?.[ID]?.[CONTAINER_ID];
      const stable = stableId && containerBySource(actor, stableId, grid) === item;
      const current = sourceKey(actor, item);
      const id = stable && !selected.has(current) ? `${actor.id}.${stableId}` : current;
      entries.push({id, label: item.name});
    }
    return {key: actor.id, label: vault?.name ?? actor.name,
      entries: entries.map(entry => ({...entry, checked: selected.has(entry.id)}))};
  }
  return [...groups].map(([key, selected]) => {
    const partyGroup = key.startsWith(PARTY_SOURCE);
    const actor = partyGroup ? partyForSource(key) : game.actors.get(key);
    if (!actor) return {key, label: t("UnavailableSources"), unavailable: true};
    if (!partyGroup) return actorChoices(actor, selected);
    const vaults = mountedVaults(actor, grid);
    return {key, label: actor.name, entries: [{id: key, label: t("EntirePartyStash"), checked: selected.has(key)},
      ...(!vaults ? actorChoices(actor, selected, false).entries : [])],
    vaults: vaults?.map(vault => actorChoices(vault, selected))};
  });
}

function resolveSources(source, grid) {
  if (!source.startsWith(PARTY_SOURCE)) return [source];
  const party = partyForSource(source);
  if (!canRead(party) && !party?.testUserPermission(game.user, "LIMITED")) return null;
  return mountedVaults(party, grid)?.map(actor => actor.id) ?? [party.id];
}

function activeSources(link, grid) {
  const groups = Object.entries(link.sourceGroups ?? {});
  if (!groups.length) return link.sources;
  const listed = new Set(groups.flatMap(([, sources]) => sources));
  const included = new Set(link.sources.filter(source => !listed.has(source)));
  for (const [key, sources] of groups) {
    if (!key.startsWith(PARTY_SOURCE)) {
      for (const source of sources) included.add(source);
      continue;
    }
    const party = partyForSource(key);
    const vaults = mountedVaults(party, grid);
    const actors = new Set(vaults ? vaults.map(actor => actor.id) : [party?.id]);
    for (const source of sources) {
      if (source === key || actors.has(inventorySourceOwner(source))) included.add(source);
    }
  }
  return [...included];
}

export async function inventoryReader() {
  const gridAPI = inventoryAPI();
  const grid = gridAPI?.containerStorage;
  const cache = new Map();
  const api = effects();
  const itemFlags = new WeakMap();
  function inventory(actor) {
    if (!cache.has(actor.id)) {
      const vault = vaultInfo(actor, grid);
      const root = vault?.rootId;
      const items = actor.items.filter(item => item.id !== root && (grid
        ? grid.isGear(item) && !grid.isNaturalWeapon(item)
        : item.type === MONEY || item.isPhysicalItem || item.system?.quantity != null));
      const paths = new Map();
      let state;
      const gridState = () => state ??= gridAPI.inventory(actor);
      const pathOf = item => {
        if (!grid) return [];
        if (paths.has(item.id)) return paths.get(item.id);
        const state = gridState();
        const path = [];
        for (let id = item.id; id;) {
          id = grid.inventoryParent(state, id)?.id;
          if (!id || path.includes(id)) break;
          path.push(id);
        }
        paths.set(item.id, path);
        return path;
      };
      cache.set(actor.id, {vault, items, pathOf, gridState, label: [vault?.party, vault?.name || actor.name].filter(Boolean).join(" › ")});
    }
    return cache.get(actor.id);
  }
  const matchesFlag = (item, keyword, selector) => {
    if (!api || !selector) return false;
    if (!itemFlags.has(item)) itemFlags.set(item, new Set(api.getFlags(item)));
    return itemFlags.get(item).has(keyword) || gridAPI?.matchesFlag(item, selector) === true;
  };
  return (link, {details = false} = {}) => {
    const name = itemName(link.name);
    const flag = api && link.flag ? api.normalizeFlag(link.flag) : "";
    const locations = new Map();
    const counted = new Set();
    let total = 0;
    let missing = 0;
    const addLocation = (actor, containerId, label, itemId, panel, contribution = 0) => {
      if (!details) return;
      const key = `${sourceKey(actor, containerId && actor.items.get(containerId))}:${panel ?? ""}`;
      if (!locations.has(key)) locations.set(key, {actorId: actor.id, containerId, label, panel, itemIds: [], contribution: 0});
      const location = locations.get(key);
      if (itemId) location.itemIds.push(itemId);
      location.contribution += contribution;
    };
    const sources = new Set(activeSources(link, grid).flatMap(source => {
      const resolved = resolveSources(source, grid);
      if (!resolved) missing++;
      return resolved ?? [];
    }));
    for (const identifier of sources) {
      const [actorId, containerId] = identifier.split(".");
      const actor = game.actors.get(actorId);
      const selected = containerId ? containerBySource(actor, containerId, grid) : null;
      if (!canRead(actor) || (containerId && !grid)) {
        missing++;
        continue;
      }
      if (containerId && !container(selected, grid)) continue;
      const {vault, items, pathOf, gridState, label} = inventory(actor);
      const source = selected?.id ?? vault?.rootId;
      let found = false;
      if (source && !actor.items.has(source)) continue;
      for (const item of items) {
        if (!(name && itemName(item.name) === name) && !matchesFlag(item, flag, link.flag)) continue;
        const path = pathOf(item);
        if (source && !path.includes(source)) continue;
        found = true;
        if (counted.has(item.uuid)) continue;
        const quantity = number(item.system?.quantity ?? 1);
        const contribution = quantity * (item.type === MONEY ? number(item.system?.price) : 1);
        total += contribution;
        counted.add(item.uuid);
        if (details) {
          const location = path.filter(id => id !== vault?.rootId).reverse().map(id => actor.items.get(id)?.name).filter(Boolean);
          const nearest = path.find(id => container(actor.items.get(id), grid));
          const containerId = nearest ?? vault?.rootId;
          let panel;
          if (!containerId && grid && actor.type === "character") {
            const state = gridState();
            panel = state.stored.has(item.id) ? "stored" : state.placements.has(item.id) ? "carried" : "unplaced";
            location.push(t(INVENTORY_PANELS[panel]));
          }
          addLocation(actor, containerId, [label, ...location].join(" › "), item.id, panel, contribution);
        }
      }
      if (!found) addLocation(actor, source, selected && selected.id !== vault?.rootId ? `${label} › ${selected.name}` : label);
    }
    return {value: whole(total), missing, flagUnavailable: !!link.flag && !api,
      ...(details && {sources: [...locations.values()]})};
  };
}
