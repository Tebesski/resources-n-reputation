import {t} from "./i18n.mjs";
import {clamp, colour, DISPOSITIONS, maybeNumber, NATIVE_DISPOSITIONS, whole} from "./model.mjs";

export const STAGE_MODES = ["milestones", "levels"];
const format = new Intl.NumberFormat(undefined, {maximumFractionDigits: 12});
const display = value => format.format(value);
const signed = value => value > 0 ? `+${display(value)}` : display(value);
const targetOf = entry => Math.max(1, whole(entry.target));

export function trackStages(entry, mode) {
  const target = targetOf(entry);
  const stages = normaliseStages(entry[mode] ?? [], target);
  if (stages.length) return stages;
  const stops = [...new Set([0.25, 0.5, 0.75, 1].map(part => Math.max(1, whole(target * part))))];
  return stops.map((value, index) => ({value, name: mode === "levels" ? t("LevelNumber", {number: index + 1})
    : value === target ? t("Goal") : `${Math.round(value / target * 100)}%`}));
}

export function normaliseStages(stages, target) {
  const thresholds = new Map();
  for (const {value, name, consequence} of stages) {
    const threshold = maybeNumber(value);
    if (Number.isInteger(threshold) && threshold > 0 && threshold <= target) thresholds.set(threshold, {value: threshold, name: name?.trim() || display(threshold),
      consequence: consequence?.trim() || ""});
  }
  return [...thresholds.values()].sort((a, b) => a.value - b.value);
}

function reputationScale(stages) {
  const first = stages[0];
  const last = stages.at(-1);
  return {min: first.maximum ? first.value : null, max: last.maximum ? last.value : null, centered: true, span: 100};
}

export function reputationBounds(faction) {
  return reputationScale(dispositionStages(faction));
}

function scale(entry, faction = entry) {
  if (entry.type !== "resource") return reputationBounds(faction);
  if (entry.mode === "balance") return {min: entry.min ?? null, max: entry.max ?? null, centered: true};
  return {min: 0, max: targetOf(entry)};
}

function position(value, {min, max, centered, span: openSpan}) {
  if (!centered) return 100 * clamp(value / max, 0, 1);
  if (!value) return 50;
  const negative = value < 0;
  const bound = negative ? (min == null ? null : Math.abs(min)) : max;
  const span = openSpan ?? ((negative ? max : Math.abs(min ?? 0)) || 10);
  const magnitude = Math.abs(value);
  const ratio = bound == null ? magnitude / (magnitude + span) : bound > 0 ? magnitude / bound : 1;
  return 50 + Math.sign(value) * 50 * clamp(ratio, 0, 1);
}

export function valueFromSlider(entry, fraction, faction) {
  const {min, max, centered, span: openSpan} = scale(entry, faction);
  const part = clamp(fraction, 0, 1);
  if (!centered) return whole(max * part);
  if (part === 0 && min != null) return min;
  if (part === 1 && max != null) return max;
  const negative = part < 0.5;
  const bound = negative ? (min == null ? null : -min) : max;
  const span = openSpan ?? ((negative ? max : Math.abs(min ?? 0)) || 10);
  const distance = Math.abs(part * 2 - 1);
  const magnitude = bound == null ? span * distance / Math.max(0.002, 1 - distance) : bound * distance;
  const value = negative ? -magnitude : magnitude;
  return clamp(whole(value), min ?? -Infinity, max ?? Infinity);
}

export function adjustedValue(entry, value, faction = entry) {
  if (!Number.isFinite(value)) return entry.value;
  if (entry.type !== "resource") {
    const {min, max} = reputationBounds(faction);
    return clamp(whole(value), min ?? -Infinity, max ?? Infinity);
  }
  if (entry.mode === "balance") return clamp(whole(value), entry.min ?? -Infinity, entry.max ?? Infinity);
  return whole(value);
}

