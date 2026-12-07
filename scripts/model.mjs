import {t} from "./i18n.mjs";
export {ID} from "./i18n.mjs";

export const ENTITY_TITLES = {
  resource: {new: "NewResource", edit: "EditResource", remove: "DeleteResource"},
  faction: {new: "NewFaction", edit: "EditFaction", remove: "DeleteFaction"},
  member: {new: "NewMember", edit: "EditMember", remove: "DeleteMember"}
};
export const PARTY = "party";
export const PC_GROUP = "player-characters";
export const ICONS = {
  party: "icons/svg/holy-shield.svg", category: "icons/svg/item-bag.svg", pc: "icons/svg/mystery-man.svg",
  resource: "icons/svg/coins.svg", faction: "icons/svg/castle.svg", member: "icons/svg/mystery-man.svg"
};

export const DISPOSITIONS = [
  {key: "hostile", min: -100, nameKey: "Hostile", icon: "icons/svg/skull.svg", colour: "#e72124", native: "HOSTILE", standard: true},
  {key: "unfriendly", min: -59, nameKey: "Unfriendly", icon: "icons/svg/downgrade.svg", colour: "#a65a32", native: "HOSTILE"},
  {key: "neutral", min: 0, nameKey: "Neutral", icon: "icons/svg/circle.svg", colour: "#f1d836", native: "NEUTRAL", standard: true},
  {key: "friendly", min: 20, nameKey: "Friendly", icon: "icons/svg/upgrade.svg", colour: "#43dfdf", native: "FRIENDLY", standard: true},
  {key: "allied", min: 60, nameKey: "Allied", icon: "icons/svg/angel.svg", colour: "#36618e", native: "FRIENDLY"}
];
export const NATIVE_DISPOSITIONS = {HOSTILE: "Hostile", NEUTRAL: "Neutral", FRIENDLY: "Friendly"};

export const clone = value => structuredClone(value);
export const makeId = () => foundry.utils.randomID();
export const pcId = id => `pc-${id}`;
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const maybeNumber = value => value === "" || value == null || !Number.isFinite(Number(value)) ? null : Number(value);
export const number = value => maybeNumber(value) ?? 0;
export const whole = value => Math.round(number(value)) || 0;
export const colour = (value, fallback) => /^#[\da-f]{6}$/i.test(value ?? "") ? value.toLowerCase() : fallback;

export function entity(type, fields = {}) {
  const tracker = type === "resource" ? {mode: "flat", target: 10, min: null, max: null} : {};
  const faction = type === "faction" ? {members: [], dispositions: {}} : {};
  const member = type === "member" ? {portrait: {x: 0, y: 0, scale: 1}} : {};
  return {id: makeId(), type, name: "", icon: ICONS[type], shortDescription: "", description: "", value: 0, appearance: {},
    ...tracker, ...faction, ...member, ...fields};
}

export const tab = (name, entries = []) => ({id: makeId(), name, entries});
export const category = (fields = {}) => ({icon: "", name: "", access: {all: false, owners: false, users: []}, tabs: [], ...fields});

export function newState() {
  const resource = entity("resource", {name: t("SampleResourceName"), shortDescription: t("SampleResourceSummary"), mode: "goal", value: 4, target: 10,
    description: t("SampleResourceDescription")});
  const faction = entity("faction", {name: t("SampleFactionName"), shortDescription: t("SampleFactionSummary"),
    description: t("SampleFactionDescription"), members: [
      entity("member", {name: t("SampleStewardName"), icon: "icons/svg/cowled.svg", shortDescription: t("SampleStewardSummary"), description: t("SampleStewardDescription")}),
      entity("member", {name: t("SampleWardenName"), icon: "icons/svg/mystery-man.svg", shortDescription: t("SampleWardenSummary"), description: t("SampleWardenDescription")})
    ]});
  return {
    version: 5, dispositions: {},
    groups: {[PC_GROUP]: {id: PC_GROUP, name: t("PlayerCharacterGroup"), children: []}},
    order: [{group: PC_GROUP}], removedPCs: [],
    resources: {[PARTY]: category({id: PARTY, tabs: [tab(t("Resources"), [resource])]})},
    reputation: {[PARTY]: reputationCategory(category({id: PARTY}), [faction])}
  };
}

