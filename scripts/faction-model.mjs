import {dispositionStages} from "./meters.mjs";
import {canObserve, canSeeReputation, ID, isActorOwner, isPC, PARTY, pcId, reputationCover, whole} from "./model.mjs";

export const factionPath = `flags.${ID}.factionId`;
export const modePath = `flags.${ID}.dispositionMode`;
export const worldFactions = state => state?.reputation?.[PARTY]?.factions ?? [];
export const canLinkActor = actor => !!actor && !actor.pack && !actor.isToken && !["party", "group", "loot", "hazard"].includes(actor.type)
  && !actor.flags?.["swade-better-setting"]?.partyStorage?.partyId;

export async function worldActorFromDrop(event) {
  const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
  const document = data.type === "Actor" ? await CONFIG.Actor.documentClass.fromDropData(data)
    : data.type === "Token" && data.uuid ? await foundry.utils.fromUuid(data.uuid) : null;
  const actor = document?.documentName === "Token" ? document.baseActor
    : document?.isToken ? document.token?.baseActor : document;
  return actor && game.actors.get(actor.id) === actor ? actor : null;
}

export async function linkedActorFromDrop(event) {
  const actor = await worldActorFromDrop(event);
  return canLinkActor(actor) ? actor : null;
}

const lineage = entry => entry.originId || entry.id;
const memberKey = (faction, member) => `${lineage(faction)}.${lineage(member)}`;
export const linkedActorId = (state, faction, member) => faction && member ? state?.memberActors?.[memberKey(faction, member)] ?? "" : "";

export function updateMemberActor(state, faction, member, actorId) {
  const links = state.memberActors ??= {};
  const key = memberKey(faction, member);
  if (!actorId) delete links[key];
  else {
    if (faction.members.some(other => other !== member && linkedActorId(state, faction, other) === actorId)) return false;
    links[key] = actorId;
  }
  return true;
}

export function actorFactionId(state, actor) {
  if (!canLinkActor(actor)) return "";
  const explicit = actor.prototypeToken?.flags?.[ID]?.factionId;
  if (explicit != null) return explicit;
  return worldFactions(state).find(faction => faction.members.some(member => linkedActorId(state, faction, member) === actor.id))?.id ?? "";
}

export function usesFactionDisposition(token, actor) {
  if ((token._source?.disposition ?? token.disposition) === CONST.TOKEN_DISPOSITIONS.SECRET) return false;
  const stored = token.flags?.[ID]?.dispositionMode;
  const inherited = actor?.prototypeToken?.flags?.[ID]?.dispositionMode;
  return (stored || inherited) !== "manual";
}

export function viewpoint(state, user, controlled) {
  const available = actor => isPC(actor) && (user.isGM || isActorOwner(actor, user)) && canObserve(state.reputation[pcId(actor.id)], user);
  const selected = [...new Set(controlled)].filter(available);
  if (selected.length === 1) return state.reputation[pcId(selected[0].id)];
  if (!user.isGM && available(user.character)) return state.reputation[pcId(user.character.id)];
  if (!user.isGM) {
    const owned = Object.values(state.reputation).filter(category => category.actorId && available(game.actors.get(category.actorId)));
    if (owned.length === 1) return owned[0];
  }
  return state.reputation[PARTY];
}

export function factionDisposition(state, token, actor, category, user = game.user, {respectTokenMode = true} = {}) {
  if (!actor || (respectTokenMode && !usesFactionDisposition(token, actor))) return null;
  const faction = worldFactions(state).find(faction => faction.id === actorFactionId(state, actor));
  if (!faction || !canSeeReputation(state, faction, null, user)) return null;
  const partyMember = faction.members.find(candidate => linkedActorId(state, faction, candidate) === actor.id);
  if (partyMember && !actor.prototypeToken?.flags?.[ID]?.factionId && !canSeeReputation(state, faction, partyMember, user)) return null;
  if (typeof category === "function") category = category();
  const personal = category?.factions.find(entry => entry.id === faction.id)
    ?? category?.factions.find(entry => lineage(entry) === lineage(faction)) ?? faction;
  if (!canSeeReputation(state, personal, null, user)) return null;
  const candidate = personal.members.find(candidate => linkedActorId(state, personal, candidate) === actor.id);
  const member = candidate && canSeeReputation(state, personal, candidate, user) ? candidate : null;
  if (candidate && !member && !actor.prototypeToken?.flags?.[ID]?.factionId) return null;
  const score = whole((member ?? personal).value);
  const stages = dispositionStages(personal, state.dispositions);
  const tier = stages.findLast(tier => score >= tier.value) ?? stages[0];
  const publicMember = member ?? (!candidate && canSeeReputation(state, faction, partyMember, user) ? partyMember : null);
  const memberCover = publicMember && !user.isGM ? reputationCover(state, member ? personal : faction, publicMember) : {};
  const cover = user.isGM ? {} : reputationCover(state, personal);
  return {faction, member, score, tier, cover, memberCover};
}
