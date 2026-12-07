import {t} from "./i18n.mjs";
import {appearance, applyAppearance, BORDERS, NAME_COLOURS, prepareArtwork, SHADOWS} from "./appearance.mjs";
import {canTrackFlags, inventoryChoices, isSwade} from "./inventory.mjs";
import {categoryDisplay, clamp, colour, DISPOSITIONS, ENTITY_TITLES, ICONS, ID, makeId, maybeNumber, NATIVE_DISPOSITIONS, number} from "./model.mjs";
import {adjustedValue, dispositionDefaults, dispositionStages, normaliseStages, reputationCounter, STAGE_MODES, valueFromSlider} from "./meters.mjs";
import {arrowDirection, dispositionChartStages, increment, loadMeterTemplates, previewMeter} from "./meter-controls.mjs";
import {relationshipTarget} from "./activity.mjs";
import {linkedActorFromDrop, worldActorFromDrop} from "./faction-model.mjs";
import {report} from "./store.mjs";

const {DialogV2} = foundry.applications.api;
const renderTemplate = foundry.applications.handlebars.renderTemplate;
const choices = (options, selected) => Object.entries(options).map(([key, label]) => ({key, label, selected: selected === key}));
const translatedLabels = labels => Object.fromEntries(Object.entries(labels).map(([value, label]) => [value, t(label)]));
const safeName = value => value.trim();

export async function form(name, title, context, {label = t("Save"), cancelLabel = t("Close"), modal = false, width = 510, prepare, read, applyLabel} = {}) {
  const content = document.createElement("div");
  content.innerHTML = await renderTemplate(`modules/${ID}/templates/${name}.hbs`, context);
  const result = await DialogV2.wait({classes: ["rr-dialog", "sbs-standard-swade-sheet"], modal, window: {title},
    position: {width}, content,
    buttons: [
      {action: "cancel", label: cancelLabel, type: "button"},
      ...(applyLabel ? [{action: "apply-all", label: applyLabel, type: "button",
        callback: (_event, button) => ({...read(button.form), applyAll: true})}] : []),
      {action: "save", label, default: true,
        callback: (_event, button) => read ? read(button.form) : fields(button.form)}
    ], render: (_event, dialog) => {
      prepare?.(dialog.element.querySelector("form"));
      if (!["entity", "synchronise"].includes(name)) return;
      const element = dialog.element;
      const observer = new ResizeObserver(() => {
        const {top, bottom} = element.getBoundingClientRect();
        const overflow = bottom - element.ownerDocument.documentElement.clientHeight + 8;
        if (top > 8 && overflow > 0) dialog.setPosition({top: Math.max(8, top - overflow)});
      });
      observer.observe(element);
      dialog.addEventListener("close", () => observer.disconnect(), {once: true});
    }});
  return result === "cancel" ? null : result;
}

function fields(form) {
  return Object.fromEntries(new FormData(form));
}

export function cleanDescription(value) {
  const html = foundry.utils.cleanHTML(String(value ?? ""));
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const node of template.content.querySelectorAll("script, iframe, object, embed, link, meta, base, form, style, svg, math")) node.remove();
  for (const node of template.content.querySelectorAll("*")) {
    for (const attribute of [...node.attributes]) {
      const key = attribute.name.toLowerCase();
      const requested = attribute.value.replace(/[\u0000-\u0020\u007f]/g, "");
      if (key.startsWith("on") || ["srcdoc", "srcset", "data-action"].includes(key)
        || (["href", "src", "poster", "xlink:href"].includes(key) && /^(?!(https?:|mailto:|tel:))[a-z][a-z\d+.-]*:/i.test(requested))) {
        node.removeAttribute(attribute.name);
      }
    }
    if (node.tagName === "A") node.setAttribute("rel", "noopener noreferrer");
  }
  return template.innerHTML;
}

export function pickImage(current, callback) {
  const Picker = foundry.applications.apps.FilePicker.implementation;
  return new Picker({type: "image", current, callback}).render({force: true});
}

function bindPickers(root, scope = root) {
  for (const button of scope.querySelectorAll("[data-pick-image]")) {
    const input = root.elements.namedItem(button.dataset.pickImage);
    button.addEventListener("click", () => {
      pickImage(input.value || button.dataset.defaultImage, path => {
        input.value = path;
        const image = button.querySelector("[data-image-preview]");
        if (image) image.src = path;
        input.dispatchEvent(new Event("input", {bubbles: true}));
      });
    });
  }
}