function reputationCategory(entry, factions = []) {
  const {tabs, ...fields} = entry;
  return {...fields, factions};
}

export function migrateState(state) {
  if (!state || ![1, 2, 3, 4].includes(state.version)) return state;
  const next = clone(state);
  if (state.version === 1) {
    for (const [id, entry] of Object.entries(next.reputation)) {
      next.reputation[id] = reputationCategory(entry, entry.tabs.flatMap(tab => tab.entries));
    }
  }
  if (state.version < 3) {
    for (const category of Object.values(next.resources)) {
      for (const tab of category.tabs) for (const entry of tab.entries) {
        entry.value = whole(entry.value);
        entry.target = Math.max(1, whole(entry.target));
        if (entry.min != null) entry.min = whole(entry.min);
        if (entry.max != null) entry.max = whole(entry.max);
        for (const mode of ["milestones", "levels"]) if (entry[mode]) {
          const stages = new Map();
          for (const stage of entry[mode]) {
            const value = clamp(whole(stage.value), 1, entry.target);
            const prior = stages.get(value);
            if (!prior) stages.set(value, {...stage, value});
            else {
              prior.name = [...new Set([prior.name, stage.name].filter(Boolean))].join(" / ");
              prior.consequence = [...new Set([prior.consequence, stage.consequence].filter(Boolean))].join(" · ");
            }
          }
          entry[mode] = [...stages.values()];
        }
      }
    }
    for (const snap of Object.values(next.inventory ?? {})) {
      if (Number.isFinite(snap.value)) snap.value = whole(snap.value);
      if (Number.isFinite(snap.lastConfirmed)) snap.lastConfirmed = whole(snap.lastConfirmed);
    }
  }
  for (const {factions} of Object.values(next.reputation)) {
    for (const faction of factions) {
      const tiers = faction.dispositions ??= {};
      if (state.version < 4) for (const tier of DISPOSITIONS) if (!tier.standard) tiers[tier.key] ??= {};
      if (tiers.neutral?.min == null && Object.entries(tiers).some(([key, tier]) => key !== "neutral" && tier?.min === 0)) {
        tiers.neutral = {...tiers.neutral, min: -19};
      }
    }
  }
  next.version = 5;
  return next;
}

export function getCharacter(id) { return id ? game.actors.get(id) : null; }

export function isPC(actor) {
  if (!actor || actor.isToken || actor.pack || actor.flags?.["swade-better-setting"]?.partyStorage?.partyId) return false;
  return game.users.some(user => !user.isGM && user.character?.id === actor.id)
    || ["character", "pc", "playerCharacter", "player-character"].includes(actor.type)
    || (!["npc", "group", "party", "vehicle", "loot", "hazard", "familiar"].includes(actor.type) && actor.hasPlayerOwner);
}

export function isActorOwner(actor, user) {
  return !!actor && (user.character?.id === actor.id || actor.testUserPermission(user, "OWNER"));
}

export function canObserve(entry, user = game.user) {
  if (!entry) return false;
  if (entry.id === PARTY || user.isGM) return true;
  const access = entry.access;
  return access.all || access.users.includes(user.id)
    || (access.owners && isActorOwner(getCharacter(entry.actorId), user));
}

export function reputationCover(state, faction, member) {
  const key = member ? `${faction.originId || faction.id}.${member.originId || member.id}` : (faction.originId || faction.id);
  const shared = state.reputationCovers?.[key] ?? {};
  const local = (member ?? faction).reputationVisibility;
  if (!local) return shared;
  const cover = {...local};
  for (const [field, covered] of Object.entries(shared)) if (covered) cover[field] = true;
  return cover;
}

