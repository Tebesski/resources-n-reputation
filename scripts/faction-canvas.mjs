import {t} from "./i18n.mjs";
import {factionDisposition, viewpoint} from "./faction-model.mjs";
import {ID} from "./model.mjs";
import {getState, report} from "./store.mjs";

const badges = new WeakMap();
const decorated = new WeakSet();
const disguisedMeshes = new WeakMap();
const nativeDispositions = new WeakMap();
let scheduled = false;
let installed = false;
let state;
let currentViewpoint;
const pendingTokens = new Set();
let refreshAll = false;

function hatchingFilter() {
  return new PIXI.Filter(undefined, `
    varying vec2 vTextureCoord;
    uniform sampler2D uSampler;
    uniform vec4 inputSize;
    void main() {
      float opacity = texture2D(uSampler, vTextureCoord).a;
      vec2 px = vTextureCoord * inputSize.xy;
      float line = step(0.50, fract((px.x + px.y) / 5.0));
      vec3 hatch = mix(vec3(0.20, 0.17, 0.15), vec3(0.66, 0.61, 0.55), line);
      gl_FragColor = vec4(hatch * opacity, opacity);
    }
  `);
}

function refreshMeshDisguise(token, active) {
  const previous = disguisedMeshes.get(token);
  const mesh = token.mesh;
  if (previous && (!active || previous.mesh !== mesh)) {
    if (!previous.mesh.destroyed) previous.mesh.filters = previous.mesh.filters?.filter(filter => filter !== previous.filter) ?? null;
    previous.filter.destroy();
    disguisedMeshes.delete(token);
  }
  if (!active || !mesh || disguisedMeshes.has(token)) return;
  const filter = hatchingFilter();
  mesh.filters = [...(mesh.filters ?? []), filter];
  disguisedMeshes.set(token, {mesh, filter});
}

function presentation(document) {
  if (!game.ready || !state || nativeDispositions.get(document)?.value === CONST.TOKEN_DISPOSITIONS.SECRET) return null;
  const actor = document.baseActor;
  if (!actor) return null;
  return factionDisposition(state, document, actor, () => {
    if (currentViewpoint) return currentViewpoint;
    const selected = (globalThis.canvas?.tokens?.controlled ?? []).map(token => token.document.baseActor).filter(Boolean);
    return currentViewpoint = viewpoint(state, game.user, selected);
  });
}

function bindNativeDisposition(document) {
  if (nativeDispositions.has(document)) return;
  const property = Object.getOwnPropertyDescriptor(document, "disposition");
  if (!property?.writable || !property.configurable) return;
  const native = {value: property.value, preparing: false};
  // Scene tokens expose a viewpoint-specific value. Foundry still owns and serializes the stored disposition.
  Object.defineProperty(document, "disposition", {
    enumerable: property.enumerable, configurable: true,
    get() {
      const tier = !native.preparing && presentation(this)?.tier;
      return tier ? CONST.TOKEN_DISPOSITIONS[tier.native] : native.value;
    },
    set(value) { native.value = value; }
  });
  nativeDispositions.set(document, native);
}

function positionBadge(nameplate, sprite) {
  const width = nameplate.width / (Math.abs(nameplate.scale.x) || 1);
  const height = nameplate.height / (Math.abs(nameplate.scale.y) || 1);
  const size = nameplate.style.fontSize * 0.88;
  const ratio = sprite.texture.width / sprite.texture.height || 1;
  sprite.width = size * Math.min(1, ratio);
  sprite.height = size * Math.min(1, 1 / ratio);
  sprite.position.set(-width * nameplate.anchor.x - size * 0.16, height * (0.5 - nameplate.anchor.y));
}