export async function editCategory(entry) {
  const current = categoryDisplay(entry);
  const defaultIcon = categoryDisplay({...entry, icon: ""}).icon;
  const result = await form("category", entry.name || entry.actorId ? t("EditCategory") : t("NewCategory"), {
    actor: !!entry.actorId, category: entry, current, users: game.users.filter(user => !user.isGM).map(user => ({
      id: user.id, name: user.name, character: user.character?.name, checked: entry.access.users.includes(user.id)
    }))
  }, {prepare: root => {
    bindPickers(root);
    const input = root.elements.icon;
    input.addEventListener("input", () => { root.querySelector(".rr-category-portrait").src = input.value.trim() || defaultIcon; });
    root.elements.all.addEventListener("change", ({target}) => {
      root.querySelector("[data-category-access]").hidden = target.checked;
    });
  }, read: root => ({...fields(root), users: new FormData(root).getAll("users")})});
  if (!result) return null;
  return {name: safeName(result.name), icon: result.icon.trim(), access: {
    all: !!result.all, owners: !!result.owners, users: result.users
  }};
}

export async function editName(title, name = "") {
  const result = await form("name", title, {name}, {width: 370});
  return result && safeName(result.name);
}

export async function confirm(title, question) {
  const content = document.createElement("div");
  const text = document.createElement("p");
  text.textContent = question;
  content.append(text);
  return DialogV2.confirm({modal: true, classes: ["rr-dialog"], window: {title}, content, rejectClose: false});
}

export async function chooseGroupRemoval(name) {
  const content = document.createElement("div");
  const text = document.createElement("p");
  text.textContent = t("RemoveSectionQuestion", {name});
  content.append(text);
  return DialogV2.wait({modal: true, classes: ["rr-dialog"], window: {title: t("RemoveSupercategory")}, content,
    position: {width: 500}, buttons: [
      {action: "cancel", label: t("Cancel"), type: "button"},
      {action: "keep", label: t("KeepCategories"), icon: "fa-solid fa-folder-open", default: true},
      {action: "remove", label: t("DeleteAll"), icon: "fa-solid fa-trash"}
    ]});
}

const portraitValue = (x, y, scale) => ({x: clamp(number(x), -100, 100), y: clamp(number(y), -100, 100),
  scale: clamp(maybeNumber(scale) ?? 1, 1, 5)});

function bindFraming(root, art, type, reset, mirror) {
  const viewport = art.querySelector(".rr-framing-viewport");
  const viewports = mirror ? [viewport, mirror] : [viewport];
  const x = root.elements[`${type}X`];
  const y = root.elements[`${type}Y`];
  const scale = root.elements[`${type}Scale`];
  const redraw = (value = portraitValue(x.value, y.value, scale.value)) => {
    x.value = value.x;
    y.value = value.y;
    scale.value = value.scale;
    for (const frame of viewports) {
      frame.style.setProperty("--rr-pan-x", `${value.x}%`);
      frame.style.setProperty("--rr-pan-y", `${value.y}%`);
      frame.style.setProperty("--rr-art-zoom", value.scale);
    }
  };
  const zoom = factor => redraw(portraitValue(x.value, y.value, Number(scale.value) * factor));
  let drag;
  let moved = false;
  art.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    moved = false;
    if (viewport.hidden) return;
    art.setPointerCapture(event.pointerId);
    const frame = viewport.getBoundingClientRect();
    const layer = viewport.firstElementChild.getBoundingClientRect();
    const panX = 100 * ((layer.left - frame.left + layer.width / 2) / frame.width - 0.5);
    const panY = 100 * ((layer.top - frame.top + layer.height / 2) / frame.height - 0.5);
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, value: portraitValue(panX, panY, scale.value)};
  });
  art.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    if (!moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
    moved = true;
    const {width, height} = viewport.getBoundingClientRect();
    redraw(portraitValue(drag.value.x + 100 * (event.clientX - drag.x) / width,
      drag.value.y + 100 * (event.clientY - drag.y) / height, drag.value.scale));
  });
  art.addEventListener("lostpointercapture", () => { drag = null; });
  art.addEventListener("click", event => {
    if (!moved || !event.detail) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, {capture: true});
  art.addEventListener("wheel", event => {
    if (viewport.hidden) return;
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12);
  }, {passive: false});
  reset.onclick = () => redraw({x: 0, y: 0, scale: 1});
  redraw();
}