export function changeReputationCover(state, faction, member, cover, {local = false} = {}) {
  if (local) {
    (member ?? faction).reputationVisibility = clone(cover);
    return;
  }
  const key = member ? `${faction.originId || faction.id}.${member.originId || member.id}` : (faction.originId || faction.id);
  const covers = state.reputationCovers ??= {};
  if (Object.values(cover ?? {}).some(Boolean)) covers[key] = cover;
  else delete covers[key];
}

export function canSeeReputation(state, faction, member, user = game.user) {
  if (!faction || user.isGM) return true;
  return !reputationCover(state, faction).hidden && (!member || !reputationCover(state, faction, member).hidden);
}

export function lookupEntry(state, kind, {categoryId, tabId, factionId, id}) {
  const category = state?.[kind][categoryId];
  if (!canObserve(category)) return {};
  const resource = kind === "resources";
  const tab = resource ? category.tabs.find(tab => tab.id === tabId) : undefined;
  const faction = factionId && category.factions?.find(entry => entry.id === factionId);
  const list = resource ? tab?.entries : factionId ? faction?.members : category.factions;
  const entry = list?.find(entry => entry.id === id);
  if (!resource && !canSeeReputation(state, faction || entry, faction ? entry : null)) return {};
  return {category, tab, faction, list, entry};
}

export function categoryDisplay(entry) {
  const actor = getCharacter(entry.actorId);
  const party = entry.id === PARTY;
  return {name: entry.name || (party ? t("Party") : actor?.name || t("PlayerCharacter")),
    icon: entry.icon || (party ? ICONS.party : actor?.img || (entry.actorId ? ICONS.pc : ICONS.category))};
}

export function ensureResourcePC(state, actor, {explicit = false} = {}) {
  const id = pcId(actor.id);
  if (state.resources[id]) return id;
  if (!explicit && state.removedPCs.includes(actor.id)) return null;
  state.removedPCs = state.removedPCs.filter(removed => removed !== actor.id);
  state.resources[id] = playerCategory(actor, [tab(t("Resources"))]);
  if (!state.groups[PC_GROUP]) {
    state.groups[PC_GROUP] = {id: PC_GROUP, name: t("PlayerCharacterGroup"), children: []};
    state.order.unshift({group: PC_GROUP});
  }
  state.groups[PC_GROUP].children.push(id);
  return id;
}

function playerCategory(actor, tabs = []) {
  return category({id: pcId(actor.id), actorId: actor.id, name: "", icon: "", tabs,
    access: {all: false, owners: true, users: []}});
}

export function syncPCs(state, actors) {
  state.removedPCs = state.removedPCs.filter(id => getCharacter(id));
  for (const actor of actors) {
    if (!isPC(actor)) continue;
    ensureResourcePC(state, actor);
    state.reputation[pcId(actor.id)] ??= {...reputationCategory(playerCategory(actor)), seen: []};
  }
  for (const entry of Object.values(state.reputation)) {
    if (entry.actorId && !getCharacter(entry.actorId)) delete state.reputation[entry.id];
  }
  for (const entry of Object.values(state.resources)) {
    if (entry.actorId && !getCharacter(entry.actorId)) removeResourceCategory(state, entry.id, {suppress: false});
  }
}

// Party nodes retain their IDs in each recipient. The seen list records both inherited and locally removed nodes.
export function syncReputation(state) {
  const party = state.reputation[PARTY];
  for (const target of Object.values(state.reputation)) {
    if (target.id === PARTY) continue;
    const seen = new Set(target.seen ?? []);
    const synchronize = (source, destination, withMembers) => {
      for (const node of source) {
        let local = destination?.find(entry => entry.id === node.id);
        if (!seen.has(node.id)) {
          seen.add(node.id);
          if (!local && destination) {
            local = clone(node);
            if (withMembers) local.members = [];
            destination.push(local);
          }
        }
        if (withMembers) synchronize(node.members, local?.members, false);
      }
    };
    synchronize(party.factions, target.factions, true);
    target.seen = [...seen];
  }
}

