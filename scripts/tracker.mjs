import {t} from "./i18n.mjs";
import {appearance, applyAppearance, prepareArtwork} from "./appearance.mjs";
import {changeHistory, factionRelations} from "./activity.mjs";
import {chooseEntryRemoval, chooseGroupRemoval, cleanDescription, confirm, copyDestination, editCategory, editEntity, editName,
  form, pickImage, synchroniseOptions} from "./editors.mjs";
import {linkedActorFromDrop, linkedActorId, updateMemberActor} from "./faction-model.mjs";
import {openHistory} from "./history.mjs";
import {promptRelationships} from "./relationships.mjs";
import {inventoryLinkKey, inventoryReader, isSwade} from "./inventory.mjs";
import {bindInventoryLinks} from "./inventory-navigation.mjs";
import {adjustedValue, counter, reputationCounter, valueFromSlider} from "./meters.mjs";
import {arrowDirection, dispositionChartStages, increment, loadMeterTemplates, previewMeter} from "./meter-controls.mjs";
import {canObserve, canSeeReputation, category, categoryDisplay, changeReputationCover, colour, copyEntity, correspondingEntry,
  ensureResourcePC, entity, ENTITY_TITLES, ID, isPC, lookupEntry, makeId, moveSide, reputationCover,
  number, PARTY, PC_GROUP, removeGroup, removePartyCopies, removeResourceCategory, reorder, synchronisePartyEntry, tab, uniqueName} from "./model.mjs";
import {changeState, getInventoryTotals, getState, isLinked, report} from "./store.mjs";
import {exportTrackers, importTrackers} from "./transfer.mjs";

const {ApplicationV2, HandlebarsApplicationMixin, DialogV2} = foundry.applications.api;
const DRAG = "application/x-resources-reputation";
const openTrackers = new Map();
let refreshQueued = false;
export const PAGE_SIZE_SETTINGS = {resources: "resourcesPerPage", reputation: "membersPerPage"};
export const DEFAULT_PAGE_SIZE = 5;
const pageKey = (categoryId, tabId) => `${categoryId}:${tabId}`;

function pageButtons(page, count) {
  const start = count <= 7 || page <= 5 ? 1 : Math.min(page - 1, count - 4);
  const end = count <= 7 ? count : start === 1 ? 5 : start === count - 4 ? count : start + 2;
  const pages = Array.from({length: end - start + 1}, (_, index) => start + index);
  if (start > 1) pages.unshift(1);
  if (end < count) pages.push(count);
  return pages.flatMap((value, index) => [
    ...(index && value - pages[index - 1] > 1 ? [{gap: true}] : []),
    {value, current: value === page}
  ]);
}

export function showTracker(kind) {
  if (!openTrackers.has(kind)) openTrackers.set(kind, new Tracker(kind));
  return openTrackers.get(kind).render({force: true});
}

export function updateTrackers() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    for (const tracker of openTrackers.values()) if (tracker.rendered) tracker.refresh();
  });
}

const action = method => function (event, target) { return this[method](target, event).catch(report); };
const backdropFor = entry => entry.backdrop === "transparent" ? "transparent" : colour(entry.backdrop, "");
const playerDestinations = state => Object.values(state.reputation)
  .filter(entry => entry.actorId)
  .map(entry => ({id: entry.id, name: categoryDisplay(entry).name}))
  .sort((a, b) => a.name.localeCompare(b.name));
