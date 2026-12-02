export const ID = "resources-n-reputation";
export const localeKey = key => `${ID}.${key}`;

export function t(key, data) {
  const path = localeKey(key);
  return data ? game.i18n.format(path, data) : game.i18n.localize(path);
}
