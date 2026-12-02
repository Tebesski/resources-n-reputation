import {t} from "./i18n.mjs";
import {relationshipTarget} from "./activity.mjs";
import {appearance} from "./appearance.mjs";
import {adjustedValue, dispositionStages, normaliseStages, STAGE_MODES} from "./meters.mjs";
import {category, categoryDisplay, changeReputationCover, clamp, clone, colour, entity, ICONS, ID, makeId,
  NATIVE_DISPOSITIONS, PARTY, PC_GROUP, pcId, reputationCover, tab} from "./model.mjs";

const VERSION = 1;
const ENTITY_FIELDS = {resource: "FieldResource", faction: "FieldFaction", member: "FieldMember"};
export const TRANSFER_SECTIONS = {resources: "Resources", reputation: "Reputation"};
const pickKey = (...parts) => JSON.stringify(parts);
const leaf = (label, ...parts) => ({label, key: pickKey(...parts)});
const branch = (label, children) => ({label, children});

function resourceSections(state) {
  const placed = new Set([PARTY]);
  const root = state.resources[PARTY] ? [{category: state.resources[PARTY]}] : [];
  function take(id) {
    if (placed.has(id) || !state.resources[id]) return null;
    placed.add(id);
    return state.resources[id];
  }
  for (const node of state.order) {
    if (node.group && state.groups[node.group]) {
      const {id, name, children} = state.groups[node.group];
      const categories = children.map(take).filter(Boolean);
      if (categories.length) root.push({group: {id, name}, categories});
    } else if (node.category) {
      const category = take(node.category);
      if (category) root.push({category});
    }
  }
  for (const id of Object.keys(state.resources)) {
    const category = take(id);
    if (category) root.push({category});
  }
  return root;
}

export function exportTree(state, kind) {
  const resource = category => {
    const path = ["resources", category.id];
    return branch(categoryDisplay(category).name, category.tabs.length ? category.tabs.map(tab => {
      const keys = [...path, tab.id];
      return branch(tab.name, tab.entries.length ? tab.entries.map(entry => leaf(entry.name, ...keys, entry.id))
        : [leaf(t("EmptyTab"), ...keys)]);
    }) : [leaf(t("EmptyCategory"), ...path)]);
  };
  const resources = resourceSections(state).map(node => node.group ? branch(node.group.name, node.categories.map(resource))
    : resource(node.category));
  const reputation = Object.values(state.reputation).map(category => {
    const path = ["reputation", category.id];
    return branch(categoryDisplay(category).name, category.factions.map(faction => branch(faction.name, [
      leaf(t("FactionSettings"), ...path, faction.id),
      ...faction.members.map(member => leaf(member.name, ...path, faction.id, member.id))
    ])));
  }).filter(node => node.children.length);
  return Object.entries({resources, reputation}).filter(([, nodes]) => nodes.length).map(([key, nodes]) =>
    ({...branch(t(TRANSFER_SECTIONS[key]), nodes), open: key === kind, checked: key === kind}));
}

function categoryData(category, group) {
  const {id, actorId} = category;
  return {id, name: categoryDisplay(category).name, icon: category.icon,
    scope: id === PARTY ? "party" : actorId ? "pc" : "custom", ...(actorId && {actorId}), ...(group && {group})};
}

function copyFields(entry, keys) {
  return Object.fromEntries(keys.filter(key => entry[key] !== undefined).map(key => [key, entry[key]]));
}

const COMMON_FIELDS = ["id", "name", "icon", "shortDescription", "description", "value", "appearance", "backdrop"];

