import {worldActorFromDrop} from "./faction-model.mjs";
import {t} from "./i18n.mjs";
import {inventoryChoices, isPartyInventory, PARTY_INVENTORIES, partyInventoryFromFolder, partyInventorySource} from "./inventory.mjs";
import {ID} from "./model.mjs";
import {report} from "./store.mjs";

export function renderInventorySources(groups) {
  return foundry.applications.handlebars.renderTemplate(`modules/${ID}/templates/inventory-sources.hbs`, {sources: inventoryChoices(groups)});
}

async function sourceFromDrop(event) {
  const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
  if (data.type === "Folder" && data.uuid) {
    const actor = partyInventoryFromFolder(await foundry.utils.fromUuid(data.uuid));
    return actor && partyInventorySource(actor.id);
  }
  const actor = await worldActorFromDrop(event);
  return actor && (isPartyInventory(actor) ? partyInventorySource(actor.id) : actor.id);
}

export function bindInventoryDrop(root, dialog, selected, validate) {
  const zone = root.querySelector("[data-inventory-drop]");
  if (!zone) return;
  const groups = root.querySelector("[data-inventory-groups]");
  const accordionKey = row => row.dataset.inventoryKey ??
    `${row.closest("[data-inventory-key]").dataset.inventoryKey}.${row.dataset.inventoryVault}`;
  let revision = 0;
  let frame;
  let renderedHTML;
  function refresh() {
    const request = ++revision;
    if (frame != null) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(async () => {
      frame = null;
      try {
        const html = await renderInventorySources(selected);
        if (request !== revision || !groups.isConnected || html === renderedHTML) return;
        const expanded = new Map([...groups.querySelectorAll("details")].map(row => [accordionKey(row), row.open]));
        const focused = groups.ownerDocument.activeElement;
        const focusKey = focused?.closest("[data-inventory-key]")?.dataset.inventoryKey;
        const focusValue = focused?.matches('input[name="sources"]') ? focused.value : null;
        const scroll = groups.scrollTop;
        groups.innerHTML = html;
        renderedHTML = html;
        for (const row of groups.querySelectorAll("details")) {
          const key = accordionKey(row);
          if (expanded.has(key)) row.open = expanded.get(key);
        }
        configure();
        if (focusKey && focusValue) groups.querySelector(
          `[data-inventory-key="${CSS.escape(focusKey)}"] input[value="${CSS.escape(focusValue)}"]`
        )?.focus({preventScroll: true});
        groups.scrollTop = scroll;
      } catch (error) { report(error); }
    });
  }
  function configure() {
    for (const input of groups.querySelectorAll("input")) input.disabled = !root.elements.linkEnabled.checked;
    validate();
  }
  groups.addEventListener("change", ({target}) => {
    if (target.name !== "sources") return;
    const set = selected.get(target.closest("[data-inventory-key]").dataset.inventoryKey);
    if (target.checked) set.add(target.value);
    else set.delete(target.value);
    refresh();
  });
  zone.addEventListener("dragover", event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  zone.addEventListener("drop", event => {
    event.preventDefault();
    event.stopPropagation();
    void sourceFromDrop(event).then(key => {
      if (!zone.isConnected) return;
      if (!key) return ui.notifications.warn(t("DropWorldActorOrPartyFolder"));
      if (selected.has(key)) {
        const group = groups.querySelector(`[data-inventory-key="${CSS.escape(key)}"]`);
        if (group) group.open = true;
        return;
      }
      selected.set(key, new Set([key]));
      refresh();
    }).catch(report);
  });
  groups.addEventListener("click", ({target}) => {
    const remove = target.closest("[data-remove-inventory]");
    if (!remove) return;
    const row = remove.closest("[data-inventory-key]");
    selected.delete(row.dataset.inventoryKey);
    row.remove();
    refresh();
    validate();
  });
  const registrations = [
    ...["createActor", "updateActor", "deleteActor", "createItem", "updateItem", "deleteItem"].map(hook =>
      [hook, Hooks.on(hook, refresh)]),
    ["updateSetting", Hooks.on("updateSetting", setting => { if (setting.key === PARTY_INVENTORIES) refresh(); })]
  ];
  dialog.addEventListener("close", () => {
    for (const [hook, id] of registrations) Hooks.off(hook, id);
    if (frame != null) cancelAnimationFrame(frame);
    revision++;
  }, {once: true});
}
