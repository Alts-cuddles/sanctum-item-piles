# CPR Item Piles Integration 1.0.0
For Foundry v12, Cyberpunk RED Core 0.92.x, Item Piles 3.2.33 (last Item Piles release that supports v12).
Local only (no repo). Install: unzip to `Data/modules/cpr-item-piles-integration/`, enable it next to Item Piles, libWrapper and socketlib. The GM's client writes the settings on first load.

## What it does
1. Writes Item Piles settings (GM, once; re-run with `game.modules.get("cpr-item-piles-integration").api.applySettings({force:true})`):
   | Setting | Value | Why |
   |---|---|---|
   | Item filters, `type` | `role, skill, criticalInjury, netarch` | character state / NET architectures are not loot |
   | Item filters, `system.core` | `true` | core skills and core cyberware |
   | Item filters, `cprInstalled` | `true` | installed items (see part 2) |
   | Currency | attribute `system.wealth.value`, 1:1, `{#}eb` | the only eurobucks field (character + container actors) |
   | Currency decimal digits | `1` | CPR wealth is an integer field |
   Already correct in Item Piles' built-in CPR data and left alone: quantity `system.amount`, price `system.price.market`, similarities `name,type`, actor type `character`.
2. `cprInstalled` marker: CPR 0.92 computes `system.isInstalled` (getter), so Item Piles' built-in filter on it never matches. The module adds a transient key to `Item#toObject()` for actor-owned installed items. Foundry strips unknown top-level keys on create, so it is never stored.
3. Wraps `createEmbeddedDocuments` on CPR actors only for calls shaped like Item Piles' (`keepId` + `keepEmbeddedIds`): resets `installedItems.list/usedSlots`, sets `equipped` to `owned`, un-rezzes programs on the incoming copy, and removes CPR's `{id, system:{}}` stack placeholders from the return value (Item Piles calls `.toObject()` on every entry).

## Manual alternative (no module)
Item Piles > Configure > System tab: set the filters and the currency exactly as in the table. Parts 2 and 3 need the module.

## Not changed
No CPR data, rules, hooks or other modules. Does not touch ledger transactions (Item Piles changes `system.wealth.value` directly, so CPR's eurobucks ledger gets no entry for Item Piles trades).
