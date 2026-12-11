import {t} from "./i18n.mjs";
import {inventoryLinkKey} from "./inventory.mjs";
import {adjustedValue, dispositionStages, trackStages} from "./meters.mjs";
import {makeId, number, whole} from "./model.mjs";

export const historyKey = (kind, categoryId, id) => `${kind}.${categoryId}.${id}`;
export const changeHistory = (state, kind, {categoryId, id}) => state?.history?.[historyKey(kind, categoryId, id)] ?? [];

export function consequencesFor(entry, value, settings, parentFaction) {
  if (entry.type === "resource") {
    if (!["milestones", "levels"].includes(entry.mode)) return [];
    return trackStages(entry, entry.mode).filter(stage => stage.consequence).map(stage => ({...stage, reached: value >= stage.value}));
  }
  return dispositionStages(parentFaction ?? entry, settings).flatMap(({key, value: minimum, name}) => {
    const consequence = entry.reputationConsequences?.[key];
    if (!consequence) return [];
    return [{value: minimum, name, consequence, reached: value >= minimum}];
  });
}

export function relationshipTarget(factions, rule) {
  return factions.find(faction => faction.id === rule.targetId)
    ?? factions.find(faction => (faction.originId ?? faction.id) === (rule.targetOriginId ?? rule.targetId));
}

export function factionRelations(factions, faction) {
  const allies = [];
  const enemies = [];
  for (const other of factions) {
    if (other.id === faction.id) continue;
    const outgoing = faction.relationships?.filter(rule => relationshipTarget(factions, rule)?.id === other.id) ?? [];
    const incoming = other.relationships?.filter(rule => relationshipTarget(factions, rule)?.id === faction.id) ?? [];
    const rules = outgoing.length ? outgoing : incoming;
    const rule = rules.find(rule => rule.trigger === "gain") ?? rules[0];
    if (!rule?.amount) continue;
    const aligned = rule.trigger === "gain" ? rule.amount > 0 : rule.amount < 0;
    (aligned ? allies : enemies).push(other);
  }
  return {allies, enemies};
}

export function recordChange(state, kind, categoryId, entry, before, after, activity) {
  if (!Number.isFinite(before) || !Number.isFinite(after) || before === after) return;
  const key = historyKey(kind, categoryId, entry.id);
  const log = ((state.history ??= {})[key] ??= []);
  const row = {id: makeId(), before, after, type: activity.type ?? "manual", time: Date.now(),
    reason: activity.reasons?.[key] ?? activity.reason ?? "", shared: !!activity.shared};
  if (activity.userId) row.userId = activity.userId;
  const parent = entry.type === "member" && entry.reputationConsequences
    ? state.reputation[categoryId].factions.find(faction => faction.members.includes(entry)) : null;
  const reached = consequencesFor(entry, after, state.dispositions, parent).filter(stage => stage.reached && before < stage.value);
  if (reached.length) row.reached = reached;
  if (entry.type === "faction" && row.type === "manual") {
    const factions = state.reputation[categoryId].factions;
    const trigger = after > before ? "gain" : "loss";
    const suggestions = (entry.relationships ?? []).flatMap(rule => {
      const target = relationshipTarget(factions, rule);
      if (rule.trigger !== trigger || !target || target.id === entry.id) return [];
      return [{id: makeId(), targetId: target.id, name: target.name, amount: rule.amount,
        reason: rule.reason || t("RelationshipWith", {name: entry.name}), status: "pending"}];
    });
    if (suggestions.length) row.suggestions = suggestions;
  }
  log.push(row);
  return row;
}

function* entries(state) {
  for (const category of Object.values(state.resources)) {
    for (const tab of category.tabs) for (const entry of tab.entries) yield ["resources", category.id, entry];
  }
  for (const category of Object.values(state.reputation)) {
    for (const faction of category.factions) {
      yield ["reputation", category.id, faction];
      for (const member of faction.members) yield ["reputation", category.id, member];
    }
  }
}

export function recordManualChanges(previous, next, activity, isLinked) {
  if (!previous) return [];
  const prompts = [];
  const before = new Map([...entries(previous)].map(([kind, categoryId, entry]) => [historyKey(kind, categoryId, entry.id), entry]));
  for (const [kind, categoryId, entry] of entries(next)) {
    const old = before.get(historyKey(kind, categoryId, entry.id));
    if (!old || isLinked(old) || isLinked(entry)) continue;
    const row = recordChange(next, kind, categoryId, entry, number(old.value), number(entry.value), activity);
    if (row?.suggestions) prompts.push({categoryId, id: entry.id, rowId: row.id});
  }
  return prompts;
}

export function updateInventoryHistory(state, previous, read) {
  const totals = {};
  for (const [kind, categoryId, entry] of entries(state)) {
    if (kind !== "resources" || !entry.link?.sources.length) continue;
    const link = inventoryLinkKey(entry.link);
    const prior = previous[entry.id]?.link === link ? previous[entry.id] : null;
    const confirmed = prior?.missing || prior?.flagUnavailable ? prior.lastConfirmed : prior?.value;
    const baseline = Number.isFinite(confirmed) ? whole(confirmed) : undefined;
    const result = read(entry.link);
    totals[entry.id] = {link, ...result};
    if (result.missing || result.flagUnavailable) {
      if (Number.isFinite(baseline)) totals[entry.id].lastConfirmed = baseline;
    } else recordChange(state, kind, categoryId, entry, baseline, result.value, {type: "inventory"});
  }
  state.inventory = totals;
}

export function undoable(entry, row, isLinked, faction) {
  return !!row && ["manual", "relationship"].includes(row.type) && !isLinked(entry) && entry.value === row.after
    && adjustedValue(entry, row.before, faction) === row.before;
}

export function undoChange(entry, row) {
  entry.value = row.before;
  for (const suggestion of row.suggestions ?? []) {
    if (suggestion.status === "pending") suggestion.status = "dismissed";
  }
}

export function resolveSuggestion(factions, suggestion, apply) {
  if (suggestion?.status !== "pending") return false;
  if (!apply) {
    suggestion.status = "dismissed";
    return true;
  }
  const target = factions.find(faction => faction.id === suggestion.targetId);
  if (!target) return false;
  const before = target.value;
  target.value = adjustedValue(target, before + suggestion.amount);
  suggestion.status = "applied";
  suggestion.appliedAmount = target.value - before;
  return true;
}
