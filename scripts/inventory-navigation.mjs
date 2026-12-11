import {t} from "./i18n.mjs";
import {report} from "./store.mjs";

function activateTab(sheet, tabs) {
  for (const tab of tabs) {
    const control = sheet.element?.querySelector(`[data-action="tab"][data-tab="${tab}"][data-group]`);
    if (!control) continue;
    sheet.changeTab(tab, control.dataset.group, {updatePosition: false});
    return true;
  }
  return false;
}

function highlightTrackedItems(sheet, ids) {
  if (!ids.length || !sheet.element) return;
  const root = sheet.element;
  const tracked = new Set(ids);
  const motion = !root.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const items = [...root.querySelectorAll("[data-sgi-item], [data-item-id]")].filter(row =>
    tracked.has(row.dataset.sgiItem ?? row.dataset.itemId) && !row.closest("[hidden], .tab:not(.active)"));
  for (const item of items) {
    const group = item.closest(".sbs-party-stash-group");
    if (group) group.open = true;
  }
  const visible = items.filter(item => item.getClientRects().length);
  if (!visible.length) return;
  visible[0].scrollIntoView({block: "nearest", inline: "nearest", behavior: motion ? "smooth" : "instant"});
  const off = {boxShadow: "0 0 0 2px #eac35d00, 0 0 13px #eac35d00, inset 0 0 0 1px #eac35d00"};
  const on = {boxShadow: "0 0 0 2px #eac35d, 0 0 13px #eac35dcc, inset 0 0 0 1px #eac35d"};
  for (const item of visible) {
    item.animate(motion ? [off, {...on, offset: 0.22}, {...on, offset: 0.68}, off] : [on, on],
      {duration: motion ? 2350 : 1500, easing: "ease-in-out"});
  }
}

function revealPanel(sheet, panel, itemIds) {
  const element = sheet.element;
  if (!element || !itemIds.length) return;
  if (panel) element.querySelector(`.sgi-storage-tabs [role="tab"][aria-controls$="-${panel}"]`)?.click();
  const search = element.querySelector(".sgi-storage input[type='search'], .sbs-party-stash input[type='search']");
  if (search?.value) {
    search.value = "";
    search.dispatchEvent(new search.ownerDocument.defaultView.Event("input", {bubbles: true}));
  }
  highlightTrackedItems(sheet, itemIds);
}

async function openInventory({actorId, containerId, itemIds, panel}) {
  const actor = game.actors.get(actorId);
  const item = containerId && actor?.items.get(containerId);
  if (!actor?.testUserPermission(game.user, "OBSERVER") || (containerId && !item)) {
    return ui.notifications.warn(t("InventorySourceUnavailable"));
  }
  const sheet = (item || actor).sheet;
  if (!sheet) return;
  await sheet.render({force: true, focus: true});
  const actorTabs = actor.type === "group" ? ["stash", "inventory"] : ["inventory", "gear", "cargo"];
  const selected = activateTab(sheet, item ? ["sgi-container"] : actorTabs);
  if (item && itemIds.length && !selected && actor.sheet) {
    await actor.sheet.render({force: true, focus: true});
    activateTab(actor.sheet, actorTabs);
    await new Promise(resolve => requestAnimationFrame(resolve));
    revealPanel(actor.sheet, panel, itemIds);
    return;
  }
  await new Promise(resolve => requestAnimationFrame(resolve));
  revealPanel(sheet, panel, itemIds);
}

export function bindInventoryLinks(root, sources) {
  if (!sources?.length) return;
  root.addEventListener("keydown", event => {
    if (["Enter", " "].includes(event.key) && event.target.matches("[data-inventory-location]")) {
      event.preventDefault();
      event.target.click();
    }
  });
  root.addEventListener("click", event => {
    const link = event.target.closest("[data-inventory-location]");
    if (!link) return;
    event.preventDefault();
    const source = sources[Number(link.dataset.inventoryLocation)];
    if (source) void openInventory(source).catch(report);
  });
}