function bindDispositionEditor(root, validate) {
  const section = root.querySelector(".rr-disposition-editor");
  const tiers = section?.querySelector(".rr-disposition-rows");
  if (!tiers) return;
  section.addEventListener("input", ({target}) => {
    if (target.matches("[data-tier-name]")) {
      const row = target.closest("[data-tier]");
      const name = target.value.trim() || target.dataset.tierDefaultName;
      row.querySelector("[data-tier-label]").textContent = name;
    } else if (target.matches("[data-tier-colour]")) {
      target.closest("[data-tier]").querySelector(".rr-disposition-icon").style.setProperty("--rr-disposition-colour", target.value);
    } else if (target.matches("[data-tier-backdrop]")) {
      target.closest("[data-tier]").querySelector(".rr-disposition-icon")
        .classList.toggle("rr-disposition-transparent", target.value === "transparent");
    }
  });
  section.addEventListener("invalid", ({target}) => {
    for (let panel = target.closest("details"); panel && section.contains(panel); panel = panel.parentElement.closest("details")) {
      panel.open = true;
    }
  }, true);
  root.addEventListener("click", event => {
    if (!event.target.closest('[data-action="save"]')) return;
    if ([...tiers.querySelectorAll("[data-tier-name], [data-tier-min]")].every(input => input.reportValidity())) return;
    event.preventDefault();
    event.stopPropagation();
  }, {capture: true});
  section.addEventListener("click", event => {
    const {target} = event;
    const gear = target.closest("[data-tier-settings]");
    if (gear) {
      const panel = gear.closest("[data-tier]").querySelector(".rr-tier-settings-panel");
      panel.hidden = !panel.hidden;
      gear.setAttribute("aria-expanded", String(!panel.hidden));
      return;
    }
    if (target.closest("[data-add-disposition]")) {
      const used = new Set([...tiers.querySelectorAll("[data-tier-min]")].map(input => input.valueAsNumber));
      const value = Array.from({length: 200}, (_, i) => i <= 100 ? i : 100 - i).find(score => !used.has(score));
      if (value == null) return;
      const key = makeId();
      const row = section.querySelector("template[data-tier-template]").content.firstElementChild.cloneNode(true);
      row.dataset.tier = key;
      row.querySelector("[data-tier-min]").value = value;
      const icon = row.querySelector("[data-tier-icon]");
      icon.name = `tier-icon-${key}`;
      row.querySelector("[data-pick-image]").dataset.pickImage = icon.name;
      tiers.append(row);
      bindPickers(root, row);
      row.querySelector("[data-tier-name]").focus();
    } else {
      const remove = target.closest("[data-remove-disposition]");
      if (!remove) return;
      remove.closest("[data-tier]").remove();
      section.querySelector("[data-add-disposition]").focus();
    }
    validate();
  });
}

function readDispositionRows(root, settings) {
  return Object.fromEntries([...root.querySelectorAll("[data-tier]")].flatMap(row => {
    const key = row.dataset.tier;
    const defaults = dispositionDefaults(key, settings);
    const read = field => row.querySelector(`[data-tier-${field}]`).value;
    const values = {icon: read("icon").trim() || defaults.icon,
      colour: colour(read("colour"), defaults.colour), min: Number(read("min")), native: read("native")};
    const overrides = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== defaults[key]));
    const name = read("name").trim();
    if (name) overrides.name = name;
    if (read("backdrop") === "transparent") overrides.transparent = true;
    const maximum = row.querySelector("[data-tier-maximum]");
    if (!maximum.disabled && maximum.checked) overrides.maximum = true;
    return defaults.standard && !Object.keys(overrides).length ? [] : [[key, overrides]];
  }));
}

function bindActorDrop(root, refresh) {
  const zone = root.querySelector("[data-member-actor-drop]");
  if (!zone) return;
  const input = root.elements.linkedActor;
  const link = zone.querySelector("[data-linked-actor]");
  const unlink = zone.querySelector("[data-unlink-actor]");
  const render = () => {
    const actor = game.actors.get(input.value);
    link.hidden = !actor;
    zone.querySelector("[data-actor-placeholder]").hidden = !!actor;
    unlink.hidden = !input.value;
    if (actor) {
      link.querySelector("img").src = actor.img || ICONS.member;
      link.querySelector("span").textContent = actor.name;
    }
  };
  link.addEventListener("click", () => game.actors.get(input.value)?.sheet?.render({force: true}));
  unlink.addEventListener("click", () => {
    input.value = "";
    render();
  });
  zone.addEventListener("dragover", event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "link";
  });
  zone.addEventListener("drop", event => {
    event.preventDefault();
    event.stopPropagation();
    void linkedActorFromDrop(event).then(actor => {
      if (!zone.isConnected) return;
      if (!actor) return ui.notifications.warn(t("DropAnActorFromThisWorld"));
      input.value = actor.id;
      if (!root.elements.name.value.trim()) {
        root.elements.name.value = actor.name;
        root.elements.icon.value = actor.img || ICONS.member;
      }
      render();
      refresh();
    }).catch(report);
  });
  render();
}

function renderInventorySources(sources) {
  return renderTemplate(`modules/${ID}/templates/inventory-sources.hbs`, {sources});
}

