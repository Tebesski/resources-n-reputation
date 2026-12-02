import {t} from "./i18n.mjs";
import {changeHistory, historyKey, undoable, undoChange} from "./activity.mjs";
import {confirm, form} from "./editors.mjs";
import {ID, lookupEntry, reputationCover} from "./model.mjs";
import {promptRelationships} from "./relationships.mjs";
import {changeState, getState, isLinked, report} from "./store.mjs";

const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;
const openHistories = new Map();
const PAGE = 30;
const amount = new Intl.NumberFormat(undefined, {maximumFractionDigits: 12});
const signed = new Intl.NumberFormat(undefined, {signDisplay: "exceptZero", maximumFractionDigits: 12});
const stamp = new Intl.DateTimeFormat(undefined, {dateStyle: "medium", timeStyle: "short"});
const labels = {manual: "ManualChange", inventory: "Inventory", sync: "PartySync", relationship: "FactionRelationship", undo: "Undo"};
const action = method => function (_event, target) { return this[method](target).catch(report); };

export function openHistory(kind, ref, name) {
  const key = historyKey(kind, ref.categoryId, ref.id);
  if (!openHistories.has(key)) openHistories.set(key, new HistoryWindow(kind, ref, key, name));
  return openHistories.get(key).render({force: true});
}

export function refreshHistories() {
  for (const history of openHistories.values()) if (history.rendered) void history.render().catch(report);
}

class HistoryWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["rr-dialog", "rr-history-window"], position: {width: 585, height: 590},
    window: {icon: "fa-solid fa-clock-rotate-left", resizable: true},
    actions: {older: action("older"), editReason: action("editReason"), undoChange: action("undo"), review: action("review")}
  };

  static PARTS = {history: {template: `modules/${ID}/templates/history.hbs`, scrollable: [".rr-history"]}};
  limit = PAGE;

  constructor(kind, ref, key, name) {
    super({id: `${ID}-history-${key.replaceAll(".", "-")}`, window: {title: t("NamedHistory", {name})}});
    this.kind = kind;
    this.ref = ref;
    this.key = key;
  }

  get title() {
    if (!this.ref || !game.ready) return super.title;
    const state = getState();
    const {entry, faction} = lookupEntry(state, this.kind, this.ref);
    if (!entry) return t("ChangeHistory");
    const cover = this.kind === "reputation" && !game.user.isGM ? reputationCover(state, faction || entry, faction && entry) : {};
    return t("NamedHistory", {name: cover.name ? t("Unidentified") : entry.name});
  }

  async _onClose(options) {
    openHistories.delete(this.key);
    await super._onClose(options);
  }

  async _prepareContext() {
    const state = getState();
    const {entry, faction} = lookupEntry(state, this.kind, this.ref);
    if (!entry) return {unavailable: true};
    const gm = game.user.isGM;
    const cover = this.kind === "reputation" && !gm ? reputationCover(state, faction || entry, faction && entry) : {};
    const log = changeHistory(state, this.kind, this.ref);
    const latest = log.at(-1);
    const pending = gm && log.some(row => row.suggestions?.some(suggestion => suggestion.status === "pending"));
    return {gm, pending, hasOlder: log.length > this.limit, rows: log.slice(-this.limit).reverse().map(row => ({
      id: row.id, label: t(labels[row.type] ?? "ChangeHistory"), time: stamp.format(row.time), actor: gm && row.userId ? game.users.get(row.userId)?.name : null,
      before: amount.format(row.before), after: amount.format(row.after), delta: signed.format(row.after - row.before), up: row.after > row.before,
      reason: gm || (row.shared && !cover.description) ? row.reason : "", privateReason: gm && row.reason && !row.shared,
      reached: cover.description ? [] : row.reached,
      undo: gm && row === latest && undoable(entry, row, isLinked, faction),
      resolved: gm ? row.suggestions?.flatMap(suggestion => {
        if (suggestion.status === "pending") return [];
        const outcome = suggestion.status === "applied" ? signed.format(suggestion.appliedAmount) : t("Dismissed");
        return [{name: suggestion.name, outcome}];
      }) : null
    }))};
  }

  async older() {
    this.limit += PAGE;
    await this.render();
  }

  async editReason(target) {
    if (!game.user.isGM) return;
    const {rowId} = target.dataset;
    const row = changeHistory(getState(), this.kind, this.ref).find(row => row.id === rowId);
    if (!row) return;
    const fields = await form("reason", t("EditChangeReason"), row, {width: 440});
    if (!fields) return;
    await changeState(state => {
      const current = changeHistory(state, this.kind, this.ref).find(row => row.id === rowId);
      if (!current || !lookupEntry(state, this.kind, this.ref).entry) return;
      current.reason = fields.reason.trim();
      current.shared = !!fields.shared;
    });
  }

  async undo(target) {
    if (!game.user.isGM) return;
    const state = getState();
    const {entry, faction} = lookupEntry(state, this.kind, this.ref);
    const latest = changeHistory(state, this.kind, this.ref).at(-1);
    if (!entry || latest?.id !== target.dataset.rowId || !undoable(entry, latest, isLinked, faction)) return;
    const applied = latest.suggestions?.some(suggestion => suggestion.status === "applied");
    const values = {name: entry.name, value: amount.format(latest.before)};
    const question = applied ? t("RestoreValueWithRelationships", values) : t("RestoreValueQuestion", values);
    if (!await confirm(t("UndoChange"), question)) return;
    let restored = false;
    await changeState(draft => {
      const {entry: current, faction} = lookupEntry(draft, this.kind, this.ref);
      const row = changeHistory(draft, this.kind, this.ref).at(-1);
      if (!current || row?.id !== latest.id || !undoable(current, row, isLinked, faction)) return;
      undoChange(current, row);
      restored = true;
    }, {activity: {type: "undo", reason: t("RestoredThePreviousValue")}});
    if (!restored) ui.notifications.warn(t("TheValueChangedWhileTheConfirmationWasOpen"));
  }

  async review() {
    if (!game.user.isGM || this.kind !== "reputation") return;
    const pending = changeHistory(getState(), this.kind, this.ref).filter(row => row.suggestions?.some(suggestion => suggestion.status === "pending"));
    await promptRelationships(pending.map(row => ({...this.ref, rowId: row.id})));
  }
}