export function copyEntity(entry, {members = true, independent = false} = {}) {
  const copy = {...clone(entry), id: makeId(), originId: entry.originId ?? entry.id};
  delete copy.transferSource;
  if (independent) {
    delete copy.originId;
    delete copy.reputationVisibility;
  }
  if (copy.members) copy.members = members ? copy.members.map(member => copyEntity(member, {independent})) : [];
  return copy;
}

export function uniqueName(name, entries) {
  const normalise = value => value.trim().normalize("NFKC").toLowerCase();
  const names = new Set(entries.map(entry => normalise(entry.name)));
  let candidate = name;
  for (let count = 2; names.has(normalise(candidate)); count++) candidate = t("CopyNumberedName", {name, count});
  return candidate;
}

export function correspondingEntry(entries, source) {
  const origin = source.originId ?? source.id;
  return entries.find(entry => entry.id === source.id)
    ?? entries.find(entry => (entry.originId ?? entry.id) === origin)
    ?? entries.find(entry => entry.name.trim().toLowerCase() === source.name.trim().toLowerCase());
}

const appearanceKeys = ["border", "borderColour", "inset", "useNameColour", "nameColour", "shadow", "shadowColour", "glitch1", "glitch2"];
const dispositionAppearance = {dispositionIcons: "icon", dispositionColours: "colour", dispositionBackdrops: "transparent"};

function syncFields(target, source, keys) {
  for (const key of keys) {
    if (Object.hasOwn(source, key)) target[key] = clone(source[key]);
    else delete target[key];
  }
}

function syncDispositionTiers(target, source, reputation, artwork) {
  const visual = Object.entries(dispositionAppearance).filter(([option]) => artwork.has(option)).map(([, field]) => field);
  if (!reputation && !visual.length) return;
  const standard = DISPOSITIONS.filter(tier => tier.standard).map(tier => tier.key);
  const prior = target.dispositions ?? {};
  const incoming = source.dispositions ?? {};
  const active = new Set([...standard, ...Object.keys(reputation ? incoming : prior)]);
  target.dispositions = Object.fromEntries([...active].map(key => {
    const tier = {...prior[key]};
    if (reputation) syncFields(tier, incoming[key] ?? {}, ["name", "min", "native", "maximum"]);
    if (Object.hasOwn(incoming, key) || standard.includes(key)) syncFields(tier, incoming[key] ?? {}, visual);
    return [key, tier];
  }));
}

export function synchronisePartyEntry(state, kind, {entry, sourceTab, faction, players, fields, appearance}) {
  const selected = new Set(fields);
  const artwork = new Set(appearance);
  const publish = (source, entries, {sourceFaction, members = true} = {}) => {
    let target = correspondingEntry(entries, source);
    if (!target) {
      target = entity(source.type, {name: source.name});
      if (source.type !== "resource") target.id = source.id;
      entries.push(target);
    }
    target.originId = source.originId ?? source.id;
    syncFields(target, source, ["name", "shortDescription"].filter(key => selected.has(key)));
    syncFields(target, source, ["icon", "backdrop", "portrait", "banner"].filter(key => artwork.has(key)));
    syncFields(target.appearance ??= {}, source.appearance ?? {}, appearanceKeys.filter(key => artwork.has(key)));
    if (source.type === "resource" && selected.has("counter")) {
      syncFields(target, source, ["value", "mode", "target", "min", "max", "milestones", "levels", "link"]);
    }
    if (source.type !== "resource" && selected.has("reputation")) {
      syncFields(target, source, ["value", "reputationConsequences", "relationships"]);
    }
    if (source.type === "faction") syncDispositionTiers(target, source, selected.has("reputation"), artwork);
    if (source.type !== "resource" && selected.has("visibility")) {
      target.reputationVisibility = clone(sourceFaction ? reputationCover(state, sourceFaction, source) : reputationCover(state, source));
    }
    if (members && source.members) {
      for (const member of source.members) publish(member, target.members, {sourceFaction: source});
    }
    return target;
  };
  let count = 0;
  for (const target of Object.values(state.reputation)) {
    if (target.id === PARTY || !players.includes(target.id)) continue;
    if (kind === "resources") {
      const actor = getCharacter(target.actorId);
      if (!actor) continue;
      const category = state.resources[ensureResourcePC(state, actor, {explicit: true})];
      const origin = sourceTab.originId ?? sourceTab.id;
      let destination = correspondingEntry(category.tabs, sourceTab);
      if (!destination) {
        destination = {...tab(sourceTab.name), originId: origin};
        category.tabs.push(destination);
      }
      destination.originId ??= origin;
      publish(entry, destination.entries);
    } else if (faction) {
      const destination = correspondingEntry(target.factions, faction) ?? publish(faction, target.factions, {members: false});
      publish(entry, destination.members, {sourceFaction: faction});
    } else publish(entry, target.factions);
    count++;
  }
  return count;
}

