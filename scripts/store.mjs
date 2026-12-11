import {t} from "./i18n.mjs";
import {inventoryReader, isSwade, rememberInventoryContainers} from "./inventory.mjs";
import {clamp, clone, ID, migrateState, newState, syncPCs, syncReputation} from "./model.mjs";
import {recordManualChanges, updateInventoryHistory} from "./activity.mjs";
import {reputationBounds} from "./meters.mjs";

let queue = Promise.resolve();
let inventoryJob;
let scheduled;
let inventoryAgain = false;

export const getState = () => migrateState(game.settings.get(ID, "trackers"));
const legacyInventoryTotals = () => game.settings.get(ID, "inventoryTotals");
export const getInventoryTotals = () => getState()?.inventory ?? legacyInventoryTotals();
export const isLinked = entry => !!entry.link && isSwade();
export const primaryGM = () => game.user.isGM && (!game.users.activeGM || game.users.activeGM.id === game.user.id);
export const report = error => {
  console.error(t("ModuleTitle"), error);
  ui.notifications.error(error.message ?? String(error));
};

export function registerStore(onChange) {
  game.settings.register(ID, "trackers", {scope: "world", config: false, type: Object, default: null, onChange});
  game.settings.register(ID, "inventoryTotals", {scope: "world", config: false, type: Object, default: {}, onChange});
}

export function changeState(operation = () => {}, {activity = {}, inventoryRefresh = false} = {}) {
  if (!game.user.isGM) return Promise.resolve();
  const result = queue.then(async () => {
    const original = game.settings.get(ID, "trackers");
    const migrated = migrateState(original);
    const next = migrated ? clone(migrated) : newState();
    let prompts = [];
    operation(next);
    if (!inventoryRefresh) {
      syncPCs(next, game.actors);
      syncReputation(next);
      for (const category of Object.values(next.reputation)) {
        for (const faction of category.factions) {
          if (!Object.values(faction.dispositions ?? {}).some(tier => tier.maximum)) continue;
          const {min, max} = reputationBounds(faction);
          for (const entry of [faction, ...faction.members]) {
            entry.value = clamp(entry.value, min ?? -Infinity, max ?? Infinity);
          }
        }
      }
      prompts = recordManualChanges(migrated, next, {userId: game.user.id, ...activity}, isLinked);
    }
    if (JSON.stringify(next) !== JSON.stringify(original)) await game.settings.set(ID, "trackers", next);
    if (!inventoryRefresh) scheduleInventory();
    return prompts;
  });
  queue = result.catch(() => {});
  return result;
}

export function scheduleInventory() {
  if (!game.ready || !primaryGM() || !isSwade()) return;
  clearTimeout(scheduled);
  scheduled = setTimeout(() => void refreshInventory().catch(report), 130);
}

async function refreshInventory() {
  if (!primaryGM()) return;
  if (inventoryJob) {
    inventoryAgain = true;
    return inventoryJob;
  }
  inventoryJob = (async () => {
    const resources = Object.values(getState()?.resources ?? {});
    await rememberInventoryContainers(resources.flatMap(category =>
      category.tabs.flatMap(tab => tab.entries.flatMap(entry => entry.link?.sources ?? []))));
    const read = await inventoryReader();
    await changeState(state => {
      if (primaryGM()) updateInventoryHistory(state, state.inventory ?? legacyInventoryTotals(), read);
    }, {inventoryRefresh: true});
  })();
  try {
    await inventoryJob;
  } finally {
    inventoryJob = null;
    if (inventoryAgain) {
      inventoryAgain = false;
      scheduleInventory();
    }
  }
}
