// Provider for the World of Warcraft realm status.
//
// The WoW status page is a Statuspage, so the parsing lives in the shared
// Statuspage provider. What is specific to WoW is which component to watch:
// the page tracks one component, "Realm Status", and that single component is
// combined with the page's overall indicator.

import { statuspageProvider } from "./Statuspage.mjs";

export var wowProvider = statuspageProvider({
  id: "wow",
  name: "World of Warcraft",
  shortName: "WoW",
  siteUrl: "https://worldofwarcraft.statuspage.io/",
  baseUrl: "https://worldofwarcraft.statuspage.io",
  componentNames: ["Realm Status"],
  group: "World of Warcraft",
});

export default wowProvider;
