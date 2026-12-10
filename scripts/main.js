/**
 * CPR Item Piles Integration (Foundry v12, Cyberpunk RED Core 0.92.x, Item Piles 3.2.x)
 *
 * Why this is a module and not just "addSystemIntegration":
 *   Item Piles already ships a built-in "cyberpunk-red-core" integration. Item Piles caches that
 *   built-in data (SYSTEMS.DATA) while registering its settings in `init`, so a later
 *   game.itempiles.API.addSystemIntegration() call for the same system is not picked up.
 *   The supported way to change behaviour for an already-supported system is to write the
 *   Item Piles *settings*, which is what part 1 does (GM only, once per MODULE version).
 *
 * Parts:
 *   1. applySettings()      - writes the Item Piles world settings (filters, currency, decimals).
 *   2. installedMarker      - makes CPR's *computed* `system.isInstalled` visible to Item Piles' filters.
 *   3. createEmbeddedDocuments wrapper - only for calls made the way Item Piles makes them
 *                             ({keepId:true, keepEmbeddedIds:true}); resets CPR install/equip data on
 *                             the incoming copy and drops CPR's non-Document "stack reference" return
 *                             values that Item Piles cannot handle.
 * Nothing here touches CPR rules, other modules, or any data except the Item Piles settings.
 */

const MODULE_ID = "cpr-item-piles-integration";
const SETTINGS_VERSION = "1.0.0"; // bump to re-apply the settings below on the next GM load
const MARKER = "cprInstalled";    // transient key added to Item#toObject() output (never persisted)

/** Item Piles values for CPR 0.92.x. Every path was checked against the 0.92.4 source. */
export const CPR_SETTINGS = {
  // Item types that are never loot. netarch = NET architecture items. Skills/roles/injuries are character state.
  // `system.core` = core skills and core cyberware (the permanent body/neural hardware CPR adds to every character).
  // MARKER = item is currently installed in an actor / another item (see installedMarker below).
  ITEM_FILTERS: [
    { path: "type", filters: "role, skill, criticalInjury, netarch" },
    { path: "system.core", filters: "true" },
    { path: MARKER, filters: "true" }
  ],
  // Single currency: eurobucks. CPR stores it as an INTEGER field on character and container actors only.
  CURRENCIES: [
    {
      type: "attribute",
      name: "CPR.characterSheet.rightPane.eurobucks.eurobucks",
      img: "icons/svg/coins.svg",
      abbreviation: "{#}eb",
      data: { path: "system.wealth.value" },
      primary: true,
      exchangeRate: 1
    }
  ],
  // 1 => zero decimals. The built-in 0.01 produces cents that CPR's integer wealth field then rounds.
  CURRENCY_DECIMAL_DIGITS: 1
};

/* ------------------------------------------------------------------ part 1: settings */

export async function applySettings({ force = false } = {}) {
  if (!game.user.isGM) return false;
  const API = game.itempiles?.API;
  if (!API) return false;
  const applied = game.settings.get(MODULE_ID, "appliedVersion");
  if (!force && applied === SETTINGS_VERSION) return false;

  await API.setItemFilters(foundry.utils.deepClone(CPR_SETTINGS.ITEM_FILTERS));
  await API.setCurrencies(foundry.utils.deepClone(CPR_SETTINGS.CURRENCIES));
  await API.setCurrencyDecimalDigits(CPR_SETTINGS.CURRENCY_DECIMAL_DIGITS);
  await game.settings.set(MODULE_ID, "appliedVersion", SETTINGS_VERSION);
  ui.notifications.info("CPR Item Piles Integration: Item Piles settings updated for Cyberpunk RED.");
  return true;
}

/* ------------------------------------------------------------------ part 2: installed marker */

/**
 * CPR 0.92 computes `system.isInstalled` (a getter on the data model), so it is not part of
 * `item.toObject()`. Item Piles filters on `item.toObject()`, so the old built-in filter
 * `system.isInstalled = true` never matches. We add a transient top-level key for actor-owned
 * items that are installed. Foundry's data cleaning removes unknown top-level keys when the
 * copy is created, so the marker is never saved.
 */