export function removePartyCopies(state, kind, entry, players) {
  const origin = entry.originId ?? entry.id;
  const keep = candidate => candidate.id !== entry.id && (candidate.originId ?? candidate.id) !== origin;
  for (const id of players) {
    if (id === PARTY || !state.reputation[id]) continue;
    if (kind === "resources") {
      for (const tab of state.resources[id]?.tabs ?? []) tab.entries = tab.entries.filter(keep);
    } else {
      for (const faction of state.reputation[id].factions) faction.members = faction.members.filter(keep);
    }
  }
}

export function removeResourceCategory(state, id, {suppress = true} = {}) {
  if (id === PARTY) return;
  const actorId = state.resources[id]?.actorId;
  if (suppress && actorId && !state.removedPCs.includes(actorId)) state.removedPCs.push(actorId);
  delete state.resources[id];
  state.order = state.order.filter(node => node.category !== id);
  for (const group of Object.values(state.groups)) group.children = group.children.filter(child => child !== id);
}

export function removeGroup(state, id, removeChildren) {
  const group = state.groups[id];
  if (!group) return;
  if (removeChildren) for (const child of group.children) removeResourceCategory(state, child);
  state.order = state.order.flatMap(node => node.group === id
    ? (removeChildren ? [] : group.children.map(category => ({category}))) : [node]);
  delete state.groups[id];
}

export function moveSide(state, source, target, position) {
  if (source.id === target.id || source.id === PARTY) return;
  const sourceNode = source.kind === "group" ? {group: source.id} : {category: source.id};
  let group;
  if (source.kind === "category") {
    group = target.kind === "group" && position === "inside" ? state.groups[target.id]
      : Object.values(state.groups).find(entry => entry.children.includes(target.id));
  }
  if (group) {
    state.order = state.order.filter(node => node.category !== source.id);
    for (const entry of Object.values(state.groups)) entry.children = entry.children.filter(id => id !== source.id);
    const index = group.children.indexOf(target.id);
    group.children.splice(index < 0 ? group.children.length : index + Number(position === "after"), 0, source.id);
    return;
  }
  const targetGroup = target.kind === "category" && Object.values(state.groups).find(entry => entry.children.includes(target.id));
  state.order = state.order.filter(node => node[source.kind] !== source.id);
  if (source.kind === "category") {
    for (const entry of Object.values(state.groups)) entry.children = entry.children.filter(id => id !== source.id);
  }
  const index = state.order.findIndex(node => node[targetGroup ? "group" : target.kind] === (targetGroup?.id ?? target.id));
  state.order.splice(index < 0 ? state.order.length : index + Number(position === "after"), 0, sourceNode);
}

export function reorder(entries, from, to, after) {
  if (from === to) return;
  const source = entries.findIndex(entry => entry.id === from);
  if (source < 0 || !entries.some(entry => entry.id === to)) return;
  const [item] = entries.splice(source, 1);
  entries.splice(entries.findIndex(entry => entry.id === to) + Number(after), 0, item);
}

