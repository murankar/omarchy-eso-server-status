// The provider registry.
//
// One list, in the order the panel shows its tabs: ESO, then FFXIV, then WoW.
// The QML layer imports this module and reads `providers`; nothing else needs
// to know which files exist.

import { esoProvider } from "./Eso.mjs";
import { ffxivProvider } from "./Ffxiv.mjs";
import { wowProvider } from "./Wow.mjs";

export var providers = [esoProvider, ffxivProvider, wowProvider];

// Look a provider up by id. Returns null for an unknown id rather than
// throwing, so a stale id in a setting cannot take the panel down.
export function byId(id) {
  var wanted = String(id === undefined || id === null ? "" : id);
  for (var i = 0; i < providers.length; i++) {
    if (providers[i].id === wanted) return providers[i];
  }
  return null;
}

export { esoProvider, ffxivProvider, wowProvider };

export default providers;