function meterGeometry(entry, value, bounds = scale(entry)) {
  const {min, max, centered} = bounds;
  const point = position(value, bounds);
  return {bar: true, centered, point, start: centered ? Math.min(point, 50) : 0, end: centered ? Math.max(point, 50) : point,
    openLeft: min == null, openRight: max == null,
    minLabel: min == null ? "−∞" : display(min), maxLabel: max == null ? "+∞" : display(max), slider: Math.round(point * 10)};
}

export function counter(entry, rawValue = entry.value) {
  const value = whole(rawValue);
  if (!entry.mode || entry.mode === "flat") return {label: display(value)};
  const geometry = meterGeometry(entry, value);
  if (entry.mode === "balance") return {...geometry, label: signed(value), showLimits: true};
  const target = targetOf(entry);
  const hasStages = STAGE_MODES.includes(entry.mode);
  const milestones = entry.mode === "milestones";
  const levels = entry.mode === "levels";
  const stages = hasStages ? trackStages(entry, entry.mode) : [];
  const points = stages.map(stage => ({...stage, position: 100 * stage.value / target, thresholdLabel: t(levels ? "LevelThreshold" : "MilestoneThreshold"),
    reached: value >= stage.value, title: t("NamedThreshold", {name: stage.name, value: display(stage.value)})}));
  const current = points.findLast(point => point.reached);
  const ticks = points.map((point, index) => ({...point, current: levels ? point === current : value === point.value,
    width: point.position - (points[index - 1]?.position ?? 0)}));
  if (levels && ticks.at(-1)?.position < 100) {
    ticks.push({position: 100, width: 100 - ticks.at(-1).position, value: target, reached: value >= target, tail: true});
  }
  return {...geometry, label: t("ProgressFraction", {value: display(value), goal: display(target)}), glow: !levels, milestones, levels, ticks,
    snappedMilestone: milestones && ticks.find(tick => tick.current),
    status: levels ? current?.name ?? t("BelowFirstLevel") : ""};
}

export function dispositionDefaults(key, settings) {
  const builtin = DISPOSITIONS.find(tier => tier.key === key);
  const neutral = DISPOSITIONS.find(tier => tier.native === "NEUTRAL");
  const preset = builtin && settings?.[key];
  return {name: preset?.name || (builtin ? t(builtin.nameKey) : ""), icon: preset?.icon || builtin?.icon || neutral.icon,
    colour: colour(preset?.colour, builtin?.colour ?? neutral.colour), min: builtin?.min ?? 0,
    native: builtin?.native ?? "NEUTRAL", standard: !!builtin?.standard};
}

export function dispositionStages(faction, settings) {
  const tiers = faction?.dispositions ?? {};
  const keys = new Set([...DISPOSITIONS.filter(tier => tier.standard).map(tier => tier.key), ...Object.keys(tiers)]);
  return [...keys].map(key => {
    const defaults = dispositionDefaults(key, settings);
    const custom = tiers[key];
    const value = key === "hostile" ? -100 : clamp(whole(custom?.min ?? defaults.min), -99, 100);
    return {key, value, name: custom?.name || defaults.name, maximum: custom?.maximum === true,
      flagName: custom?.name || settings?.[key]?.name || key,
      icon: custom?.icon || defaults.icon, colour: colour(custom?.colour, defaults.colour), transparent: custom?.transparent === true,
      native: Object.hasOwn(NATIVE_DISPOSITIONS, custom?.native) ? custom.native : defaults.native};
  }).sort((a, b) => a.value - b.value);
}

export function reputationCounter(entry, faction, settings) {
  const tiers = dispositionStages(faction, settings);
  const bounds = reputationScale(tiers);
  const value = clamp(whole(entry.value), bounds.min ?? -Infinity, bounds.max ?? Infinity);
  const stages = tiers.map(stage => ({...stage, position: position(stage.value, bounds), reached: value >= stage.value}));
  const tier = stages.findLast(stage => stage.reached) ?? stages[0];
  return {...meterGeometry(entry, value, bounds), label: signed(value), disposition: tier.name, dispositionKey: tier.key,
    maxLabel: bounds.max == null ? "+∞" : signed(bounds.max), dispositionColour: tier.colour,
    dispositionIcon: tier.icon, dispositionTransparent: tier.transparent, dispositions: stages};
}
