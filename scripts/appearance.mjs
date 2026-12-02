import {colour} from "./model.mjs";

// Presets and appearance fields use the same values as SWADE Better Money.
export const NAME_COLOURS = {Common: "#323232", Uncommon: "#98513d", Rare: "#002664", Unique: "#54166e"};
export const BORDERS = {none: "None", solid: "SolidOutline", glow: "StaticGlow", shimmer: "Shimmer",
  pulse: "PulsingGlow", hologram: "Hologram", rainbow: "Rainbow"};
export const SHADOWS = {none: "None", sweetener: "Sweetener", epic: "Epic", hologram: "Hologram",
  rainbow: "Rainbow", fire: "Fire", metallic: "Luxury"};

export function appearance(style = {}) {
  return {
    useNameColour: !!style.useNameColour, nameColour: colour(style.nameColour, "#98513d"),
    border: Object.hasOwn(BORDERS, style.border) ? style.border : "none", borderColour: colour(style.borderColour, "#98513d"),
    inset: !!style.inset, shadow: Object.hasOwn(SHADOWS, style.shadow) ? style.shadow : "none",
    shadowColour: colour(style.shadowColour, "#000000"), glitch1: colour(style.glitch1, "#00ffff"), glitch2: colour(style.glitch2, "#ff00ff")
  };
}

export function applyAppearance(style, icon, name) {
  name.classList.toggle("rr-tier-coloured-name", style.useNameColour);
  name.dataset.rrShadow = style.shadow;
  for (const [key, colour] of Object.entries({"name-colour": style.nameColour, "shadow-colour": style.shadowColour,
    "glitch-1": style.glitch1, "glitch-2": style.glitch2})) name.style.setProperty(`--rr-tier-${key}`, colour);
  const frame = icon.querySelector(".rr-tier-frame");
  frame.hidden = style.border === "none" && !style.inset;
  frame.dataset.rrBorder = style.border;
  frame.classList.toggle("rr-tier-inset", style.inset);
  frame.style.setProperty("--rr-tier-border-colour", style.borderColour);
  frame.style.setProperty("--rr-tier-shadow-colour", style.shadowColour);
}

export function prepareArtwork(root) {
  for (const viewport of root.querySelectorAll(".rr-framing-viewport")) {
    const image = viewport.querySelector("img");
    const size = () => {
      if (!image.naturalWidth || !image.naturalHeight) return;
      viewport.style.setProperty("--rr-art-ratio", image.naturalWidth / image.naturalHeight);
      viewport.dataset.rrSized = "";
    };
    image.addEventListener("load", size);
    if (image.complete) size();
  }
  for (const hatch of root.querySelectorAll(".rr-art-hatch")) {
    hatch.style.maskImage = `url(${JSON.stringify(hatch.previousElementSibling.src)})`;
  }
}
