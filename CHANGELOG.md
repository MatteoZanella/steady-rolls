# Changelog

Notable changes, newest first ([Keep a Changelog](https://keepachangelog.com), versions in [SemVer](https://semver.org)). Before tagging a release, rename "Unreleased" to its version and date, e.g. `## [0.1.0] - 2026-11-01`; the release notes are taken from that section.

## [Unreleased]

### Added

- Placing an area of effect targets the tokens inside, on your targets and on the item card, so its save and damage buttons use them. Spells that affect only allies or enemies take only those. While placing, your targets are released and the tokens it will target show faint target arrows, walls taken into account; cancelling brings your targets back.
- Save cards name the save and its DC after their rolls, then list their targets: a row per target, by name, with its save (click it to see its dice, advantage and Legendary Resistance), a Roll button for its owner while it is still to roll (an hourglass for others), or "?" for a save you can't see. Below, a button that rolls for your selected tokens, or your character's token on the scene, and names them; a token that already rolled is struck through and not rolled again (reroll its dice instead).
- While an area of effect is being placed, its preview is cut by walls, as the placed area will be (dnd5e's own preview ignores them).
- Areas snap to square corners and edges, not centres, and cover whole squares: a 5 ft line along a grid line covers one row, not two. Moved later, they keep it.
- Areas thinner than a square, like Prismatic Wall, cover no square: they are drawn as their shape, with an outline thick enough to see.
- An area of effect can take the color of its damage or healing type, like orange for fire, instead of your player color (off by default).
- Right-clicking while placing an area of effect asks whether to use the item without it, and dragging with the right button pans the map. Escape still skips the area at once.
- These area aids can each be switched on or off in the client setting "Area templates": Auto-target, Snap to edges, Damage colors, Outline walls, Confirm skip.
- Legendary Resistance on a save is a toggle, like critical: on a failed save with uses left it turns the save into a success and spends a use; switched off, the use comes back. It replaces dnd5e's Resist button, in the save list and on the save's own card.
- The owner of an actor can switch advantage and reroll on its rolls even when someone else rolled them (the GM saves the change).
- A token that saves without being targeted joins the save card's targets. Holding Shift shows dnd5e's delete button on each save in the list.
- A card's targets are explicit: those it had when used (or the tokens inside its placed area, or your own token for an activity that affects only you), plus the tokens you add from the "Targets" caption: your targeted tokens, or your selected ones. A row's × removes its target; it shows over the token's image, so what each target takes lines up. Once the card gave the target something, an undo takes its place there: it takes back everything the card gave that target, damage and effects ("Undo for Goblin: 14 damage, Prone"). On an attack, hit or miss is recomputed. Nothing else changes a card's targets. Only the card's author and the GM can change them.
- A card lists its targets once, below its rolls, as a table: each target's avatar, name, what happened to it (critical hit, hit, miss or fumble with armor class, or its save), what it takes from the card's damage and the card's effects it gets. One button applies damage and effects to everyone ready ("Apply to 3 · damage, Prone"): a missed target takes nothing, a target still to save waits and is counted under the button; once all is applied, "Applied to 3" with Undo all; a target it couldn't apply to is named. A card with damage, healing or effects but no targets shows "No Targets" and the add buttons. The module's cards never show dnd5e's target pills, Apply tray or effects tray, damage cards of their own included.
- Each effect of a card is a toggle on each target's row (past two, a count that opens them), set by the outcome: off on a miss; on a save card, on for a failure and, on a success, only for an effect that applies on a save. Click it to change it; once applied it shows so, and a click removes the effect. Only what this card gave shows as given: the same effect from another card (an earlier cast) can be given again, which refreshes it, as dnd5e's tray does.
- The defences that change a target's amount show after its name, as small shields with their damage type: resistance outlined, immunity filled, vulnerability in red. An amount opens a drawer under its row ("Change amount"): dnd5e's multipliers, with Auto first, each defence to apply or ignore, and for the GM the hit points it leaves ("HP 40 → 22"). A multiplier set by hand shows before the amount.
- A target's amount and the card's effects show three states. Left out: grey, an amount struck through (with what the target would take), an effect faded; still clickable. To give: as is. Given: gold, an effect on a gold seal. A 0 is just a value. An effect that can't be chosen yet (outcome unknown) is faint in a dashed ring. A click on an amount leaves it out or puts it back, keeping its value (×0 in the drawer is another way); on an amount given, it takes the damage back. A click on a target's row, outside its controls, opens its drawer; its name is the keyboard button. dnd5e's -1 (turn into healing) is a medical cross.
- Cards are built from two panels drawn alike: the rolls (attack, damage) joined into one, and the targets with their label as a header; rows split by hairlines, tags lined up with names, totals with amounts. Section labels share one style (condensed, bold, muted), and a save's DC is never cut. Controls are of two kinds only: an icon, or words in a small outlined button. An item's facts read as text: its tags as one line (Cantrip · Evocation · V, S), its supplements as a label then a value (Materials, On save), left-aligned. Card buttons are as wide as their names, a long one on its own line rather than cut, with the "again" buttons last.
- One interaction grammar: hovering never shows another state, and is drawn per kind (small controls: a faint surface and a halo; a roll's row: its whole surface; drawer segments: the surface; buttons: their own fill and border, stronger); keyboard focus is a solid outline; a selected switch, multiplier or defence is gold on a gold tint; given things are gold; green and red only for outcomes, a miss's shield also dashed; amber for what needs attention (an AC changed, an amount changed since given). Clickable controls are 28px. A rerollable die shows a reroll icon on hover instead of turning.
- An amount applied stays in its row as applied. If the target would now take another amount (a save or the damage changed since), a warning mark says which.
- Plain rolls from the chat (/r 5d10 + 5) look like the module's rolls: one box, its formula as a caption between a dice icon and the chevron, the total centred under it, the breakdown opening below.
- Players see what their own tokens take in words ("14 incoming", "14 taken"), without Apply.
- Hovering a target's row highlights its token on the map.
- A target's armor class against an attack is carved into a solid neutral shield, as large as a save's total; hit or miss is named in its tooltip and shown by what the target takes (struck through on a miss) and its effects. The attack's own total is green on a critical hit and red on a fumble, which hit or miss whatever the AC, and also when all its targets agree (all hit, or all missed: a single target always); neutral while they differ or any is unknown; its die shows the natural roll, green on a 20 and red on a 1. The card keeps the AC its attack was rolled against; when the target's AC changes (Shield, an effect, armor), its shield shows a small refresh mark and becomes a button for the attack's author and the GM ("Update AC to 22"): clicked, hit or miss and damage follow the new AC. Nothing changes on its own, so attacks stay as they were when Shield ends.
- Death saves show the tally after the roll: three successes and three failures as dots.
- A concentration save rolled from dnd5e's prompt after damage shows in the prompt, in place of its button, with Break Concentration under it while it failed: no second card.
- A player who can't see the outcomes of a card's targets sees them as one line of names.
- Cards share one look, closer to dnd5e and easier to read at chat width: every roll is one box. A d20 roll (on its own card, or an item's attack) opens with a caption ruled off from its roll, like the target list's header: its icon, what it is, short, then its DC where dnd5e shows it ("Dex · Acrobatics · DC 15", "Wis save · DC 13", "Concentration · DC 10", "Death save"; an attack's icon by kind: fist, sword, bow, hand or wand, then "Attack" and its mode for weapons with more than one; the icon names the roll in full in its tooltip). Its total is in the middle of the row, a decision: green or red against the DC, no symbol; advantage either side of it as carets, the one not chosen shown only on hover; its die at the end, green on a natural 20, red on a 1. Damage and healing put their total at the end, a quantity, with each type's icon beside it, after a magical or mundane icon; the damage row is its own box under the attack. A roll's breakdown opens inline in its box from the roll (a chevron on a caption says so), growing and shrinking as Foundry's own breakdowns do, as do target drawers, and stays open when the roll changes. A damage's critical star sits by its total, shown on hover unless critical. The target list is headed by "Targets · 3", or on a save card by the save and its DC in the same short style; text sizes that follow Foundry's font size setting, the totals largest; colors that read on both themes; up to Foundry's largest font size nothing overflows the chat: a narrow damage row puts its result under its controls, and target rows go on two lines; the item's tags, materials and trigger show only while its description is open, and opening or closing it keeps the card's header in place; card buttons show their names, the next step highlighted.
- Damage shows the icon of each damage type, tinted with its color, with how much of each in its tooltip; magical damage has a sparkles icon instead of the burst, and after it names only the other properties that decide what resists the damage (silvered, adamantine). The attack mode is named only for weapons with more than one; the attack's tags are its caption's tooltip.
- In a target list, each target's outcome (its AC shield, its save) is in the middle of the row, its name cut only where it meets it; its amount is the last column, at the right edge like every amount, after its effects; advantage on a save is a narrow caret either side of its total, and Legendary Resistance a dragon before them, shown as the carets are: what is on always, the rest on hover (names give way to them then). A save's total has no hover of its own: it opens the row's drawer, as the row does. A target still to save shows no effects yet, and for who may roll it the whole row is its Roll button. The × on a hovered avatar stays on the dimmed avatar when hovered itself.
- A card's damage or healing still to roll is a box where it will show, drawn as its row will be, as the card's primary button (Apply waits for it): its magical, mundane or healing icon, "Roll damage", and at the end its types' icons and a die where the total will be; a click rolls it. It replaces the Damage button at the bottom, on attack and save cards alike; rolled, its "again" button goes there. Until then, Apply shows disabled.

### Changed

- Verified on Foundry 14.370.
- Requires dnd5e 6.1 (verified on 6.1.0). On dnd5e 6.0, stay on the previous release. Cards follow dnd5e 6.1: the roll buttons (with their short labels: Attack, Damage) and the other actions (Place Template, Consume) on two rows; a defence the attacker's own features ignore or downgrade (6.1's new damage rules) shows as Bypassed and can't be switched by hand. Buttons of cards made before 6.1 keep their names. Legendary Resistance and Break Concentration show their names again (6.1 renamed them).
- Advantage and disadvantage are one switch of two icons, either side of the total, their tint smaller than what can be clicked: neither is normal, clicking the one on goes back to normal. With either, the dropped d20 shows faintly behind the kept one. Controls are icons, gold when on, and never move when dice show; others see only what is on. Critical damage is a star, not an explosion.

### Removed

- Cards no longer follow your targets (and the "Cards follow targets" setting is gone): targeting a token changes no card. Add or remove a card's targets from its list instead.

### Fixed

- Temporary hit points granted from a card are recorded like damage, so they can be undone.
- Undoing healing no longer asks for a concentration save: the hit points taken back are not damage.
- A target's effects shown on cards follow the token: an effect removed or given elsewhere (another card, the sheet, its duration ending) shows so at once, so undo always removes what the card shows given. Undo removes a token's effects before its damage, so an unlinked token's effects are removed too.
- Buttons that can't be pressed, like the Save button with no tokens selected, no longer light up on hover.
- A save changed after it was rolled (advantage, a reroll, Legendary Resistance) now changes the damage it takes: half on a success.
- Tokens that save at the same time, untargeted, all join the card's targets.
- Advantage and disadvantage can be switched while the first d20 is still rolling; the result shows when both dice land (Dice So Nice rolls the second die after the first).
- A save's total in a target's row opens its drawer again (dnd5e's roll button kept the click).
- The item card's header, which opens its description, works from the keyboard and tells screen readers whether it is open. Clearer action names: "Remove Beiro from the targets", "Update AC to 22", "Given 14, now 28". With reduced motion, nothing transitions; in Windows high contrast, selected and given states keep an outline.
- A roll's breakdown opens across its whole box, not squeezed under its total.
- The advantage, disadvantage and critical toggles no longer fade in again, or vanish while new dice roll, after a click.
- With dnd5e's card summaries off, cards no longer show a target list: dnd5e's own trays apply each damage roll, so the same damage can't be applied twice from two places.
- The item card's header tells screen readers whether its description is open when clicked with the mouse too.
- Apply never stays disabled: if nothing was applied (another module cancelled it), its targets show as still to give.
- An amount given with a multiplier or defence set by hand, or to a missed target put back, still reads as given after a reload or for other users, instead of "Given 14, now 0".
- A player sees Apply for a card's effects when its damage was rolled privately, instead of a disabled Apply waiting for damage.
- An actor without a token on the scene that succeeds on a save no longer gets the card's effects by default, and takes half damage when the save halves it.
- A target's row follows its actor: its hit points in the drawer, and its AC changing, show at once.

## [0.2.0-beta.1] - 2026-10-31

First beta, for testing; still in development.

### Added

- Attack, damage and healing rolls shown inside the item card that made them; each further attack on its own short card, with its damage.
- Attack and Damage buttons at the bottom of the card; once used, they roll again on a new card.
- Named bonuses in attack, check, save and initiative breakdowns; every d20 of a roll shown.
- Advantage, disadvantage and critical damage switched after the roll, keeping the dice already rolled.
- Rerolls of a single die from the breakdown, with the old value crossed out and Undo, from the breakdown or the info card.
- Fast-forward per roll type, automatic damage and save damage; results masked while Dice So Nice rolls.
- Hooks for other modules: `steady-rolls.preChangeRolls` and `steady-rolls.changeRolls`.