export function wrapToObject(proto) {
  if (!proto || proto.__cprIpToObject) return false;
  const original = proto.toObject;
  proto.toObject = function cprIpToObject(...args) {
    const data = original.apply(this, args);
    try {
      if (data && this.parent?.documentName === "Actor" && this.system?.isInstalled === true) {
        data[MARKER] = true;
      }
    } catch (err) { /* never break toObject */ }
    return data;
  };
  proto.__cprIpToObject = original;
  return true;
}

/* ------------------------------------------------------------------ part 3: transfer clean-up */

const isItemPilesCall = (ctx) => !!ctx && ctx.keepId === true && ctx.keepEmbeddedIds === true;

/** Reset CPR install/equip state on an incoming (plain-object) item copy. */
export function sanitizeIncoming(itemData) {
  const s = itemData?.system;
  if (!s || typeof s !== "object") return itemData;
  // Installed children are separate actor items that stay behind on the source (CPR uninstalls
  // them when the parent leaves). Carrying their ids over leaves dangling references on the new owner.
  if (s.installedItems && typeof s.installedItems === "object") {
    if (Array.isArray(s.installedItems.list)) s.installedItems.list = [];
    if ("usedSlots" in s.installedItems) s.installedItems.usedSlots = 0;
  }
  // The new owner has not equipped it. CPR: owned | carried | equipped
  if (typeof s.equipped === "string") s.equipped = "owned";
  if (itemData.type === "program" && "isRezzed" in s) s.isRezzed = false;
  return itemData;
}

export function wrapCreateEmbedded(proto) {
  if (!proto || proto.__cprIpCreate) return false;
  const original = proto.createEmbeddedDocuments;
  proto.createEmbeddedDocuments = async function cprIpCreate(embeddedName, data, context) {
    const fromItemPiles = embeddedName === "Item" && isItemPilesCall(context) && Array.isArray(data);
    if (fromItemPiles) data = data.map((d) => sanitizeIncoming(foundry.utils.deepClone(d)));
    const result = await original.call(this, embeddedName, data, context);
    if (fromItemPiles && Array.isArray(result)) {
      // CPR appends `{id, system:{}}` placeholders for items it auto-stacked. Item Piles calls .toObject() on every entry.
      return result.filter((r) => typeof r?.toObject === "function");
    }
    return result;
  };
  proto.__cprIpCreate = original;
  return true;
}

/* ------------------------------------------------------------------ wiring */

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "appliedVersion", { scope: "world", config: false, type: String, default: "" });
});

Hooks.once("ready", () => {
  if (game.system.id !== "cyberpunk-red-core") return;
  if (!game.modules.get("item-piles")?.active) return;

  const itemProto = CONFIG.Item.documentClass.prototype;           // CPRItem.prototype (via CPR's factory proxy)
  const actorProto = CONFIG.Actor.documentClass.prototype;         // CPRActor.prototype: character, mook, demon, blackIce
  let containerProto = null; // CPRContainerActor does not extend CPRActor, so find its prototype separately
  try {
    containerProto = (game.actors.find((a) => a.type === "container")
      ?? new CONFIG.Actor.documentClass({ name: "cpr-ip-probe", type: "container" })).constructor.prototype;
  } catch (err) {
    console.warn(`${MODULE_ID} | could not locate the container actor class`, err);
  }

  wrapToObject(itemProto);
  wrapCreateEmbedded(actorProto);
  wrapCreateEmbedded(containerProto);

  const module = game.modules.get(MODULE_ID);
  module.api = { applySettings, CPR_SETTINGS, sanitizeIncoming };

  // Item Piles reads its settings after this; GM writes them once.
  setTimeout(() => applySettings(), 1500);
  console.log(`${MODULE_ID} | ready`);
});