function bindInventoryDrop(root, validate) {
  const zone = root.querySelector("[data-inventory-drop]");
  if (!zone) return;
  const groups = root.querySelector("[data-inventory-groups]");
  zone.addEventListener("dragover", event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  zone.addEventListener("drop", event => {
    event.preventDefault();
    event.stopPropagation();
    void (async () => {
      const actor = await worldActorFromDrop(event);
      if (!zone.isConnected) return;
      if (!actor) return ui.notifications.warn(t("DropAnActorFromThisWorld"));
      const existing = () => [...groups.children].find(group => group.dataset.inventoryActor === actor.id);
      if (!existing()) {
        const html = await renderInventorySources(inventoryChoices([actor.id]));
        if (!zone.isConnected) return;
        if (!existing()) groups.insertAdjacentHTML("beforeend", html);
      }
      const group = existing();
      if (group) group.open = true;
      validate();
    })().catch(report);
  });
  groups.addEventListener("click", ({target}) => {
    const remove = target.closest("[data-remove-inventory]");
    if (!remove) return;
    remove.closest("details").remove();
    validate();
  });
}

function bindEntityEditor(root, type) {
  bindPickers(root);
  prepareArtwork(root);
  const editor = root.querySelector("prose-mirror");
  if (editor) {
    editor.value = editor.dataset.rrDescription;
    const toggle = editor.querySelector("button.toggle");
    toggle.setAttribute("aria-label", t("EditDescription"));
    toggle.title = t("EditDescription");
  }
  root.addEventListener("keydown", event => {
    if (!event.target.matches('a[role="button"]') || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    event.target.click();
  });
  const picker = root.querySelector('[data-pick-image="icon"]');
  const art = root.querySelector(".rr-edit-preview .rr-edit-preview-art");
  const banner = root.querySelector(".rr-banner-preview");
  const name = root.querySelector(".rr-edit-preview-name");
  const modelFrom = () => appearance(fields(root));
  const preview = () => {
    name.textContent = root.elements.name?.value || (editor ? t("Preview") : t("Member"));
    const icon = root.elements.icon.value.trim() || ICONS[type];
    const backdrop = root.elements.backdropMode.value;
    const value = backdrop === "color" ? root.elements.backdropColour.value : backdrop === "none" ? "transparent" : "";
    for (const artwork of [art, picker]) {
      if (!artwork) continue;
      const image = artwork.querySelector("img");
      if (image.getAttribute("src") !== icon) image.src = icon;
      artwork.style.setProperty("--rr-art-backdrop", value);
      artwork.classList.toggle("rr-transparent-art", type !== "member" && backdrop === "none");
    }
    root.elements.backdropColour.disabled = backdrop !== "color";
    root.querySelector("[data-backdrop-colour]").hidden = backdrop !== "color";
    for (const control of root.querySelectorAll("[data-glitch-control]")) {
      control.hidden = ![root.elements.shadow.value, root.elements.border.value].includes("hologram");
    }
    if (banner) {
      const path = root.elements.bannerImage.value.trim();
      const image = banner.querySelector("img");
      image.closest(".rr-framing-viewport").hidden = !path;
      if (path && image.getAttribute("src") !== path) image.src = path;
      banner.classList.toggle("rr-has-banner", !!path);
      const sample = root.querySelector(".rr-banner-sample-art");
      const sampleName = root.querySelector("[data-banner-name]");
      const sampleImage = sample.querySelector("img");
      if (sampleImage.getAttribute("src") !== icon) sampleImage.src = icon;
      sample.classList.toggle("rr-transparent-art", backdrop === "none");
      sample.style.setProperty("--rr-art-backdrop", value);
      sampleName.textContent = root.elements.name.value || t("Faction");
      const summary = root.querySelector("[data-banner-description]");
      summary.textContent = root.elements.shortDescription.value;
      summary.hidden = !summary.textContent;
      applyAppearance(modelFrom(), sample, sampleName);
    }
    applyAppearance(modelFrom(), art, name);
  };
  const mode = root.elements.mode;
  const link = root.elements.linkEnabled;
  const configure = () => {
    for (const element of root.querySelectorAll("[data-for-mode], [data-for-link], [data-when-manual]")) {
      const visible = element.dataset.forMode ? element.dataset.forMode.split(" ").includes(mode?.value)
        : element.hasAttribute("data-for-link") ? !!link?.checked : !link?.checked;
      element.hidden = !visible;
      for (const input of element.querySelectorAll("input, select")) input.disabled = !visible;
    }
    root.elements.nameColourText.value = root.elements.nameColour.value;
  };
  const validate = () => {
    root.elements.name?.setCustomValidity(root.elements.name.value.trim() ? "" : t("EnterAName2"));
    for (const fieldset of root.querySelectorAll("[data-stage-editor]")) {
      const used = new Set();
      for (const input of fieldset.querySelectorAll("[data-stage-value]")) {
        const value = input.valueAsNumber;
        input.max = root.elements.target.value;
        input.setCustomValidity(used.has(value) ? t("ChooseADifferentThreshold") : "");
        if (Number.isFinite(value)) used.add(value);
      }
    }
    const thresholds = [...root.querySelectorAll("[data-tier-min]")];
    const used = new Set();
    const duplicates = new Set();
    for (const {valueAsNumber} of thresholds) {
      if (!Number.isFinite(valueAsNumber)) continue;
      if (used.has(valueAsNumber)) duplicates.add(valueAsNumber);
      used.add(valueAsNumber);
    }
    for (const input of thresholds) {
      input.setCustomValidity(duplicates.has(input.valueAsNumber) ? t("ChooseADifferentMinimumScore") : "");
    }
    if (thresholds.length) {
      const extremes = [Math.min(...used), Math.max(...used)];
      for (const input of thresholds) {
        const limit = input.closest("[data-tier]").querySelector("[data-tier-limit-control]");
        const end = extremes.indexOf(input.valueAsNumber);
        limit.hidden = end < 0;
        limit.firstElementChild.disabled = end < 0;
        limit.title = end === 0 ? t("PreventReputationFallingBelowThisScore") : t("PreventReputationRisingAboveThisScore");
      }
    }
    const addDisposition = root.querySelector("[data-add-disposition]");
    if (addDisposition) addDisposition.disabled = used.size >= 201;
    for (const input of root.querySelectorAll("[data-tier-name][required]")) {
      input.setCustomValidity(input.value.trim() ? "" : t("EnterADispositionName"));
    }
    const relationships = new Set();
    for (const row of root.querySelectorAll(".rr-relationship-row")) {
      const target = row.querySelector("[data-relation-target]");
      const amount = row.querySelector("[data-relation-amount]");
      const key = `${target.value}.${row.querySelector("[data-relation-trigger]").value}`;
      target.setCustomValidity(relationships.has(key) ? t("UseOneRulePerFactionAndDirection") : "");
      if (target.value) relationships.add(key);
      amount.setCustomValidity(amount.valueAsNumber === 0 ? t("EnterAPositiveOrNegativeAdjustment") : "");
    }
    if (!link?.checked) return;
    const match = root.elements.linkName;
    const hasMatch = match.value.trim() || (root.elements.linkFlag ? root.elements.linkFlag.value.trim() : root.elements.savedLinkFlag?.value);
    const hasSource = root.querySelector('[name="sources"]:checked');
    match.setCustomValidity(!hasMatch ? t("EnterAnItemNameOrABetterEffectsFlag")
      : !hasSource ? t("ChooseAnInventoryOrContainer") : "");
  };
  const sync = event => {
    const input = event.target;
    if (input === root.elements.namePreset && input.value) {
      root.elements.useNameColour.checked = true;
      root.elements.nameColour.value = input.value;
    } else if (input === root.elements.nameColourText && /^#?[\da-f]{6}$/i.test(input.value.trim())) {
      root.elements.useNameColour.checked = true;
      root.elements.nameColour.value = `#${input.value.trim().replace(/^#/, "").toLowerCase()}`;
    } else if (input === root.elements.nameColour) root.elements.useNameColour.checked = true;
    const swatch = root.elements.nameColour.value;
    const preset = Object.values(NAME_COLOURS).includes(swatch) && root.elements.useNameColour.checked;
    root.elements.namePreset.value = preset ? swatch : "";
    if (event.type === "change" || input !== root.elements.nameColourText) configure();
    validate();
    preview();
  };
  root.addEventListener("input", sync);
  root.addEventListener("change", sync);
  root.addEventListener("click", ({target}) => {
    const button = target.closest("[data-add-stage], [data-remove-stage], [data-add-relation], [data-remove-relation]");
    if (!button) return;
    const fieldset = button.closest("[data-stage-editor], .rr-relationship-editor");
    if (button.matches("[data-add-stage], [data-add-relation]")) {
      const row = fieldset.querySelector("template").content.cloneNode(true);
      const input = row.querySelector("input, select");
      fieldset.querySelector(".rr-stage-rows, .rr-relationship-rows").append(row);
      input.focus();
    } else button.closest(".rr-stage-row, .rr-relationship-row").remove();
    validate();
  });
  root.querySelector("[data-reset-appearance]").onclick = () => {
    for (const [key, value] of Object.entries(appearance())) {
      const input = root.elements.namedItem(key);
      if (input.type === "checkbox") input.checked = value;
      else input.value = value;
    }
    root.elements.namePreset.value = "";
    configure();
    preview();
  };
  if (type === "member" && picker) {
    bindFraming(root, picker, "portrait", root.querySelector("[data-portrait-reset]"), art.querySelector(".rr-framing-viewport"));
  }
  if (banner) bindFraming(root, banner, "banner", root.querySelector("[data-banner-reset]"));
  if (type === "faction") bindDispositionEditor(root, validate);
  root.querySelector("[data-clear-banner]")?.addEventListener("click", () => {
    root.elements.bannerImage.value = "";
    preview();
  });
  bindActorDrop(root, () => {
    validate();
    preview();
  });
  bindInventoryDrop(root, validate);
  configure();
  validate();
  preview();
}

function bindDefaultReputation(root, entry, faction, settings) {
  const section = root.querySelector(".rr-member-reputation");
  const slider = section.querySelector(".rr-slider");
  const score = root.elements.memberReputation;
  const inherit = root.elements.inheritFactionScore;
  const renderScore = (value, {dragging = false, inherited = false} = {}) => {
    const adjusted = adjustedValue(entry, value, faction);
    const meter = reputationCounter({...entry, value: adjusted}, faction, settings);
    score.value = adjusted;
    inherit.checked = inherited;
    if (!dragging) slider.value = meter.slider;
    previewMeter(section, slider, meter, adjusted);
  };
  slider.addEventListener("input", () => renderScore(valueFromSlider(entry, slider.valueAsNumber / 1000, faction), {dragging: true}));
  slider.addEventListener("change", () => renderScore(Number(score.value)));
  slider.addEventListener("keydown", event => {
    const direction = arrowDirection(event.key);
    if (!direction) return;
    event.preventDefault();
    renderScore(Number(score.value) + direction * increment(event));
  });
  inherit.addEventListener("change", () => renderScore(inherit.checked ? faction.value : Number(score.value), {inherited: inherit.checked}));
  section.addEventListener("click", event => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const update = async () => {
      switch (button.dataset.action) {
        case "adjust":
          renderScore(Number(score.value) + Number(button.dataset.delta) * increment(event));
          break;
        case "setValue": {
          const result = await form("value", t("DefaultMemberReputation"), {label: t("ReputationScore"), value: score.value, scoreOnly: true}, {width: 360});
          const value = maybeNumber(result?.value);
          if (value !== null && section.isConnected) renderScore(value);
          break;
        }
        case "dispositionChart": {
          const meter = reputationCounter({...entry, value: Number(score.value)}, faction, settings);
          const consequences = Object.fromEntries([...root.querySelectorAll("[data-tier-consequence]")]
            .map(row => [row.dataset.tierConsequence, row.querySelector("input").value.trim()]));
          const content = document.createElement("div");
          content.innerHTML = await renderTemplate(`modules/${ID}/templates/disposition-chart.hbs`, {
            meter, stages: dispositionChartStages(meter, consequences)
          });
          await DialogV2.wait({classes: ["rr-dialog", "rr-details-dialog"], position: {width: 530},
            window: {title: t("MemberDispositions")}, content, buttons: [{action: "close", label: t("Close")}]});
          break;
        }
      }
    };
    void update().catch(report);
  });
}

export async function editEntity(entry, settings, {factions = [], parentFaction, actorId = "", cover = {}, defaults = false} = {}) {
  const {type} = entry;
  const member = type === "member";
  const resource = type === "resource";
  const faction = type === "faction";
  const swade = resource && isSwade();
  const exposeFlags = swade && canTrackFlags();
  const style = appearance(entry.appearance);
  const customBackdrop = colour(entry.backdrop, "");
  const inventorySources = swade ? await renderInventorySources(inventoryChoices(entry.link?.sources)) : "";
  const targets = factions.filter(target => target.id !== entry.id);
  const targetOptions = targets.map(({id, name}) => ({id, name}));
  const relationships = (entry.relationships ?? []).map(rule => {
    const target = relationshipTarget(targets, rule);
    const options = targetOptions.map(option => ({...option, selected: option.id === target?.id}));
    if (!target) options.push({id: rule.targetId, name: t("UnavailableFaction", {name: rule.targetName ?? t("Faction")}), selected: true});
    return {...rule, options, loss: rule.trigger === "loss"};
  });
  const dispositions = resource ? [] : dispositionStages(parentFaction ?? entry, settings).map(tier => {
    const defaults = dispositionDefaults(tier.key, settings);
    return {...tier, localName: entry.dispositions?.[tier.key]?.name, fallbackName: defaults.name || t("Name"),
      consequence: entry.reputationConsequences?.[tier.key], requireName: !defaults.name, removable: !defaults.standard,
      fixedMinimum: tier.key === "hostile", nativeChoices: choices(translatedLabels(NATIVE_DISPOSITIONS), tier.native)};
  });
  const newDisposition = faction ? {...dispositionDefaults("", settings), name: t("NewDisposition"), fallbackName: t("NewDisposition"),
    removable: true, requireName: true, nativeChoices: choices(translatedLabels(NATIVE_DISPOSITIONS), "NEUTRAL")} : null;
  const title = defaults ? t("ConfigureMembers") : t(ENTITY_TITLES[type][entry.name ? "edit" : "new"]);
  if (defaults) await loadMeterTemplates();
  const result = await form("entity", title, {
    entry: {...entry, description: cleanDescription(entry.description)}, member, resource, faction, swade, exposeFlags, defaults,
    customBackdrop, noBackdrop: entry.backdrop === "transparent", actorId, cover,
    bannerMeter: faction ? reputationCounter(entry, entry, settings) : null,
    defaultReputation: defaults ? {meter: reputationCounter(entry, parentFaction, settings), canAdjust: true,
      isFaction: true, name: t("DefaultMemberReputationLabel")} : null,
    inheritFactionScore: defaults && parentFaction.memberDefaults?.value == null,
    inventorySources, style, fallbackIcon: ICONS[type],
    modes: choices({flat: t("FlatNumber"), goal: t("ProgressTowardAGoal"), balance: t("PositiveNegativeBalance"),
      milestones: t("Milestones"), levels: t("Levels")}, entry.mode),
    stageEditors: STAGE_MODES.map(mode => ({mode, title: mode === "milestones" ? t("Milestones") : t("Levels"),
      addLabel: mode === "milestones" ? t("AddMilestone") : t("AddLevel"), rows: entry[mode] ?? []})),
    presets: choices(Object.fromEntries(Object.entries(NAME_COLOURS).map(([key, val]) => [val, t(key)])), style.useNameColour && style.nameColour),
    borders: choices(translatedLabels(BORDERS), style.border), shadows: choices(translatedLabels(SHADOWS), style.shadow),
    relationships, targetOptions, canAddRelationship: !!targetOptions.length, dispositions, newDisposition
  }, {width: 680, applyLabel: defaults ? t("ApplyToAllMembers") : undefined, prepare: root => {
    bindEntityEditor(root, type);
    if (defaults) bindDefaultReputation(root, entry, parentFaction, settings);
  }, read: root => {
    const result = fields(root);
    result.description = root.querySelector("prose-mirror")?.value ?? "";
    result.sourceIds = new FormData(root).getAll("sources");
    if (STAGE_MODES.includes(result.mode)) {
      const active = root.querySelector(`[data-stage-editor="${result.mode}"]`);
      result.stages = [...active.querySelectorAll(".rr-stage-row")].map(row => ({
        value: row.querySelector("[data-stage-value]").value, name: row.querySelector("[data-stage-name]").value,
        consequence: row.querySelector("[data-stage-consequence]").value
      }));
    }
    if (faction) result.relationships = [...root.querySelectorAll(".rr-relationship-row")].map(row => ({
      targetId: row.querySelector("[data-relation-target]").value, trigger: row.querySelector("[data-relation-trigger]").value,
      amount: row.querySelector("[data-relation-amount]").valueAsNumber, reason: row.querySelector("[data-relation-reason]").value.trim()
    }));
    if (!resource) result.consequences = Object.fromEntries([...root.querySelectorAll(faction ? "[data-tier]" : "[data-tier-consequence]")]
      .map(row => [faction ? row.dataset.tier : row.dataset.tierConsequence,
        row.querySelector(faction ? "[data-faction-consequence]" : "input").value.trim()]));
    if (faction) result.dispositions = readDispositionRows(root, settings);
    return result;
  }});
  if (!result) return null;
  const next = {name: safeName(result.name ?? ""), icon: result.icon.trim() || ICONS[type],
    shortDescription: result.shortDescription?.trim() ?? "", description: cleanDescription(result.description),
    value: maybeNumber(result.value) ?? entry.value, appearance: appearance(result)};
  next.backdrop = result.backdropMode === "none" ? "transparent" : result.backdropMode === "color" ? colour(result.backdropColour, "") : "";
  if (resource) {
    const min = maybeNumber(result.min);
    const max = maybeNumber(result.max);
    Object.assign(next, {mode: result.mode, target: maybeNumber(result.target) ?? entry.target,
      min: result.mode === "balance" ? min : entry.min, max: result.mode === "balance" ? max : entry.max});
    if (result.stages) next[result.mode] = normaliseStages(result.stages, next.target);
    if (next.mode === "balance") next.value = clamp(next.value, next.min ?? -Infinity, next.max ?? Infinity);
    if (swade) {
      next.link = result.linkEnabled ? {name: result.linkName.trim(),
        flag: exposeFlags ? result.linkFlag.trim() : entry.link?.flag || "", sources: result.sourceIds} : null;
      if (next.link && (!next.link.sources.length || !(next.link.name || next.link.flag))) {
        ui.notifications.warn(t("InventoryMatchRequired"));
        return null;
      }
    }
  } else {
    const consequences = {...(member ? entry.reputationConsequences : {}), ...result.consequences};
    next.reputationConsequences = Object.fromEntries(Object.entries(consequences).filter(([, text]) => text));
  }
  if (member && !defaults) {
    next.portrait = portraitValue(result.portraitX, result.portraitY, result.portraitScale);
    next.linkedActor = result.linkedActor;
  }
  if (!resource) next.cover = {hidden: !!result.hideReputation, name: !!result.disguiseName,
    art: !!result.disguiseArt, description: !!result.disguiseDescription};
  if (defaults) {
    const {appearance, backdrop, reputationConsequences, cover} = next;
    return {appearance, backdrop, reputationConsequences, cover, applyAll: !!result.applyAll,
      value: result.inheritFactionScore ? null : maybeNumber(result.memberReputation)};
  }
  if (faction) next.banner = {image: result.bannerImage.trim(), ...portraitValue(result.bannerX, result.bannerY, result.bannerScale)};
  if (faction) next.dispositions = result.dispositions;
  if (faction) next.relationships = result.relationships.flatMap(rule => {
    const target = targets.find(target => target.id === rule.targetId);
    const existing = entry.relationships?.find(previous => previous.targetId === rule.targetId);
    if (!target && !existing) return [];
    return [{...rule, targetOriginId: target ? target.originId ?? target.id : existing.targetOriginId,
      targetName: target?.name ?? existing.targetName}];
  });
  return next;
}

export async function editDispositions(settings) {
  const result = await form("dispositions", t("ReputationDispositions"), {dispositions: DISPOSITIONS.map(tier => ({
    ...tier, name: t(tier.nameKey), value: {name: "", icon: "", colour: tier.colour, ...settings[tier.key]}
  }))}, {width: 670, prepare: bindPickers});
  if (!result) return null;
  return Object.fromEntries(DISPOSITIONS.map(tier => [tier.key, {name: result[`${tier.key}-name`].trim(),
    icon: result[`${tier.key}-icon`].trim(), colour: colour(result[`${tier.key}-colour`], tier.colour)}]));
}

export async function copyDestination(source, categories) {
  const result = await form("copy", t("CopyNamed", {entry: source.name}), {categories}, {label: t("Copy"), prepare: root => {
    const save = root.querySelector('button[data-action="save"]');
    const validate = () => { save.disabled = !root.querySelector('[name="destinations"]:checked'); };
    root.addEventListener("change", validate);
    validate();
  }, read: root => new FormData(root).getAll("destinations")});
  return result ?? [];
}

export async function synchroniseOptions(entry, players) {
  const appearance = {"icon": entry.type === "resource" ? t("Icon") : t("IconOrPortrait"), "backdrop": t("ArtworkBackdrop"),
    "border": t("BorderEffect"), "borderColour": t("BorderColour"), "inset": t("InnerAura"), "useNameColour": t("UseNameColour"),
    "nameColour": t("NameColour"), "shadow": t("TextShadow"), "shadowColour": t("ShadowColour"), "glitch1": t("GlitchColour1"),
    "glitch2": t("GlitchColour2")};
  if (entry.type !== "resource") appearance.portrait = t("PortraitFraming");
  if (entry.type === "faction") Object.assign(appearance, {
    banner: t("FactionBanner"), dispositionIcons: t("DispositionIcons"),
    dispositionColours: t("DispositionColours"), dispositionBackdrops: t("DispositionIconBackdrops")
  });
  return form("synchronise", t("SynchroniseNamed", {entry: entry.name}), {players, resource: entry.type === "resource",
    appearance: choices(appearance)}, {label: t("Synchronise"), prepare: root => {
    const master = root.querySelector("[data-sync-appearance]");
    const group = root.querySelector("[data-sync-appearance-fields]");
    const children = [...group.querySelectorAll("input")];
    const save = root.querySelector('[data-action="save"]');
    const update = () => {
      const count = children.filter(input => input.checked).length;
      master.checked = count > 0;
      master.indeterminate = count > 0 && count < children.length;
      group.hidden = !count;
      save.disabled = !root.querySelector('[name="players"]:checked')
        || !(count || root.querySelector('[name="fields"]:checked'));
    };
    root.addEventListener("change", event => {
      if (event.target === master) for (const child of children) child.checked = master.checked;
      update();
    });
    update();
  }, read: root => {
    const data = new FormData(root);
    return {players: data.getAll("players"), fields: data.getAll("fields"), appearance: data.getAll("appearance")};
  }});
}

export function chooseEntryRemoval(entry, players) {
  return form("delete-entry", t(ENTITY_TITLES[entry.type].remove), {entry, players}, {label: t("Delete"), prepare: root => {
    const toggle = root.elements.removeFromPCs;
    toggle.addEventListener("change", () => {
      for (const checkbox of root.querySelectorAll('[name="players"]')) checkbox.disabled = !toggle.checked;
    });
  }, read: root => root.elements.removeFromPCs.checked ? new FormData(root).getAll("players") : []});
}
