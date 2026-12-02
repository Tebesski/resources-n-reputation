import {t} from "./i18n.mjs";
import {ID} from "./model.mjs";

let templates;

export function loadMeterTemplates() {
  const path = `modules/${ID}/templates`;
  templates ??= foundry.applications.handlebars.loadTemplates({
    rrValue: `${path}/meter-value.hbs`,
    rrRail: `${path}/meter-rail.hbs`,
    rrDispositionIcon: `${path}/meter-disposition.hbs`
  });
  return templates;
}

export const increment = event => event.shiftKey ? 10 : event.ctrlKey ? 5 : 1;
export const arrowDirection = key => ({ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1})[key];

export function previewMeter(row, slider, meter, value) {
  const rail = slider.closest(".rr-meter");
  rail.style.setProperty("--rr-start", `${meter.start}%`);
  rail.style.setProperty("--rr-end", `${meter.end}%`);
  rail.style.setProperty("--rr-slider-value", meter.slider);
  if (meter.snappedMilestone) rail.style.setProperty("--rr-snap-fraction", meter.snappedMilestone.position / 100);
  else rail.style.removeProperty("--rr-snap-fraction");
  row.querySelector(".rr-value").textContent = meter.label;
  slider.setAttribute("aria-valuetext", [meter.label, meter.status, meter.disposition].filter(Boolean).join(", "));
  const current = meter.levels && meter.ticks.find(tick => tick.current);
  for (const tick of row.querySelectorAll("[data-threshold]")) {
    const threshold = Number(tick.dataset.threshold);
    tick.classList.toggle("rr-reached", value >= threshold);
    if (meter.levels) tick.classList.toggle("rr-level-current", current?.value === threshold && !tick.classList.contains("rr-level-tail"));
  }
  const status = row.querySelector(".rr-meter-status");
  if (status) status.textContent = meter.status;
  const icon = row.querySelector(".rr-disposition-icon");
  if (icon) {
    icon.style.setProperty("--rr-disposition-colour", meter.dispositionColour);
    icon.classList.toggle("rr-disposition-transparent", meter.dispositionTransparent);
    icon.dataset.tooltip = meter.disposition;
    icon.setAttribute("aria-label", t("NamedDispositionChart", {entry: meter.disposition}));
    icon.querySelector("img").src = meter.dispositionIcon;
    const label = row.querySelector(".rr-disposition-label");
    if (label) label.textContent = meter.disposition;
  }
}

export function dispositionChartStages(meter, consequences) {
  return meter.dispositions.map(stage => ({...stage, current: stage.key === meter.dispositionKey,
    start: Math.min(50, stage.position), end: Math.max(50, stage.position), consequence: consequences?.[stage.key]}));
}
