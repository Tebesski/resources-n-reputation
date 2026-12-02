import {t} from "./i18n.mjs";
import {changeHistory, historyKey, resolveSuggestion} from "./activity.mjs";
import {form} from "./editors.mjs";
import {lookupEntry} from "./model.mjs";
import {changeState, getState, report} from "./store.mjs";

const signed = new Intl.NumberFormat(undefined, {signDisplay: "exceptZero"});
let queue = Promise.resolve();

export function promptRelationships(requests = []) {
  if (!game.user.isGM || !requests.length) return Promise.resolve();
  const result = queue.then(async () => {
    for (const request of requests) await review(request);
  });
  queue = result.catch(report);
  return result;
}

function getReview(state, ref) {
  const {entry, category} = lookupEntry(state, "reputation", ref);
  const row = changeHistory(state, "reputation", ref).find(row => row.id === ref.rowId);
  return {entry, factions: category?.factions ?? [], row};
}

async function review(ref) {
  const {entry, factions, row} = getReview(getState(), ref);
  if (!entry || !row) return;
  const pending = row.suggestions?.filter(suggestion => suggestion.status === "pending") ?? [];
  if (!pending.length) return;
  const choices = pending.map(suggestion => {
    const target = factions.find(faction => faction.id === suggestion.targetId);
    return {id: suggestion.id, name: target?.name ?? suggestion.name, amount: signed.format(suggestion.amount),
      reason: suggestion.reason, available: !!target};
  });
  const selected = await form("relationships", t("NamedRelatedReputation", {name: entry.name}), {choices}, {
    label: t("ApplySelected"), cancelLabel: t("SkipAll"), modal: true, read: root => new FormData(root).getAll("suggestions")
  });
  const selectedIds = new Set(selected ?? []);
  const activity = {type: "relationship", reasons: {}};
  await changeState(state => {
    const {entry, factions, row} = getReview(state, ref);
    if (!entry || !row) return;
    for (const suggestion of row.suggestions ?? []) {
      const apply = selectedIds.has(suggestion.id) && factions.some(faction => faction.id === suggestion.targetId);
      if (!resolveSuggestion(factions, suggestion, apply) || !apply) continue;
      activity.reasons[historyKey("reputation", ref.categoryId, suggestion.targetId)] = suggestion.reason;
    }
  }, {activity});
}
