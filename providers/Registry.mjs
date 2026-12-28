// The provider registry.
//
// One list, in the order the panel shows its tabs: ESO, then FFXIV, then WoW.
// The QML layer imports this module and reads `providers`; nothing else needs
// to know which files exist.
//
// The list is filtered by the provider API version. A provider declares the
// version of the contract it was written against, and only the providers that
// speak the current one are admitted: a provider built for another version
// is skipped rather than handed to a UI that expects a different shape.

import { PROVIDER_API_VERSION } from "./Normalize.mjs";
import { esoProvider } from "./Eso.mjs";
import { ffxivProvider } from "./Ffxiv.mjs";
import { wowProvider } from "./Wow.mjs";

// Every provider, in order. This is the raw list: it includes the providers
// that were rejected, so a test can look at what was offered and why it was
// not admitted.
export var allProviders = [esoProvider, ffxivProvider, wowProvider];

// Is this provider one the current UI can use?
//
// The checks are deliberately defensive. A provider is a plain object written
// by hand, so it can be wrong in ways that are not obvious from reading it:
// a missing id, an id that is not a string, a parse that is not a function.
// Any of those means the provider cannot be trusted to do its job, and a
// provider that cannot be trusted is skipped rather than crashing the panel.
//
// The version check is the point of the function: a provider whose
// `apiVersion` is not the current one is not admitted, whether it is older
// (it may not fill in fields the UI now expects) or newer (it may carry
// fields the UI does not know how to read).
export function isCompatible(provider) {
  if (!provider || typeof provider !== "object") return false;
  if (Array.isArray(provider)) return false;

  // The version first: a provider of the wrong version is not compatible
  // whatever else it says.
  if (provider.apiVersion !== PROVIDER_API_VERSION) return false;

  // The id must be a non-empty string: it is what `watchedGames` stores and
  // what `byId()` is asked for.
  if (typeof provider.id !== "string" || provider.id.length === 0) return false;

  // The parser must be a function: without one there is no reading at all.
  if (typeof provider.parse !== "function") return false;

  return true;
}

// The providers the UI may use, in order.
export var providers = [];
for (var i = 0; i < allProviders.length; i++) {
  if (isCompatible(allProviders[i])) providers.push(allProviders[i]);
}

// Look a provider up by id. Returns null for an unknown id rather than
// throwing, so a stale id in a setting cannot take the panel down. A provider
// that was not admitted is unknown here too: `byId()` only ever answers from
// the admitted list.
export function byId(id) {
  var wanted = String(id === undefined || id === null ? "" : id);
  for (var i = 0; i < providers.length; i++) {
    if (providers[i].id === wanted) return providers[i];
  }
  return null;
}

export { esoProvider, ffxivProvider, wowProvider };

export default providers;