function makeMember(faction, fields) {
  const {cover, value, ...defaults} = faction.memberDefaults ?? {};
  const member = entity("member", {...defaults, ...fields});
  member.value = adjustedValue(member, value ?? faction.value, faction);
  return member;
}
const coverFor = (state, faction, member) => faction && !game.user.isGM ? reputationCover(state, faction, member) : {};
const displayName = (entry, cover) => cover.name ? t("Unidentified") : entry.name;
const searchText = value => String(value ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();

function summaryFor(entry) {
  if (entry.shortDescription?.trim()) return entry.shortDescription.trim();
  if (!entry.description) return "";
  const fragment = document.createElement("template");
  fragment.innerHTML = entry.description;
  for (const node of fragment.content.querySelectorAll(".secret, [data-secret], [hidden], [aria-hidden='true'], script, style, iframe")) node.remove();
  const text = fragment.content.textContent.replace(/\s+/g, " ").trim();
  return text.length > 150 ? `${text.slice(0, 147).trimEnd()}…` : text;
}

function inventoryFor(entry, read, totals, details = false) {
  if (!entry.link || !read) return null;
  const current = read(entry.link, {details});
  const saved = totals[entry.id];
  return !game.user.isGM && current.missing && saved?.link === inventoryLinkKey(entry.link) ? {...current, value: saved.value} : current;
}

class Tracker extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(kind) {
    const resource = kind === "resources";
    super({id: `${ID}-${kind}`, window: {title: resource ? t("Resources") : t("Reputation"),
      icon: resource ? "fa-solid fa-boxes-stacked" : "fa-solid fa-handshake"}});
    this.kind = kind;
    this.resource = resource;
  }

  static DEFAULT_OPTIONS = {
    classes: ["rr-tracker", "sbs-standard-swade-sheet"],
    position: {width: 880, height: 640},
    window: {resizable: true},
    actions: {
      selectCategory: action("selectCategory"), selectTab: action("selectTab"), selectPage: action("selectPage"),
      addCategory: action("addCategory"), editCategory: action("editCategory"), deleteCategory: action("deleteCategory"), editPartyIcon: action("editPartyIcon"),
      addGroup: action("addGroup"), editGroup: action("editGroup"), deleteGroup: action("deleteGroup"),
      addTab: action("addTab"), editTab: action("editTab"), deleteTab: action("deleteTab"),
      addEntry: action("addEntry"), editEntry: action("editEntry"), copyEntry: action("copyEntry"), deleteEntry: action("deleteEntry"),
      configureMembers: action("configureMembers"),
      describe: action("describe"), stage: action("stage"), dispositionChart: action("dispositionChart"), adjust: action("adjust"), setValue: action("setValue"),
      synchronise: action("synchronise"), history: action("history"),
      exportTrackers: action("exportTrackers"), importTrackers: action("importTrackers")
    }
  };

  static PARTS = {tracker: {template: `modules/${ID}/templates/tracker.hbs`, scrollable: [".rr-sidebar-list", ".rr-main"]}};

  categoryId = PARTY;
  tabSelections = new Map();
  pageSelections = new Map();
  activeSlider = null;
  pendingRefresh = false;
  sliderFocus = null;
  searchQuery = "";
  restoreSearchFocus = false;

  tabsFor(category) { return this.resource ? category?.tabs ?? [] : category?.factions ?? []; }

  visibleEntries(state, tab) {
    if (!tab) return [];
    return this.resource ? tab.entries : tab.members.filter(member => canSeeReputation(state, tab, member));
  }

  pageSize() {
    const setting = game.settings.get(ID, PAGE_SIZE_SETTINGS[this.kind]);
    return Number.isFinite(setting) && setting >= 1 ? Math.floor(setting) : DEFAULT_PAGE_SIZE;
  }

  selectedTab(category, state = getState()) {
    const id = this.tabSelections.get(category?.id);
    const tabs = this.tabsFor(category).filter(faction => this.resource || canSeeReputation(state, faction));
    return tabs.find(tab => tab.id === id) ?? tabs[0];
  }

  refresh() {
    if (this.activeSlider) {
      this.pendingRefresh = true;
      return;
    }
    this.sliderFocus = this.element.querySelector(".rr-slider:focus")?.dataset.id;
    this.restoreSearchFocus = !!this.element.querySelector(".rr-search :focus");
    void this.render().catch(report);
  }

  async _prepareContext() {
    await loadMeterTemplates();
    const state = getState();
    const gm = game.user.isGM;
    if (!state) return {loading: true, gm};
    const categories = state[this.kind];
    const current = canObserve(categories[this.categoryId]) ? categories[this.categoryId] : categories[PARTY];
    this.categoryId = current.id;
    const activeTab = this.selectedTab(current, state);
    const forNav = entry => ({...categoryDisplay(entry), id: entry.id, draggable: gm && this.resource && entry.id !== PARTY,
      locked: !canObserve(entry), selected: entry.id === current.id});
    const sections = this.resource ? state.order.flatMap(node => {
      if (node.category && categories[node.category]) return [{category: forNav(categories[node.category])}];
      const group = state.groups[node.group];
      if (!group) return [];
      return [{group: true, id: group.id, name: group.name,
        children: group.children.filter(id => categories[id]).map(id => forNav(categories[id]))}];
    }) : [{group: true, name: t("PlayerCharacterGroup"), children: Object.values(categories).filter(entry => entry.id !== PARTY)
      .map(forNav).sort((a, b) => a.name.localeCompare(b.name))}];
    for (const section of sections) section.visible = (gm && this.resource) || !!section.children?.length;
    const visible = this.visibleEntries(state, activeTab);
    const pageSize = this.pageSize();
    const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
    const key = pageKey(current.id, activeTab?.id);
    const page = Math.min(this.pageSelections.get(key) ?? 1, pageCount);
    if (activeTab) this.pageSelections.set(key, page);
    const start = (page - 1) * pageSize;
    const end = start + pageSize;
    const entries = visible.slice(start, end);
    const pageSizes = [...new Set([1, 2, 3, 5, 10, 15, 20, 25, 50, pageSize])]
      .sort((a, b) => a - b).map(value => ({value, selected: value === pageSize}));
    const pagination = pageCount > 1 ? {page, pageCount, buttons: pageButtons(page, pageCount),
      previous: page > 1 ? {page: page - 1, id: visible[start - 1].id} : null,
      next: page < pageCount ? {page: page + 1, id: visible[end].id} : null,
      dropKind: this.resource ? "entry" : "member", factionId: this.resource ? null : activeTab?.id} : null;
    const hasLinks = this.resource && isSwade() && entries.some(entry => entry.link);
    const read = hasLinks ? await inventoryReader() : null;
    const totals = hasLinks ? state.inventory ?? getInventoryTotals() : {};
    const forView = (entry, faction) => {
      const cover = !this.resource ? coverFor(state, faction || entry, faction && entry) : {};
      const inventory = inventoryFor(entry, read, totals);
      const meter = this.resource ? counter(entry, inventory?.value) : reputationCounter(entry, faction ?? entry, state.dispositions);
      const fixed = this.resource && !!inventory;
      const unlocked = (meter.ticks ?? []).filter(stage => stage.reached && !stage.tail);
      const hasSuggestions = gm && entry.type === "faction" && changeHistory(state, this.kind, {categoryId: current.id, id: entry.id})
        .some(row => row.suggestions?.some(suggestion => suggestion.status === "pending"));
      return {id: entry.id, name: displayName(entry, cover), shortDescription: cover.description ? "" : summaryFor(entry), icon: entry.icon, gm, meter,
        canAdjust: gm && !fixed, factionId: faction?.id, member: entry.type === "member", portrait: entry.portrait,
        canSynchronise: gm && current.id === PARTY, unlocked, hasSuggestions, backdrop: backdropFor(entry), disguiseArt: cover.art,
        isFaction: entry.type === "faction", banner: entry.banner,
        transparentArt: entry.type !== "member" && entry.backdrop === "transparent",
        finishedTimeline: meter.ticks?.findLast(stage => !stage.tail)?.reached,
        style: JSON.stringify(appearance(entry.appearance))};
    };
    const tabs = this.tabsFor(current).flatMap(tab => {
      if (!this.resource && !canSeeReputation(state, tab)) return [];
      const cover = !this.resource ? coverFor(state, tab) : {};
      return [{id: tab.id, name: displayName(tab, cover), icon: tab.icon, backdrop: backdropFor(tab), disguiseArt: cover.art,
        selected: tab.id === activeTab?.id}];
    });
    return {gm, resource: this.resource, party: forNav(categories[PARTY]), sections, activeTab,
      current: {...categoryDisplay(current), id: current.id, party: current.id === PARTY},
      tabs, pagination, pageSizes, showTabs: gm || tabs.length > (this.resource ? 1 : 0),
      faction: !this.resource && activeTab ? forView(activeTab) : null,
      entries: entries.map(entry => forView(entry, this.resource ? null : activeTab))};
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element.querySelector(".rr-layout");
    if (!root || context.loading) return;
    if (this.activeSlider && !root.contains(this.activeSlider)) {
      this.activeSlider = null;
      this.pendingRefresh = false;
    }
    for (const entry of root.querySelectorAll("[data-rr-style]")) {
      const style = JSON.parse(entry.dataset.rrStyle);
      applyAppearance(style, entry.querySelector(".rr-art"), entry.querySelector(".rr-entity-name"));
    }
    prepareArtwork(root);
    this.bindSearch(root);
    const perPage = root.querySelector('[name="pageSize"]');
    perPage?.addEventListener("change", async () => {
      perPage.disabled = true;
      try {
        await game.settings.set(ID, PAGE_SIZE_SETTINGS[this.kind], Number(perPage.value));
      } catch (error) {
        perPage.value = this.pageSize();
        report(error);
      } finally {
        perPage.disabled = false;
      }
    });
    if (context.gm) {
      this.bindDragging(root);
      this.bindSliders(root);
      if (this.sliderFocus) root.querySelector(`.rr-slider[data-id="${CSS.escape(this.sliderFocus)}"]`)?.focus({preventScroll: true});
    }
    this.sliderFocus = null;
  }

  async selectCategory(target) {
    const category = getState()?.[this.kind][target.dataset.id];
    if (!canObserve(category) || category.id === this.categoryId) return;
    this.categoryId = category.id;
    this.resetScroll();
    await this.render();
  }

  async selectTab(target) {
    const state = getState();
    const category = state?.[this.kind][this.categoryId];
    if (!canObserve(category) || !this.tabsFor(category).some(tab => tab.id === target.dataset.id
      && (this.resource || canSeeReputation(state, tab)))) return;
    this.tabSelections.set(category.id, target.dataset.id);
    this.resetScroll();
    await this.render();
  }

  async selectPage(target) {
    const page = Number(target.dataset.page);
    if (!Number.isInteger(page) || page < 1) return;
    const {categoryId, tabId} = this.reference(target);
    if (!tabId) return;
    this.pageSelections.set(pageKey(categoryId, tabId), page);
    this.resetScroll();
    await this.render();
    const nav = this.element.querySelector(".rr-pagination");
    const arrow = target.dataset.pageDirection;
    const focus = arrow ? nav?.querySelector(`[data-page-direction="${arrow}"]:enabled`) : null;
    (focus ?? nav?.querySelector('[aria-current="page"]'))?.focus({preventScroll: true});
  }

  bindSearch(root) {
    const query = root.querySelector(".rr-search input");
    const empty = root.querySelector(".rr-search-empty");
    const rows = [...root.querySelectorAll(".rr-entries > .rr-entry-row")].map(row => {
      const text = [...row.querySelectorAll(".rr-entity-name, .rr-short-description")].map(part => part.textContent).join(" ");
      return {row, text: searchText(text)};
    });
    const filter = () => {
      const terms = searchText(query.value).split(/\s+/);
      let anyVisible = false;
      for (const {row, text} of rows) {
        row.hidden = !terms.every(term => text.includes(term));
        anyVisible ||= !row.hidden;
      }
      empty.hidden = anyVisible || !rows.length;
    };
    query.value = this.searchQuery;
    query.addEventListener("input", () => {
      this.searchQuery = query.value;
      filter();
    });
    filter();
    if (this.restoreSearchFocus) {
      this.restoreSearchFocus = false;
      query.focus({preventScroll: true});
    }
  }

  async showLastPage(categoryId, tabId) {
    if (this.categoryId !== categoryId || this.selectedTab(getState()[this.kind][categoryId])?.id !== tabId) return;
    this.pageSelections.set(pageKey(categoryId, tabId), Number.MAX_SAFE_INTEGER);
    this.resetScroll();
    await this.render();
  }

  resetScroll() {
    const pane = this.element.querySelector(".rr-main");
    if (pane) pane.scrollTop = 0;
  }

  async exportTrackers() { await exportTrackers(this.kind); }

  async importTrackers() { await importTrackers(); }

  async addCategory() {
    if (!game.user.isGM || !this.resource) return;
    const fields = await editCategory(category());
    if (!fields?.name) return;
    const id = makeId();
    await changeState(state => {
      state.resources[id] = category({id, ...fields, tabs: [tab(t("Resources"))]});
      const group = Object.values(state.groups).find(group => group.children.includes(this.categoryId));
      if (group && group.id !== PC_GROUP) group.children.push(id);
      else state.order.push({category: id});
    });
    this.categoryId = id;
    this.resetScroll();
    await this.render();
  }

  async editPartyIcon() {
    if (!game.user.isGM || this.categoryId !== PARTY) return;
    const party = getState()[this.kind][PARTY];
    await pickImage(categoryDisplay(party).icon, path => {
      changeState(state => { state[this.kind][PARTY].icon = path; }).catch(report);
    });
  }

  async editCategory() {
    if (!game.user.isGM || this.categoryId === PARTY) return;
    const entry = getState()[this.kind][this.categoryId];
    const fields = await editCategory(entry);
    if (!fields || (!entry.actorId && !fields.name)) return;
    await changeState(state => {
      const current = state[this.kind][entry.id];
      if (current) Object.assign(current, fields);
    });
  }

  async deleteCategory() {
    if (!game.user.isGM || !this.resource || this.categoryId === PARTY) return;
    const current = getState().resources[this.categoryId];
    if (await confirm(t("DeleteCategory"), t("DeleteCategoryQuestion", {name: categoryDisplay(current).name}))) {
      await changeState(state => removeResourceCategory(state, current.id));
    }
  }

  async addGroup() {
    if (!game.user.isGM || !this.resource) return;
    const name = await editName(t("NewSupercategory"));
    if (!name) return;
    await changeState(state => {
      const id = makeId();
      state.groups[id] = {id, name, children: []};
      state.order.push({group: id});
    });
  }

  async editGroup(target) {
    if (!game.user.isGM || !this.resource) return;
    const id = target.dataset.id;
    const name = await editName(t("RenameSupercategory"), getState().groups[id]?.name);
    if (name) await changeState(state => { if (state.groups[id]) state.groups[id].name = name; });
  }

  async deleteGroup(target) {
    if (!game.user.isGM || !this.resource) return;
    const id = target.dataset.id;
    const group = getState().groups[id];
    if (!group) return;
    const option = await chooseGroupRemoval(group.name);
    if (option === "keep" || option === "remove") await changeState(state => removeGroup(state, id, option === "remove"));
  }

  async addTab() {
    if (!game.user.isGM) return;
    const categoryId = this.categoryId;
    let next;
    let cover;
    if (this.resource) {
      const name = await editName(t("NewResourceCategory"));
      if (!name) return;
      next = tab(name);
    } else {
      next = entity("faction");
      const state = getState();
      const fields = await editEntity(next, state.dispositions, {factions: state.reputation[categoryId]?.factions});
      if (!fields) return;
      ({cover} = fields);
      const {cover: _cover, ...values} = fields;
      Object.assign(next, values);
    }
    this.tabSelections.set(categoryId, next.id);
    await changeState(state => {
      this.tabsFor(state[this.kind][categoryId]).push(next);
      if (cover) changeReputationCover(state, next, null, cover);
    });
    this.resetScroll();
  }

  async editTab(target) {
    if (!game.user.isGM) return;
    const categoryId = this.categoryId;
    const id = target.dataset.id;
    const name = await editName(t("RenameTab"), getState()[this.kind][categoryId]?.tabs.find(tab => tab.id === id)?.name);
    if (name) await changeState(state => {
      const tab = state[this.kind][categoryId]?.tabs.find(tab => tab.id === id);
      if (tab) tab.name = name;
    });
  }

  async deleteTab(target) {
    if (!game.user.isGM) return;
    const categoryId = this.categoryId;
    const id = target.dataset.id;
    const tab = getState()[this.kind][categoryId]?.tabs.find(tab => tab.id === id);
    if (tab && await confirm(t("DeleteTab"), t("DeleteTabQuestion", {name: tab.name}))) {
      await changeState(state => {
        const current = state[this.kind][categoryId];
        if (current) current.tabs = current.tabs.filter(tab => tab.id !== id);
      });
    }
  }

  reference(target) {
    const categoryId = this.categoryId;
    return {categoryId, tabId: this.selectedTab(getState()[this.kind][categoryId])?.id,
      factionId: target.closest("[data-faction]")?.dataset.faction, id: target.dataset.id};
  }

  lookup(state, {categoryId, tabId, factionId, id}) {
    return lookupEntry(state, this.kind, {categoryId, tabId, factionId, id});
  }

  async addEntry(target) {
    if (!game.user.isGM) return;
    const ref = this.reference(target);
    const state = getState();
    const {tab, faction} = this.lookup(state, ref);
    if (this.resource ? !tab : !faction) return;
    const item = faction ? makeMember(faction) : entity("resource");
    const fields = await editEntity(item, state.dispositions, {parentFaction: faction, cover: faction?.memberDefaults?.cover});
    let added = false;
    if (fields) await changeState(next => {
      const destination = this.lookup(next, ref);
      if (!destination.list) return;
      const {linkedActor, cover, ...values} = fields;
      const member = {...item, ...values};
      if (destination.faction) {
        const faction = destination.faction;
        member.value = adjustedValue(member, faction.memberDefaults?.value ?? faction.value, faction);
      }
      if (destination.faction && linkedActor && !updateMemberActor(next, destination.faction, member, linkedActor)) {
        return ui.notifications.warn(t("ThatActorIsAlreadyLinkedToAMemberOf"));
      }
      destination.list.push(member);
      added = true;
      if (destination.faction && cover) changeReputationCover(next, destination.faction, member, cover, {local: ref.categoryId !== PARTY});
    });
    if (added) await this.showLastPage(ref.categoryId, ref.tabId);
  }

  async configureMembers(target) {
    if (!game.user.isGM || this.resource) return;
    const ref = this.reference(target);
    const state = getState();
    const {faction} = this.lookup(state, ref);
    if (!faction) return;
    const result = await editEntity(makeMember(faction), state.dispositions, {
      parentFaction: faction, cover: faction.memberDefaults?.cover, defaults: true
    });
    if (!result) return;
    const {applyAll, cover, value, ...settings} = result;
    await changeState(next => {
      const {faction} = this.lookup(next, ref);
      if (!faction) return;
      faction.memberDefaults = {...settings, cover, value};
      if (applyAll) for (const member of faction.members) {
        Object.assign(member, structuredClone(settings));
        if (value !== null) member.value = adjustedValue(member, value, faction);
        changeReputationCover(next, faction, member, cover, {local: ref.categoryId !== PARTY});
      }
    });
  }

  async editEntry(target) {
    if (!game.user.isGM) return;
    const ref = this.reference(target);
    const state = getState();
    const {entry, category, faction} = this.lookup(state, ref);
    if (!entry) return;
    const cover = this.resource ? {} : ref.categoryId === PARTY ? reputationCover(state, faction || entry, faction && entry)
      : entry.reputationVisibility;
    const fields = await editEntity(entry, state.dispositions, {factions: category.factions, parentFaction: faction,
      actorId: linkedActorId(state, faction, entry), cover});
    if (fields) await promptRelationships(await changeState(next => {
      const {entry: current, faction} = this.lookup(next, ref);
      if (!current) return;
      const {linkedActor, cover, ...values} = fields;
      if (faction && !updateMemberActor(next, faction, current, linkedActor)) {
        return ui.notifications.warn(t("ThatActorIsAlreadyLinkedToAMemberOf"));
      }
      const value = values.value === entry.value ? adjustedValue({...current, ...values}, current.value, faction) : values.value;
      Object.assign(current, values, {value});
      if (cover) changeReputationCover(next, faction || current, faction && current, cover, {local: ref.categoryId !== PARTY});
    }));
  }

  async deleteEntry(target) {
    if (!game.user.isGM) return;
    const ref = this.reference(target);
    const state = getState();
    const {entry} = this.lookup(state, ref);
    if (!entry) return;
    const players = ref.categoryId === PARTY && entry.type !== "faction" ? playerDestinations(state) : [];
    const recipients = players.length ? await chooseEntryRemoval(entry, players)
      : await confirm(t(ENTITY_TITLES[entry.type].remove), t("DeleteEntryQuestion", {name: entry.name})) ? [] : null;
    if (!recipients) return;
    await changeState(state => {
      const {entry, list} = this.lookup(state, ref);
      if (!entry) return;
      list.splice(list.indexOf(entry), 1);
      if (recipients.length) removePartyCopies(state, this.kind, entry, recipients);
    });
  }

  async copyEntry(target) {
    if (!game.user.isGM) return;
    const ref = this.reference(target);
    const state = getState();
    const {entry} = this.lookup(state, ref);
    if (!entry) return;
    const categories = Object.values(state[this.kind]).map(category => ({
      id: category.id, name: categoryDisplay(category).name, current: category.id === ref.categoryId
    }));
    const destinations = await copyDestination(entry, categories);
    if (!destinations.length) return;
    let copied = 0;
    await changeState(draft => {
      const source = this.lookup(draft, ref);
      if (!source.entry) return;
      for (const categoryId of destinations) {
        const category = draft[this.kind][categoryId];
        if (!category) continue;
        if (categoryId === ref.categoryId) {
          const copy = copyEntity(source.entry, {independent: true});
          copy.name = uniqueName(source.entry.name, source.list);
          const local = categoryId !== PARTY;
          if (copy.type === "faction") {
            changeReputationCover(draft, copy, null, reputationCover(draft, source.entry), {local});
            for (const [index, member] of copy.members.entries()) {
              changeReputationCover(draft, copy, member, reputationCover(draft, source.entry, source.entry.members[index]), {local});
            }
          } else if (source.faction) {
            changeReputationCover(draft, source.faction, copy, reputationCover(draft, source.faction, source.entry), {local});
          }
          source.list.push(copy);
          copied++;
          continue;
        }
        let list = category.factions;
        if (this.resource || source.faction) {
          const resource = this.resource;
          const parent = resource ? source.tab : source.faction;
          const options = resource ? category.tabs : category.factions;
          let next = correspondingEntry(options, parent);
          if (!next) {
            next = resource ? {...tab(parent.name), originId: parent.originId ?? parent.id} : copyEntity(parent, {members: false});
            options.push(next);
          }
          list = resource ? next?.entries : next?.members;
        }
        if (!list) continue;
        list.push(copyEntity(source.entry));
        copied++;
      }
    });
    if (copied) ui.notifications.info(t(copied === 1 ? "CopiedOne" : "CopiedMany", {name: entry.name, count: copied}));
  }

  async synchronise(target) {
    if (!game.user.isGM || this.categoryId !== PARTY) return;
    const ref = this.reference(target);
    const state = getState();
    const {entry} = this.lookup(state, ref);
    if (!entry) return;
    const players = playerDestinations(state);
    if (!players.length) return ui.notifications.info(t("ThereAreNoPlayerCharactersToSynchronise"));
    const selected = await synchroniseOptions(entry, players);
    if (!selected?.players.length || !(selected.fields.length || selected.appearance.length)) return;
    let count = 0;
    await changeState(state => {
      const {entry, tab: sourceTab, faction} = this.lookup(state, ref);
      if (entry) count = synchronisePartyEntry(state, this.kind, {entry, sourceTab, faction, ...selected});
    }, {activity: {type: "sync"}});
    if (count) ui.notifications.info(t("SynchronisedFromParty", {name: entry.name}));
  }

  async showDetails(template, title, context, width = 490) {
    const content = document.createElement("div");
    content.innerHTML = await foundry.applications.handlebars.renderTemplate(`modules/${ID}/templates/${template}.hbs`, context);
    return DialogV2.wait({classes: ["rr-dialog", "rr-details-dialog"], position: {width}, window: {title}, content,
      buttons: [{action: "close", label: t("Close"), icon: "fa-solid fa-xmark", default: true}],
      render: (_event, dialog) => {
        prepareArtwork(dialog.element);
        bindInventoryLinks(dialog.element, context.inventory?.sources);
      }});
  }

  async describe(target, event) {
    const row = target.closest("[data-rr-style]");
    if (event.detail && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      row?.animate([{filter: "brightness(.89)"}, {filter: "brightness(1)"}], {duration: 170});
    }
    const state = getState();
    const {entry, faction, category} = this.lookup(state, this.reference(target));
    if (!entry) return;
    const cover = !this.resource ? coverFor(state, faction || entry, faction && entry) : {};
    const inventory = entry.link && isSwade() ? inventoryFor(entry, await inventoryReader(), getInventoryTotals(), true) : null;
    if (inventory?.sources) {
      const format = new Intl.NumberFormat(game.i18n.lang, {maximumFractionDigits: 12});
      for (const source of inventory.sources) source.contributionLabel = format.format(source.contribution);
    }
    const meter = this.resource ? counter(entry, inventory?.value) : reputationCounter(entry, faction || entry, state.dispositions);
    const dispositionConsequence = cover.description ? "" : entry.reputationConsequences?.[meter.dispositionKey];
    const description = cover.description ? "" : await foundry.applications.ux.TextEditor.implementation.enrichHTML(cleanDescription(entry.description), {secrets: game.user.isGM});
    const describeFactions = factions => factions.filter(other => canSeeReputation(state, other))
      .map(other => {
        const otherCover = coverFor(state, other);
        return {name: displayName(other, otherCover), icon: other.icon, backdrop: backdropFor(other), disguiseArt: otherCover.art};
      });
    const relations = entry.type === "faction" ? factionRelations(category.factions, entry) : null;
    const name = displayName(entry, cover);
    return this.showDetails("details", name, {
      entry: {icon: entry.icon, portrait: entry.portrait, backdrop: backdropFor(entry), disguiseArt: cover.art,
        transparentArt: entry.type !== "member" && entry.backdrop === "transparent",
        shortDescription: cover.description ? "" : entry.shortDescription},
      meter, inventory, description, dispositionConsequence,
      allies: relations && describeFactions(relations.allies), enemies: relations && describeFactions(relations.enemies)
    }, 540);
  }

  async stage(target) {
    const state = getState();
    const {entry} = this.lookup(state, this.reference(target));
    if (entry?.type !== "resource") return;
    const inventory = isLinked(entry) ? inventoryFor(entry, await inventoryReader(), getInventoryTotals()) : null;
    const stage = counter(entry, inventory?.value).ticks?.find(stage => !stage.tail && stage.value === Number(target.dataset.threshold));
    if (stage) {
      if (target.matches(".rr-milestone-tick") && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        target.animate([{filter: "brightness(.65)"}, {filter: "brightness(1)"}], {duration: 150});
      }
      return this.showDetails("stage", stage.name, stage, 380);
    }
  }

  async dispositionChart(target) {
    const state = getState();
    const {entry, faction} = this.lookup(state, this.reference(target));
    if (!entry || entry.type === "resource") return;
    const cover = coverFor(state, faction || entry, faction && entry);
    const meter = reputationCounter(entry, faction || entry, state.dispositions);
    const stages = dispositionChartStages(meter, cover.description ? null : entry.reputationConsequences);
    return this.showDetails("disposition-chart", t("NamedDispositions", {name: displayName(entry, cover)}), {stages, meter}, 530);
  }

  async history(target) {
    const ref = this.reference(target);
    const state = getState();
    const {entry, faction} = this.lookup(state, ref);
    if (entry) return openHistory(this.kind, ref, displayName(entry, this.resource ? {} : coverFor(state, faction || entry, faction && entry)));
  }

  async writeValue(ref, change, activity) {
    const prompts = await changeState(state => {
      const {entry, faction} = this.lookup(state, ref);
      if (!entry || isLinked(entry)) return;
      entry.value = adjustedValue(entry, change(entry.value, entry), faction);
    }, {activity});
    await promptRelationships(prompts);
  }

  async adjust(target, event) {
    if (!game.user.isGM) return;
    await this.writeValue(this.reference(target), value => number(value) + Number(target.dataset.delta) * increment(event));
  }

  async setValue(target) {
    if (!game.user.isGM) return;
    const ref = this.reference(target);
    const {entry} = this.lookup(getState(), ref);
    if (!entry) return;
    const result = await form("value", entry.name, {label: this.resource ? t("CurrentValue") : t("ReputationScore"),
      value: entry.value}, {width: 410});
    if (result && Number.isFinite(Number(result.value))) {
      await this.writeValue(ref, () => Number(result.value), {reason: result.reason.trim(), shared: !!result.shared});
    }
  }

  bindSliders(root) {
    for (const slider of root.querySelectorAll(".rr-slider")) {
      const ref = this.reference(slider);
      const row = slider.closest("[data-rr-style]");
      const rail = slider.closest(".rr-meter");
      const read = () => {
        const state = getState();
        return {...this.lookup(state, ref), dispositions: state.dispositions};
      };
      const displayMeter = (value, entry, faction, dispositions) =>
        this.resource ? counter(entry, value) : reputationCounter({...entry, value}, faction || entry, dispositions);
      const preview = (value, entry, faction, dispositions) =>
        previewMeter(row, slider, displayMeter(value, entry, faction, dispositions), value);
      slider.addEventListener("pointerdown", () => { this.activeSlider = slider; });
      const finish = () => {
        if (this.activeSlider !== slider) return;
        this.activeSlider = null;
        if (this.pendingRefresh) {
          this.pendingRefresh = false;
          this.refresh();
        }
      };
      const release = () => requestAnimationFrame(finish);
      slider.addEventListener("pointerup", release);
      slider.addEventListener("pointercancel", release);
      slider.addEventListener("lostpointercapture", release);
      const slideValue = (entry, faction) => {
        const fraction = slider.valueAsNumber / 1000;
        if (entry.mode === "milestones") {
          const width = slider.getBoundingClientRect().width - rail.querySelector(".rr-slider-handle").offsetWidth;
          let limit = 6;
          let snapped;
          for (const tick of rail.querySelectorAll(".rr-milestone-tick")) {
            const distance = Math.abs(Number(tick.dataset.position) / 100 - fraction) * width;
            if (distance > limit) continue;
            limit = distance;
            snapped = Number(tick.dataset.threshold);
          }
          if (snapped !== undefined) return snapped;
        }
        return valueFromSlider(entry, fraction, faction);
      };
      slider.addEventListener("input", () => {
        const {entry, faction, dispositions} = read();
        if (entry) preview(slideValue(entry, faction), entry, faction, dispositions);
      });
      slider.addEventListener("change", () => {
        const {entry, faction, dispositions} = read();
        if (entry) {
          const value = slideValue(entry, faction);
          const meter = displayMeter(value, entry, faction, dispositions);
          slider.value = meter.slider;
          void this.writeValue(ref, () => value).catch(report);
        }
      });
      slider.addEventListener("keydown", event => {
        const direction = arrowDirection(event.key);
        if (!direction) return;
        event.preventDefault();
        void this.writeValue(ref, (value, entry) => {
          const next = value + direction * increment(event);
          if (!this.resource || entry.mode === "balance") return next;
          return Math.min(Math.max(next, 0), entry.target);
        }).catch(report);
      });
    }
  }

  bindDragging(root) {
    let active;
    let highlighted;
    const clear = () => {
      if (highlighted) delete highlighted.dataset.rrDropPosition;
      highlighted = null;
    };
    root.addEventListener("dragstart", event => {
      const handle = event.target.closest("[data-rr-drag]");
      if (!handle) return;
      active = {id: handle.dataset.id, kind: handle.dataset.rrDrag, faction: handle.dataset.faction};
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(DRAG, JSON.stringify(active));
      event.dataTransfer.setData("text/plain", handle.dataset.id);
    });
    root.addEventListener("dragend", () => { clear(); active = null; });

    const dropTarget = event => {
      const target = event.target.closest("[data-rr-drop]");
      if (!target || !active) return null;
      const kind = target.dataset.rrDrop;
      if (active.kind === "group" && !["group", "category", "sidebar"].includes(kind)) return null;
      if (active.kind === "category" && !["group", "category", "sidebar"].includes(kind)) return null;
      if (active.kind === "entry" && kind !== "entry") return null;
      if (active.kind === "member" && (kind !== "member" || active.faction !== target.dataset.faction)) return null;
      if (active.kind === "faction" && kind !== "faction") return null;
      return target;
    };
    const position = (event, target) => {
      if (target.dataset.pageDirection) return target.dataset.pageDirection === "previous" ? "before" : "after";
      const rect = target.getBoundingClientRect();
      const group = target.dataset.rrDrop === "group" && active.kind === "category";
      const horizontal = target.dataset.rrDrop === "faction";
      const portion = horizontal ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height;
      if (group && portion > 0.24 && portion < 0.77) return "inside";
      return portion < 0.5 ? "before" : "after";
    };

    root.addEventListener("dragover", event => {
      const target = dropTarget(event);
      clear();
      if (target && target.dataset.id !== active.id) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        target.dataset.rrDropPosition = position(event, target);
        highlighted = target;
      } else if (!active && event.dataTransfer.types.includes("text/plain")
        && event.target.closest(this.resource ? ".rr-sidebar" : "[data-rr-member-faction]")) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }
    });
    root.addEventListener("dragleave", event => {
      if (!highlighted?.contains(event.relatedTarget)) clear();
    });
    root.addEventListener("drop", event => {
      const target = dropTarget(event);
      clear();
      if (target) {
        event.preventDefault();
        const from = active;
        const place = position(event, target);
        active = null;
        const to = {id: target.dataset.id, kind: target.dataset.rrDrop};
        if (from.kind === "category" || from.kind === "group") {
          void changeState(state => moveSide(state, from, to, place)).catch(report);
        } else {
          const ref = this.reference(target);
          void changeState(state => {
            const {list} = this.lookup(state, ref);
            if (list) reorder(list, from.id, to.id, place === "after");
          }).then(() => {
            if (target.dataset.pageDirection && this.categoryId === ref.categoryId
              && this.selectedTab(getState()[this.kind][ref.categoryId])?.id === ref.tabId) return this.selectPage(target);
          }).catch(report);
        }
      } else if (!active && this.resource && event.target.closest(".rr-sidebar")) {
        event.preventDefault();
        void this.dropActor(event).catch(report);
      } else if (!active && !this.resource && event.target.closest("[data-rr-member-faction]")) {
        event.preventDefault();
        void this.dropMember(event).catch(report);
      }
    });
  }

  async dropActor(event) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (data.type !== "Actor") return;
    const actor = await CONFIG.Actor.documentClass.fromDropData(data);
    if (!isPC(actor)) {
      ui.notifications.warn(t("DropAWorldPlayerCharacterToCreateACategory"));
      return;
    }
    await changeState(state => { this.categoryId = ensureResourcePC(state, actor, {explicit: true}); });
    await this.render();
  }

  async dropMember(event) {
    if (!game.user.isGM) return;
    const categoryId = this.categoryId;
    const factionId = event.target.closest("[data-rr-member-faction]").dataset.rrMemberFaction;
    const actor = await linkedActorFromDrop(event);
    if (!actor) {
      ui.notifications.warn(t("DropAnNPCOrPCFromTheWorldActor"));
      return;
    }
    let added = false;
    await changeState(state => {
      const {faction} = this.lookup(state, {categoryId, factionId});
      if (!faction) return;
      const member = makeMember(faction, {name: actor.name});
      if (actor.img) member.icon = actor.img;
      if (!updateMemberActor(state, faction, member, actor.id)) {
        return ui.notifications.info(t("ActorAlreadyLinked", {name: actor.name}));
      }
      faction.members.push(member);
      added = true;
      if (faction.memberDefaults?.cover) changeReputationCover(state, faction, member, faction.memberDefaults.cover, {local: categoryId !== PARTY});
    });
    if (added) await this.showLastPage(categoryId, factionId);
  }
}
