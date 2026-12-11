import {localeKey, t} from "./i18n.mjs";
import {editDispositions} from "./editors.mjs";
import {installFactionCanvas, refreshFactionTokens} from "./faction-canvas.mjs";
import {registerFactionTokenConfig} from "./faction-token-config.mjs";
import {registerFactionEffects} from "./faction-effects.mjs";
import {refreshHistories} from "./history.mjs";
import {inventorySourceOwner, PARTY_INVENTORIES, partyInventorySource} from "./inventory.mjs";
import {ID} from "./model.mjs";
import {changeState, getState, primaryGM, registerStore, report, scheduleInventory} from "./store.mjs";
import {DEFAULT_PAGE_SIZE, PAGE_SIZE_SETTINGS, showTracker, updateTrackers} from "./tracker.mjs";

class DispositionSettings extends foundry.applications.api.ApplicationV2 {
  async render() {
    if (!game.user.isGM) return this;
    try {
      const updated = await editDispositions(getState()?.dispositions ?? {});
      if (updated) await changeState(state => { state.dispositions = updated; });
    } catch (error) { report(error); }
    return this;
  }
}

Hooks.once("init", () => {
  registerStore(refreshWindows);
  registerFactionTokenConfig();
  registerFactionEffects();
  for (const [kind, name] of [["resources", localeKey("ResourcesPerPage")], ["reputation", localeKey("MembersPerPage")]]) {
    game.settings.register(ID, PAGE_SIZE_SETTINGS[kind], {
      name, scope: "user", config: true,
      type: new foundry.data.fields.NumberField({min: 1, integer: true, nullable: false}),
      default: DEFAULT_PAGE_SIZE, onChange: updateTrackers
    });
  }
  game.settings.registerMenu(ID, "dispositions", {
    name: localeKey("ReputationDispositions"), label: localeKey("ConfigureDispositions"), hint: localeKey("DispositionSettingsHint"),
    icon: "fa-solid fa-handshake", type: DispositionSettings, restricted: true
  });
});

Hooks.on("getSceneControlButtons", controls => {
  if (!controls.tokens) return;
  const tools = controls.tokens.tools;
  const order = Math.max(0, ...Object.values(tools).map(tool => tool.order ?? 0).filter(Number.isFinite));
  for (const [index, [kind, title, icon]] of [
    ["resources", t("Resources"), "fa-solid fa-boxes-stacked"], ["reputation", t("Reputation"), "fa-solid fa-handshake"]
  ].entries()) {
    const name = `rr-${kind}`;
    tools[name] = {name, title, icon, order: order + index + 1, button: true, visible: true,
      onChange: (_event, active) => { if (active) void showTracker(kind).catch(report); }};
  }
});

let linkedActors = new Set();

function refreshWindows() {
  const state = getState();
  const sources = Object.values(state?.resources ?? {}).flatMap(category =>
    category.tabs.flatMap(tab => tab.entries.flatMap(entry => entry.link?.sources ?? [])));
  linkedActors = new Set(sources.map(inventorySourceOwner));
  updateTrackers();
  refreshHistories();
  refreshFactionTokens(state);
}

let characterSyncQueued = false;
function queueCharacterSync() {
  if (!primaryGM() || characterSyncQueued) return;
  characterSyncQueued = true;
  queueMicrotask(() => {
    characterSyncQueued = false;
    if (primaryGM()) void changeState().catch(report);
  });
}

function refreshCharacters() {
  updateTrackers();
  refreshHistories();
  refreshFactionTokens(getState());
  queueCharacterSync();
}

function refreshItems(document) {
  const actor = document.actor ?? document.parent?.actor ?? document.parent;
  const party = actor?.flags?.["swade-better-setting"]?.partyStorage?.partyId;
  if (actor?.documentName !== "Actor" || actor.isToken || actor.pack ||
    !(linkedActors.has(actor.id) || linkedActors.has(partyInventorySource(actor.id)) || (party && linkedActors.has(partyInventorySource(party))))) return;
  scheduleInventory();
  updateTrackers();
}

Hooks.once("ready", () => {
  installFactionCanvas();
  refreshWindows();
  queueCharacterSync();
  for (const event of ["createActor", "deleteActor", "createUser", "deleteUser"]) {
    Hooks.on(event, refreshCharacters);
  }
  const touches = (changes, paths) => Object.keys(foundry.utils.flattenObject(changes)).some(key => {
    const field = key.replace(/(^|\.)-=/g, "$1");
    return paths.some(path => field === path || field.startsWith(path + "."));
  });
  Hooks.on("updateActor", (actor, changes) => {
    if (actor.pack || actor.isToken) return;
    if (touches(changes, ["name", "img", "ownership", "type", "prototypeToken.flags." + ID,
      "flags.swade-better-setting.partyStorage", "flags.swade-grid-inventory"])) refreshCharacters();
  });
  Hooks.on("updateUser", (_user, changes) => {
    if (touches(changes, ["character", "role"])) refreshCharacters();
    else if (Object.hasOwn(changes, "name")) refreshHistories();
  });
  for (const event of ["createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(event, refreshItems);
  }
  Hooks.on("updateSetting", setting => {
    if (setting.key !== PARTY_INVENTORIES) return;
    scheduleInventory();
    updateTrackers();
  });
  Hooks.on("userConnected", () => {
    if (primaryGM()) void changeState().catch(report);
  });
});
