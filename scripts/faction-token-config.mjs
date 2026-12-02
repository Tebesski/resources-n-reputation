import {t} from "./i18n.mjs";
import {actorFactionId, canLinkActor, factionPath, modePath, usesFactionDisposition, worldFactions} from "./faction-model.mjs";
import {ID} from "./model.mjs";
import {getState} from "./store.mjs";

const drafts = new WeakMap();
const wrapped = new WeakSet();
const selectedActor = (app, form) => app.isPrototype ? app.actor : game.actors.get(form.elements.actorId?.value);

function hiddenField(doc, name) {
  const input = doc.createElement("input");
  input.type = "hidden";
  input.name = name;
  input.disabled = true;
  return input;
}

function installSceneSubmit(app) {
  if (app.isPrototype || wrapped.has(app)) return;
  wrapped.add(app);
  const process = app._processSubmitData;
  app._processSubmitData = async function (event, form, data, options) {
    const actor = selectedActor(this, form);
    const draft = drafts.get(this);
    const saveFaction = game.user.isGM && draft?.actorId === actor?.id && draft?.factionChanged && canLinkActor(actor);
    const result = await process.call(this, event, form, data, options);
    if (saveFaction && (draft.factionId === "" || worldFactions(getState()).some(faction => faction.id === draft.factionId))) {
      await actor.update({[`prototypeToken.${factionPath}`]: draft.factionId});
    }
    return result;
  };
}

function renderTokenIdentity(app, root) {
  if (!game.user.isGM || !root.matches(".token-config")) return;
  const form = app.form;
  const native = form?.querySelector('[data-tab="identity"] select[name="disposition"]');
  if (!native || native.hidden) return;
  const doc = root.ownerDocument;
  const actors = form.elements.actorId;
  const actor = selectedActor(app, form);
  const token = app.isPrototype ? actor?.prototypeToken : app.document;
  if (token?._source?.disposition != null) native.value = String(token._source.disposition);
  const state = getState();
  const factions = worldFactions(state);
  const known = id => factions.some(faction => faction.id === id);
  const modes = CONST.TOKEN_DISPOSITIONS;

  const modeField = hiddenField(doc, modePath);
  const factionField = app.isPrototype ? hiddenField(doc, factionPath) : null;
  const mode = doc.createElement("select");
  mode.id = `${native.id}-rr-mode`;
  mode.className = "rr-token-disposition";
  mode.disabled = native.disabled;
  mode.append(...Array.from(native.options, option => option.cloneNode(true)), new Option(t("Faction"), "faction"));
  mode.value = native.value;
  const dispositionLabel = native.closest(".form-group")?.querySelector("label");
  if (dispositionLabel) dispositionLabel.htmlFor = mode.id;

  const group = doc.createElement("div");
  group.className = "form-group rr-token-faction";
  const label = doc.createElement("label");
  const controls = doc.createElement("div");
  controls.className = "form-fields";
  const faction = doc.createElement("select");
  faction.id = `${native.id}-rr-faction`;
  label.htmlFor = faction.id;
  label.textContent = t("Faction");
  faction.append(new Option(t("None"), ""), ...[...factions].sort((a, b) => a.name.localeCompare(b.name))
    .map(entry => new Option(entry.name, entry.id)));
  controls.append(faction);
  group.append(label, controls);
  native.closest(".form-group").before(group);
  native.hidden = true;
  native.after(mode, modeField);
  if (factionField) modeField.after(factionField);

  const initial = current => {
    const factionId = actorFactionId(state, current);
    return {actorId: current?.id, factionId: known(factionId) ? factionId : "", factionChanged: false,
      mode: null, manualChoice: false, native: native.value};
  };
  let draft = drafts.get(app);
  if (!draft || draft.actorId !== actor?.id) draft = initial(actor);
  drafts.set(app, draft);

  const refresh = (current, preferFaction) => {
    faction.value = draft.factionId;
    faction.disabled = !canLinkActor(current);
    const available = !faction.disabled && known(draft.factionId);
    mode.querySelector('option[value="faction"]').disabled = !available;
    const inherited = draft.mode ? draft.mode !== "manual" : token && usesFactionDisposition(token, current);
    native.value = draft.native;
    mode.value = available && (preferFaction || inherited) ? "faction" : draft.native;
    modeField.disabled = !draft.mode || native.disabled;
    modeField.value = draft.mode ?? "";
    if (factionField) {
      factionField.disabled = !draft.factionChanged || !canLinkActor(current);
      factionField.value = draft.factionId;
    }
  };
  refresh(actor, false);

  faction.addEventListener("change", () => {
    draft.factionId = faction.value;
    draft.factionChanged = true;
    if (!draft.manualChoice && !native.disabled) {
      draft.mode = faction.value ? "faction" : "auto";
      if (faction.value && Number(native.value) === modes.SECRET) native.value = draft.native = String(modes.NEUTRAL);
    }
    refresh(selectedActor(app, form), false);
  });
  mode.addEventListener("change", () => {
    draft.manualChoice = true;
    draft.mode = mode.value === "faction" ? "faction" : "manual";
    if (mode.value !== "faction") native.value = draft.native = mode.value;
    else if (Number(native.value) === modes.SECRET) native.value = draft.native = String(modes.NEUTRAL);
    refresh(selectedActor(app, form), false);
  });
  actors?.addEventListener("change", () => {
    const current = selectedActor(app, form);
    draft = initial(current);
    drafts.set(app, draft);
    // Selecting a different actor should use its affiliation even if the old token had its own override.
    draft.mode = draft.factionId ? "faction" : "auto";
    if (draft.factionId && !native.disabled && Number(native.value) === modes.SECRET) native.value = draft.native = String(modes.NEUTRAL);
    refresh(current, !!draft.factionId);
  });
  installSceneSubmit(app);
}

export function registerFactionTokenConfig() {
  Hooks.on("renderApplicationV2", renderTokenIdentity);
  Hooks.on("closeApplicationV2", app => drafts.delete(app));
}