export function makeTransfer(state, {world, title}, selected, readInventory, totals = {}) {
  const has = (...keys) => selected.has(pickKey(...keys));
  const resources = resourceSections(state).flatMap(node => (node.categories ?? [node.category]).flatMap(category => {
    const path = ["resources", category.id];
    const tabs = category.tabs.flatMap(({id, name, entries}) => {
      const chosen = entries.filter(entry => has(...path, id, entry.id)).map(entry => {
        const fields = copyFields(entry, [...COMMON_FIELDS, "mode", "target", "min", "max", ...STAGE_MODES]);
        if (!entry.link) return fields;
        const live = readInventory?.(entry.link);
        const cached = totals[entry.id];
        if (live && !live.missing && !live.flagUnavailable) fields.value = live.value;
        else if (cached?.link === JSON.stringify(entry.link)) fields.value = cached.lastConfirmed ?? cached.value;
        return fields;
      });
      return chosen.length || has(...path, id) ? [{id, name, entries: chosen}] : [];
    });
    return tabs.length || has(...path) ? [{...categoryData(category, node.group), tabs}] : [];
  }));
  const reputation = Object.values(state.reputation).flatMap(category => {
    const factions = category.factions.flatMap(faction => {
      const path = ["reputation", category.id, faction.id];
      const members = faction.members.filter(member => has(...path, member.id)).map(member => ({
        ...copyFields(member, [...COMMON_FIELDS, "portrait", "reputationConsequences"]), cover: reputationCover(state, faction, member)
      }));
      if (!members.length && !has(...path)) return [];
      const dispositions = Object.fromEntries(dispositionStages(faction, state.dispositions).map(tier => {
        const {key, value: min, icon, colour, native, maximum, transparent} = tier;
        const name = faction.dispositions?.[key]?.name || state.dispositions?.[key]?.name;
        return [key, {min, icon, colour, native, maximum, transparent, ...(name && {name})}];
      }));
      const relationships = has(...path) ? (faction.relationships ?? []).flatMap(rule => {
        const target = relationshipTarget(category.factions, rule);
        return target ? [{targetId: target.id, trigger: rule.trigger, amount: rule.amount, reason: rule.reason}] : [];
      }) : [];
      return [{...copyFields(faction, [...COMMON_FIELDS, "banner", "memberDefaults", "reputationConsequences"]),
        cover: reputationCover(state, faction), dispositions, relationships, members}];
    });
    return factions.length ? [{...categoryData(category), factions}] : [];
  });
  return {format: ID, version: VERSION, world, title,
    sections: {...(resources.length && {resources}), ...(reputation.length && {reputation})}};
}

