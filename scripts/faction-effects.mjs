import {factionDisposition, usesFactionDisposition, viewpoint} from "./faction-model.mjs";
import {getState} from "./store.mjs";

const EFFECTS = "swade-better-effects";

function factionFlags(document, token, normalize) {
  if (!game.ready || !normalize || !["Actor", "Token"].includes(document.documentName)) return [];
  const sceneToken = document.documentName === "Token" ? document : token?.document ?? token ?? document.token;
  const actor = sceneToken?.baseActor ?? document;
  const identity = sceneToken ?? actor.prototypeToken;
  const state = getState();
  if (!state || !identity) return [];
  const data = factionDisposition(state, identity, actor, () => {
    const controlled = (globalThis.canvas?.tokens?.controlled ?? []).map(token => token.document.baseActor);
    return viewpoint(state, game.user, controlled);
  }, game.user, {respectTokenMode: false});
  if (!data) return [];
  const flags = data.cover.name ? [] : [`faction-${data.faction.name}`];
  if (usesFactionDisposition(identity, actor)) {
    flags.push(`disposition-${data.tier.flagName}`, `disposition-${data.tier.native}`);
  } else {
    const disposition = identity._source?.disposition ?? identity.disposition;
    const kind = ["HOSTILE", "NEUTRAL", "FRIENDLY"].find(key => CONST.TOKEN_DISPOSITIONS[key] === disposition);
    if (kind) flags.push(`disposition-${kind}`);
  }
  return [...new Set(flags.map(normalize).filter(Boolean))];
}

export function registerFactionEffects() {
  const effects = game.modules.get(EFFECTS);
  if (!effects?.active) return;
  Hooks.on("swadeBetterEffectsDocumentFlags", (document, token, flags) => {
    flags.push(...factionFlags(document, token, effects.api?.normalizeFlag).filter(flag => !flags.includes(flag)));
  });
  for (const type of ["Actor", "Token"]) Hooks.on(`preUpdate${type}`, (document, changes) => {
    const path = `flags.${EFFECTS}.tags`;
    const flat = Object.hasOwn(changes, path);
    const tags = flat ? changes[path] : foundry.utils.getProperty(changes, path);
    if (!Array.isArray(tags)) return;
    const generated = new Set(factionFlags(document, null, effects.api?.normalizeFlag));
    const stored = document.flags?.[EFFECTS]?.tags ?? [];
    // The Better Effects editor includes live flags in its submitted field.
    const custom = tags.filter(flag => !generated.has(flag) || stored.includes(flag));
    if (flat) changes[path] = custom;
    else foundry.utils.setProperty(changes, path, custom);
  });
}
