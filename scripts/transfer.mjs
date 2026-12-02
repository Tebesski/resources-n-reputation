import {t} from "./i18n.mjs";
import {cleanDescription, form} from "./editors.mjs";
import {inventoryReader, isSwade} from "./inventory.mjs";
import {categoryDisplay, ID} from "./model.mjs";
import {changeState, getInventoryTotals, getState} from "./store.mjs";
import {decodeTransfer, exportTree, makeTransfer, mergeTransfer, previewTransfer, sourcePlayers, TRANSFER_SECTIONS} from "./transfer-data.mjs";

const ADDED = ["resources", "factions", "members", "tabs", "categories", "groups"];
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const fileName = () => `${ID}-${game.world.id}-${new Date().toISOString().slice(0, 10)}.json`;
const transferWorld = () => game.settings.get(ID, "trackers", {document: true}).id;

function bindSelection(root) {
  const save = root.querySelector('[data-action="save"]');
  const masterSelector = "summary > [data-transfer-all]";
  const leafSelector = 'input[name="selection"]';
  const update = () => {
    for (const master of root.querySelectorAll(masterSelector)) {
      const leaves = [...master.closest("details").querySelectorAll(leafSelector)];
      const checked = leaves.filter(input => input.checked).length;
      master.checked = checked === leaves.length;
      master.indeterminate = checked > 0 && !master.checked;
    }
    save.disabled = !root.querySelector(`${leafSelector}:checked`);
  };
  root.addEventListener("change", ({target}) => {
    if (target.matches(masterSelector)) {
      for (const leaf of target.closest("details").querySelectorAll(leafSelector)) leaf.checked = target.checked;
    }
    update();
  });
  update();
}

export async function exportTrackers(kind) {
  if (!game.user.isGM) return;
  const snapshot = getState();
  if (!snapshot) return;
  const world = transferWorld();
  const sections = exportTree(snapshot, kind);
  if (!sections.length) return ui.notifications.info(t("ExportEmpty"));
  const selected = await form("transfer-export", t("ExportTrackers"), {sections}, {
    label: t("Export"), width: 550, modal: true, prepare: bindSelection,
    read: root => new Set(new FormData(root).getAll("selection"))
  });
  if (!selected?.size) return;
  const totals = isSwade() ? getInventoryTotals() : {};
  const read = isSwade() && [...selected].some(key => JSON.parse(key)[0] === "resources") ? await inventoryReader() : null;
  const bundle = makeTransfer(snapshot, {world, title: game.world.title}, selected, read, totals);
  const contents = JSON.stringify(bundle, null, 2);
  if (new Blob([contents]).size > MAX_FILE_SIZE) throw new Error(t("ExportTooLarge"));
  foundry.utils.saveDataToFile(contents, "application/json", fileName());
}

function countLabel(count, kind) {
  const group = kind[0].toUpperCase() + kind.slice(1);
  return t(`Transfer${group}${count === 1 ? "One" : "Other"}`, {count});
}

const listOf = items => new Intl.ListFormat(game.i18n.lang).format(items);

function addedLabels(summary) {
  return ADDED.flatMap(key => summary[key] ? [countLabel(summary[key], key)] : []);
}

function showPreview(root, summary, duplicatePlayers) {
  const list = root.querySelector("[data-transfer-summary]");
  const added = addedLabels(summary);
  const lines = [
    added.length ? t("TransferAdd", {items: listOf(added)}) : t("ImportNothingToAdd"),
    ...(summary.existing ? [t("TransferKeep", {items: countLabel(summary.existing, "existing")})] : []),
    ...(summary.unmapped.length ? [t("TransferSkipPersonal", {characters: listOf(summary.unmapped)})] : []),
    ...(summary.missingRelations ? [t("TransferSkipRelationships", {items: countLabel(summary.missingRelations, "missingRelations")})] : []),
    ...summary.renamed.map(({name, imported}) => t("TransferRenamed", {name, imported})),
    ...(duplicatePlayers ? [t("ImportDuplicateCharacter")] : [])
  ];
  list.replaceChildren(...lines.map(line => {
    const item = document.createElement("li");
    item.textContent = line;
    return item;
  }));
  root.querySelector('[data-action="save"]').disabled = !added.length || duplicatePlayers;
}

export async function importTrackers() {
  if (!game.user.isGM) return;
  const file = await form("transfer-file", t("ImportTrackers"), {}, {label: t("ReviewImport"), modal: true,
    prepare: root => {
      const input = root.elements.transferFile;
      const update = () => { root.querySelector('[data-action="save"]').disabled = !input.files.length; };
      input.addEventListener("change", update);
      update();
    }, read: root => root.elements.transferFile.files[0]});
  if (!file) return;
  if (file.size > MAX_FILE_SIZE) throw new Error(t("ImportTooLarge"));
  const bundle = decodeTransfer(await file.text(), cleanDescription);
  const snapshot = getState();
  if (!snapshot) return;
  const world = transferWorld();
  const candidates = Object.values(snapshot.reputation).filter(entry => entry.actorId).map(entry => ({
    id: entry.actorId, name: categoryDisplay(entry).name
  }));
  const automatic = new Map();
  const manual = [];
  for (const player of sourcePlayers(bundle)) {
    const isLocal = world === bundle.world && candidates.some(entry => entry.id === player.actorId);
    if (isLocal) automatic.set(player.actorId, player.actorId);
    else manual.push(player);
  }
  const options = candidates.filter(entry => !automatic.has(entry.id)).sort((a, b) => a.name.localeCompare(b.name));
  function preparePreview(root) {
    const players = new Map(automatic);
    for (const input of root.querySelectorAll("[data-transfer-player]")) if (input.value) players.set(input.dataset.transferPlayer, input.value);
    const duplicate = new Set(players.values()).size !== players.size;
    return {players, summary: previewTransfer(snapshot, bundle, duplicate ? automatic : players, world), duplicate};
  }
  const result = await form("transfer-review", t("ReviewTrackerImport"), {
    sections: listOf(Object.keys(bundle.sections).filter(key => bundle.sections[key].length).map(key => t(TRANSFER_SECTIONS[key]))),
    title: bundle.title, players: manual.map(player => ({...player, options}))
  }, {label: t("Import"), modal: true, width: 550, prepare: root => {
    const update = () => {
      const {summary, duplicate} = preparePreview(root);
      showPreview(root, summary, duplicate);
    };
    root.addEventListener("change", update);
    update();
  }, read: preparePreview});
  if (!result || result.duplicate || !addedLabels(result.summary).length) return;
  await changeState(state => {
    const actual = mergeTransfer(state, bundle, result.players, transferWorld());
    if (JSON.stringify(actual) !== JSON.stringify(result.summary)) throw new Error(t("ImportReviewExpired"));
  });
  ui.notifications.info(t("TransferImported", {items: listOf(addedLabels(result.summary))}));
}
