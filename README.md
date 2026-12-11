Finally, the one and only system-agnostic (with SWADE integration) Resources and Reputation manager that you will ever need!

Features: a simple, system-agnostic (with some SWADE things) managers for Faction Reputations and Resource tracking.
![Image 1](https://i.imgur.com/5fvgYGX.png)

You can access both managers through scene controls
![Image 2](https://i.imgur.com/RXkIQ4u.png)

## Resources

- Use the sidebar to add categories and set who can observe them. PC categories are created automatically, with access for their owners and assigned players. You can also just drag'n'drop a PC to add its category with all automations

- So each category has access settings, allowing you to limit the, well, access to it to certain players

- Resource set up is pretty intuitive and you should play about with it

- In **SWADE**, enable **Count items from SWADE inventories** and drop an actor or a Better Setting party folder into the inventory area. Choose the whole inventory, the party stash, or specific vaults and containers. Match an exact item name or a SWADE Better Effects flag. SWADE Better Money denominations contribute their face value times quantity. Overlapping sources count each matching stack once. Click an inventory source in resource details to open it and highlight the matching items.

## Reputation, Factions and faction Members

- Reputation consists of Factions and Members in these Factions, each with their own reputation

- The **Configure members** gear sets the starting reputation for new members. Use the faction’s score or set a fixed score with the slider. **Apply to all members** also sets existing members to the fixed score when one is configured.

- You can edit a faction’s disposition section to add custom tiers and map them to Foundry's system dispositions

- You can Hide faction members (and resources as well) part by part: hide their name, their portrait, description.

- You can set up allies and enemies of the faction, a feature that automatically shifts one faction's reputation either, depending on another faction's reputation gain or decrease (prompting the GM before doing so)

- In token or prototype token settings, open **Identity -> Faction** to assign an actor to a faction. That thing is individual for each player, e.g. one faction member might be friendly towards Player A but hostile towards Player B -- all automated!

- You can drag around and scale the Faction Banners and Faction Member portraits with your mouse!

- With **SWADE Better Effects**, affiliated actors also gain `faction-<name>` and `disposition-<name>` flags

## Editing and keeping track

- For every shift, be it in reputation or resource, you can add and later edit reasons, share reasons with players, and undo eligible changes

- You can copy, synchronise and remove entities among multiple PCs/categories at once. Select the current category in **Copy** to make a numbered duplicate there.

## Export & Import

The GM can export selected resources, factions, and members to JSON using the icons beside Search. Import detects the contents and previews additions, matching entries, and name conflicts before saving. Existing entries and permissions are preserved. Map personal entries to the destination PCs when importing from another world. New custom resource categories are GM-only until you set their access.

Include both factions to carry over a relationship. Linked resources export their current counts. Actor and inventory links, artwork files, and change history stay in the source world.