function refreshBadge(token, data) {
  const nameplate = token.nameplate;
  let badge = badges.get(token);
  if (!data?.faction.icon) {
    if (badge) {
      badge.filter?.destroy();
      badge.sprite.destroy();
      badges.delete(token);
    }
    return;
  }
  if (!badge || badge.sprite.destroyed || badge.sprite.parent !== nameplate) {
    const sprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
    sprite.anchor.set(1, 0.5);
    sprite.eventMode = "none";
    sprite.visible = false;
    nameplate.addChild(sprite);
    badge = {sprite, icon: ""};
    badges.set(token, badge);
  }
  const {sprite} = badge;
  if (data.cover.art && !badge.filter) {
    badge.filter = hatchingFilter();
    sprite.filters = [badge.filter];
  } else if (!data.cover.art && badge.filter) {
    sprite.filters = null;
    badge.filter.destroy();
    delete badge.filter;
  }
  const {icon} = data.faction;
  if (badge.icon === icon) {
    if (sprite.visible) positionBadge(nameplate, sprite);
    return;
  }
  badge.icon = icon;
  sprite.visible = false;
  const display = texture => {
    if (!texture || sprite.destroyed || badges.get(token) !== badge || badge.icon !== icon) return;
    sprite.texture = texture;
    positionBadge(nameplate, sprite);
    sprite.visible = true;
  };
  const cached = foundry.canvas.getTexture(icon);
  if (cached) display(cached);
  else void foundry.canvas.loadTexture(icon).then(display).catch(report);
}

function queueRefresh() {
  if (scheduled || !globalThis.canvas?.ready) return;
  scheduled = true;
  const scene = canvas.scene;
  requestAnimationFrame(() => {
    scheduled = false;
    if (canvas.scene !== scene) {
      if (refreshAll || pendingTokens.size) queueRefresh();
      return;
    }
    const tokens = refreshAll ? canvas.tokens?.placeables ?? [] : [...pendingTokens];
    refreshAll = false;
    pendingTokens.clear();
    for (const token of tokens) {
      if (token.destroyed) continue;
      if (!token.nameplate || (!decorated.has(token) && !presentation(token.document))) continue;
      token.renderFlags.set({refreshNameplate: true, refreshState: true, refreshTurnMarker: true});
    }
  });
}

export function refreshFactionTokens(nextState = state) {
  if (!installed) return;
  state = nextState;
  currentViewpoint = undefined;
  refreshAll = true;
  queueRefresh();
}

export function installFactionCanvas() {
  const document = CONFIG.Token.documentClass.prototype;
  const prepareData = document.prepareData;
  document.prepareData = function (...args) {
    if (this.parent?.documentName !== "Scene") return prepareData.apply(this, args);
    const native = nativeDispositions.get(this);
    if (native) native.preparing = true;
    try { return prepareData.apply(this, args); }
    finally {
      if (native) native.preparing = false;
      else bindNativeDisposition(this);
    }
  };
  for (const scene of game.scenes) {
    for (const token of scene.tokens) bindNativeDisposition(token);
  }

  const prototype = CONFIG.Token.objectClass.prototype;
  const refreshNameplate = prototype._refreshNameplate;
  prototype._refreshNameplate = function (...args) {
    refreshNameplate.apply(this, args);
    if (!this.nameplate) return;
    const data = presentation(this.document);
    if (data) {
      if (data.memberCover.name) this.nameplate.text = t("Unidentified");
      this.nameplate.style.fill = data.tier.colour;
      decorated.add(this);
    } else decorated.delete(this);
    refreshBadge(this, data);
    refreshMeshDisguise(this, data?.memberCover.art);
  };
  installed = true;
  Hooks.on("controlToken", () => refreshFactionTokens());
  Hooks.on("canvasReady", () => refreshFactionTokens());
  Hooks.on("canvasTearDown", () => pendingTokens.clear());
  Hooks.on("updateToken", (token, changes) => {
    if (!token.object || token.parent !== canvas.scene) return;
    const flags = changes.flags;
    const factionChanged = flags && (Object.hasOwn(flags, ID) || Object.hasOwn(flags, `-=${ID}`))
      || Object.keys(changes).some(key => key.startsWith(`flags.${ID}.`));
    if (!factionChanged && !("actorId" in changes || "disposition" in changes)) return;
    if (token.object.controlled && "actorId" in changes) return refreshFactionTokens();
    pendingTokens.add(token.object);
    queueRefresh();
  });
  refreshFactionTokens(getState());
}