function invalid(label) { throw new Error(t("InvalidTrackerExport", {field: label})); }
function record(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(label);
  return value;
}
function string(value, label, {max = 4000, optional = true} = {}) {
  if (value == null && optional) return "";
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim())) invalid(label);
  return value;
}
function identifier(value, label) {
  if (typeof value !== "string" || !/^[a-z\d_-]{1,128}$/i.test(value) || ["__proto__", "constructor", "prototype"].includes(value)) invalid(label);
  return value;
}
function integer(value, label, fallback = 0) {
  if (value == null) return fallback;
  if (!Number.isSafeInteger(value)) invalid(label);
  return value;
}
function items(value, label, parse, unique = false) {
  if (!Array.isArray(value) || value.length > 10000) invalid(label);
  const entries = value.map(parse);
  if (unique && new Set(entries.map(entry => entry.id)).size !== entries.length) invalid(t("DuplicateFieldIDs", {field: label}));
  return entries;
}
function artwork(value) {
  const path = string(value, t("FieldImagePath"));
  if (/[\x00-\x1f\x7f\\<>"`]/.test(path) || /^\s*\/\//.test(path)
    || (/^\s*[a-z][a-z\d+.-]*:/i.test(path) && !/^https?:\/\//i.test(path))) invalid(t("FieldImagePath"));
  return path;
}
function frame(value = {}) {
  record(value, t("FieldArtworkFraming"));
  const {x = 0, y = 0, scale = 1} = value;
  if (![x, y, scale].every(Number.isFinite)) invalid(t("FieldArtworkFraming"));
  return {x: clamp(x, -100, 100), y: clamp(y, -100, 100), scale: clamp(scale, 1, 5)};
}
const backdrop = value => value === "transparent" ? value : colour(value, "");
const cover = (value = {}) => {
  record(value, t("FieldVisibility"));
  return Object.fromEntries(["hidden", "name", "art", "description"].filter(key => value[key] === true).map(key => [key, true]));
};
function keyed(value, label, parse) {
  return Object.fromEntries(Object.entries(record(value ?? {}, label)).map(([key, value]) => [identifier(key, label), parse(value)]));
}
const consequences = value => keyed(value, t("FieldDispositionConsequences"), text => string(text, t("FieldConsequence")));

function readEntity(raw, type, sanitizeDescription) {
  const data = record(raw, t(ENTITY_FIELDS[type]));
  const info = {
    id: identifier(data.id, t(ENTITY_FIELDS[type] + "Id")),
    name: string(data.name, t(ENTITY_FIELDS[type] + "Name"), {optional: false}).trim(), icon: artwork(data.icon) || ICONS[type],
    shortDescription: string(data.shortDescription, t("FieldShortDescription"), {max: 16000}),
    description: sanitizeDescription(string(data.description, t("FieldDescription"), {max: 250000})),
    value: integer(data.value, t(ENTITY_FIELDS[type] + "Score")), appearance: appearance(record(data.appearance ?? {}, t("FieldAppearance"))),
    backdrop: backdrop(data.backdrop)
  };
  if (type === "resource") {
    const mode = data.mode ?? "flat";
    if (!["flat", "goal", "balance", ...STAGE_MODES].includes(mode)) invalid(t("FieldCounterMode"));
    const target = Math.max(1, integer(data.target, t("FieldTarget"), 10));
    const min = integer(data.min, t("FieldMinimum"), null);
    const max = integer(data.max, t("FieldMaximum"), null);
    if (min != null && max != null && min > max) invalid(t("FieldCounterBounds"));
    Object.assign(info, {mode, target, min, max});
    for (const kind of STAGE_MODES) {
      if (data[kind] == null) continue;
      const label = t(kind === "milestones" ? "Milestones" : "Levels");
      info[kind] = normaliseStages(items(data[kind], label, row => {
        record(row, label);
        return {value: integer(row.value, t("FieldThreshold")), name: string(row.name, t("FieldThresholdName")),
          consequence: string(row.consequence, t("FieldThresholdConsequence"))};
      }), target);
    }
    return info;
  }
  info.cover = cover(data.cover);
  info.reputationConsequences = consequences(data.reputationConsequences);
  if (type === "member") return {...info, portrait: frame(data.portrait)};
  const dispositions = keyed(data.dispositions, t("FieldDispositionTiers"), tier => {
    record(tier, t("FieldDispositionTier"));
    const {native} = tier;
    if (!Object.hasOwn(NATIVE_DISPOSITIONS, native)) invalid(t("FieldSystemDisposition"));
    return {name: string(tier.name, t("FieldDispositionName")), icon: artwork(tier.icon), colour: colour(tier.colour, ""),
      min: integer(tier.min, t("FieldDispositionThreshold")), native, transparent: tier.transparent === true, maximum: tier.maximum === true};
  });
  const defaults = data.memberDefaults && record(data.memberDefaults, t("FieldMemberDefaults"));
  return {...info, dispositions, banner: {...frame(data.banner), image: artwork(data.banner?.image)},
    ...(defaults && {memberDefaults: {value: integer(defaults.value, t("FieldStartingReputation"), null),
      appearance: appearance(record(defaults.appearance ?? {}, t("FieldDefaultAppearance"))), backdrop: backdrop(defaults.backdrop),
      reputationConsequences: consequences(defaults.reputationConsequences), cover: cover(defaults.cover)}}),
    relationships: items(data.relationships ?? [], t("FieldRelationships"), raw => {
      const rule = record(raw, t("FieldRelationship"));
      if (!["gain", "loss"].includes(rule.trigger)) invalid(t("FieldRelationshipTrigger"));
      return {targetId: identifier(rule.targetId, t("FieldRelationshipTarget")), trigger: rule.trigger,
        amount: integer(rule.amount, t("FieldReputationShift")), reason: string(rule.reason, t("FieldRelationshipReason"))};
    }),
    members: items(data.members, t("FieldMembers"), member => readEntity(member, "member", sanitizeDescription), true)};
}

export function decodeTransfer(text, sanitizeDescription) {
  let raw;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new Error(t("ImportInvalidJSON")); }
  if (raw?.format !== ID) throw new Error(t("ImportUnrecognisedFile"));
  if (raw.version !== VERSION) throw new Error(t("ImportUnsupportedVersion"));
  const world = identifier(raw.world, t("FieldSourceWorldId"));
  const sections = record(raw.sections, t("FieldTrackerSections"));
  const parsed = {};
  for (const [kind, data] of Object.entries(sections)) {
    if (!Object.hasOwn(TRANSFER_SECTIONS, kind)) invalid(t("FieldUnknownTrackerSection"));
    parsed[kind] = items(data, t(TRANSFER_SECTIONS[kind]), raw => {
      record(raw, t("FieldCategory"));
      const scope = raw.scope;
      const id = identifier(raw.id, t("FieldCategoryId"));
      if ((id === PARTY) !== (scope === "party") || !(kind === "resources" ? ["party", "pc", "custom"] : ["party", "pc"]).includes(scope)) invalid(t("FieldCategoryType"));
      const entry = {id, scope, name: string(raw.name, t("FieldCategoryName"), {optional: false}), icon: artwork(raw.icon)};
      if (scope === "pc") {
        entry.actorId = identifier(raw.actorId, t("FieldActorId"));
        if (id !== pcId(entry.actorId)) invalid(t("FieldPlayerCategoryId"));
      }
      if (kind === "reputation") return {...entry,
        factions: items(raw.factions, t("FieldFactions"), faction => readEntity(faction, "faction", sanitizeDescription), true)};
      if (raw.group) {
        const group = record(raw.group, t("FieldSupercategory"));
        entry.group = {id: identifier(group.id, t("FieldSupercategoryId")),
          name: string(group.name, t("FieldSupercategoryName"), {optional: false})};
      }
      return {...entry, tabs: items(raw.tabs, t("FieldTabs"), raw => {
        record(raw, t("FieldTab"));
        return {id: identifier(raw.id, t("FieldTabId")), name: string(raw.name, t("FieldTabName"), {optional: false}),
          entries: items(raw.entries, t("FieldResources"), entry => readEntity(entry, "resource", sanitizeDescription), true)};
      }, true)};
    }, true);
  }
  if (!Object.values(parsed).some(categories => categories.length)) invalid(t("FieldNoTrackerSections"));
  return {world, title: string(raw.title, t("FieldSourceWorldName")), sections: parsed};
}

export function sourcePlayers(bundle) {
  return [...new Map(Object.values(bundle.sections).flat().filter(entry => entry.scope === "pc")
    .map(entry => [entry.actorId, entry])).values()];
}

function uniqueName(name, entries) {
  const normalise = name => name.trim().normalize("NFKC").toLowerCase();
  const names = new Set(entries.map(entry => normalise(entry.name)));
  for (let suffix = 1; ; suffix++) {
    const candidate = suffix === 1 ? name : t("ImportCopyName", {name, count: suffix});
    if (!names.has(normalise(candidate))) return candidate;
  }
}

export function mergeTransfer(state, bundle, players, world) {
  const sourceKey = (type, id, parent = "") => `${bundle.world}/${type}/${parent}/${id}`;
  const sameWorld = world === bundle.world;
  const summary = {resources: 0, factions: 0, members: 0, tabs: 0, categories: 0, groups: 0, existing: 0,
    unmapped: new Set(), renamed: [], missingRelations: 0};
  const match = (list, type, id, parent) => list.find(entry => entry.transferSource === sourceKey(type, id, parent)
    || (sameWorld && entry.id === id));
  function rename(entry, siblings) {
    const name = uniqueName(entry.name, siblings);
    if (name !== entry.name) summary.renamed.push({name: entry.name, imported: name});
    return name;
  }
  function playerCategory(source, kind) {
    const actorId = players.get(source.actorId);
    const destination = actorId && Object.values(state[kind]).find(entry => entry.actorId === actorId);
    if (!destination) summary.unmapped.add(source.name);
    return destination;
  }
  function resourceCategory(source) {
    if (source.scope === "party") return state.resources[PARTY];
    if (source.scope === "pc") return playerCategory(source, "resources");
    const entries = Object.values(state.resources);
    let target = match(entries, "category", source.id);
    if (target) return target;
    const id = makeId();
    const name = rename(source, entries.map(categoryDisplay));
    target = state.resources[id] = category({id, name, icon: source.icon, transferSource: sourceKey("category", source.id)});
    summary.categories++;
    if (!source.group) {
      state.order.push({category: id});
      return target;
    }
    const groups = Object.values(state.groups);
    let group = source.group.id === PC_GROUP ? state.groups[PC_GROUP] : match(groups, "group", source.group.id);
    if (!group) {
      const id = makeId();
      group = state.groups[id] = {id, name: rename(source.group, groups), children: [], transferSource: sourceKey("group", source.group.id)};
      state.order.push({group: id});
      summary.groups++;
    }
    group.children.push(id);
    return target;
  }
  for (const source of bundle.sections.resources ?? []) {
    const target = resourceCategory(source);
    if (!target) continue;
    for (const incoming of source.tabs) {
      let destination = match(target.tabs, "tab", incoming.id);
      const tracked = target.tabs.flatMap(tab => tab.entries);
      const additions = incoming.entries.filter(entry => !match(tracked, "resource", entry.id));
      summary.existing += incoming.entries.length - additions.length;
      if (incoming.entries.length && !additions.length) continue;
      if (!destination) {
        destination = tab(rename(incoming, target.tabs));
        destination.transferSource = sourceKey("tab", incoming.id);
        target.tabs.push(destination);
        summary.tabs++;
      } else if (!incoming.entries.length) summary.existing++;
      for (const {id, ...fields} of additions) {
        const entry = entity("resource", {...fields, name: rename(fields, destination.entries), transferSource: sourceKey("resource", id)});
        entry.value = adjustedValue(entry, entry.value);
        destination.entries.push(entry);
        summary.resources++;
      }
    }
  }

  const categories = Object.values(state.reputation);
  const party = state.reputation[PARTY];
  const fromParty = bundle.sections.reputation?.find(entry => entry.scope === "party");
  const canonicalFactions = new Map();
  const canonicalMembers = new Map();
  for (const {factions} of categories) {
    for (const faction of factions) {
      if (faction.transferSource) canonicalFactions.set(faction.transferSource, faction.id);
      for (const member of faction.members) if (member.transferSource) canonicalMembers.set(member.transferSource, member.id);
    }
  }
  const existingId = (map, key, native) => map.get(key) ?? (sameWorld ? native : makeId());
  for (const source of [fromParty, ...(bundle.sections.reputation ?? []).filter(entry => entry.scope !== "party")].filter(Boolean)) {
    const target = source.scope === "party" ? party : playerCategory(source, "reputation");
    if (!target) continue;
    const seen = new Set(target.seen ?? []);
    const staged = [];
    const destinations = new Map();
    const isParty = target === party;
    function reserved(factionId) {
      if (isParty) return categories.filter(category => category !== party).flatMap(category =>
        factionId ? category.factions.find(faction => faction.id === factionId)?.members ?? [] : category.factions);
      return (factionId ? party.factions.find(faction => faction.id === factionId)?.members ?? [] : party.factions)
        .filter(entry => !seen.has(entry.id));
    }
    for (const {id, members, relationships, cover, ...fields} of source.factions) {
      let faction = match(target.factions, "faction", id);
      if (!faction) {
        const key = sourceKey("faction", id);
        const newId = existingId(canonicalFactions, key, id);
        faction = entity("faction", {...fields, id: newId, transferSource: key,
          name: rename(fields, [...target.factions, ...reserved()].filter(faction => faction.id !== newId))});
        changeReputationCover(state, faction, null, cover, {local: !isParty});
        canonicalFactions.set(key, newId);
        target.factions.push(faction);
        staged.push({faction, relationships});
        summary.factions++;
      } else summary.existing++;
      destinations.set(id, faction);
      seen.add(faction.id);
      for (const {id: memberId, cover, ...details} of members) {
        if (match(faction.members, "member", memberId, id)) {
          summary.existing++;
          continue;
        }
        const key = sourceKey("member", memberId, id);
        const newId = existingId(canonicalMembers, key, memberId);
        const member = entity("member", {...details, id: newId, transferSource: key,
          name: rename(details, [...faction.members, ...reserved(faction.id)].filter(member => member.id !== newId))});
        changeReputationCover(state, faction, member, cover, {local: !isParty});
        faction.members.push(member);
        canonicalMembers.set(key, newId);
        seen.add(newId);
        summary.members++;
      }
    }
    for (const {faction, relationships} of staged) {
      faction.relationships = relationships.flatMap(({targetId, ...rule}) => {
        const other = destinations.get(targetId) ?? match(target.factions, "faction", targetId)
          ?? (!isParty && match(party.factions.filter(entry => !seen.has(entry.id)), "faction", targetId));
        if (other && other.id !== faction.id) return [{...rule, targetId: other.id, targetOriginId: other.originId ?? other.id, targetName: other.name}];
        summary.missingRelations++;
        return [];
      });
    }
    if (!isParty) target.seen = [...seen];
  }
  return {...summary, unmapped: [...summary.unmapped]};
}

export const previewTransfer = (state, bundle, players, world) => mergeTransfer(clone(state), bundle, players, world);
