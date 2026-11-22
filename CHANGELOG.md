# Changelog

Notable changes, newest first ([Keep a Changelog](https://keepachangelog.com), versions in [SemVer](https://semver.org)). Before tagging a release, rename "Unreleased" to its version and date, e.g. `## [0.1.0] - 2026-11-01`; the release notes are taken from that section.

## [Unreleased]

### Added

#### Target list

- Every card with targets lists them below its rolls, one row each: the token's image and name, what happened to it (hit, miss or critical against its AC, or its save), the damage it takes and the card's effects it gets. On the module's cards it replaces dnd5e's Apply tray, effects tray and target pills.
- One Apply button gives damage and effects to everyone ready ("Apply to 3 · damage, Prone"), on one line: past one effect, how many more ("damage, Prone +2"), all of them in its tooltip. A missed target takes 0; a target still to save waits, counted under the button; a target it couldn't apply to is named. Once everything is given: "Applied to 3", with Undo all.
- What a target gets, its amount and each effect, is in one of four states, the same everywhere: waiting (its outcome not known yet), to apply, applied (gold), and nothing to apply (grey: a 0, an effect left out). A target with nothing to apply and nothing applied is greyed as a whole, and never turns gold. Click an amount to leave it out (×0, which shows 0) or put it back; click an applied one to take the damage back. Healing and temporary hit points show a plus.
- Click a row to open its details: the target's resistances, immunities and vulnerabilities, shown as dnd5e counts them, and the multipliers. Auto works the damage out as dnd5e does (its defences, a save's half, a miss's 0); ×0 to ×2 set by hand is the final multiplier of what was rolled, and the defences show grey, not counted. The chosen multiplier is in gold. The GM also sees the hit points left ("HP 40 → 22").
- The card's effects are toggles on each row, about the size of the damage number and the same size in every state, set by the outcome: off on a miss; on a save card, on for a failure. Click one to change it; a left-out effect is grey, an applied one sits on a small gold seal, and a click removes it. Past two, they group in one pill showing those the target gets, the first on top, gold once all were applied; a click gives them all or leaves them all out. In the row's details, each effect is a pill to switch.
- The undo on a target's image takes back everything the card gave it, damage and effects ("Undo for Goblin: 14 damage, Prone").
- When a target's AC changes after the attack (Shield, an effect), its shield shows a refresh mark: the attacker or the GM can click it to recompute hit or miss and damage. Nothing changes on its own.
- Damage still to roll is a box where its result will show, which rolls it; Apply waits for it.
- Hovering a row highlights its token on the map.
- What you see of a target follows your permission on it. Its owner and the GM get the full row with every action; an observer gets the full row without actions; anyone else gets a compact pill showing only what dnd5e lets players know (hit or miss, a save's success or failure, else its total). A pill turns gold, with a thicker border, once the card gave its target something, without showing how much, at once on every client, also when the damage was rolled privately. A pill shows one effect given, a second one peeking behind it, as a row's group does. In a pill, every number says what it is: damage taken shows its damage type's icon, a save's total the d20.
- The list folds into pills from its caption, and folds by itself once everything is given. Folding and opening are animated, rows gliding into pills and back, with their image, name, amount and given effects (at once with reduced motion). A click on a pill opens the list at that target.

#### Choosing targets

- A card's targets are the ones it had when used, the tokens inside its placed area, or your own token for an activity that affects only you. Nothing else changes them.
- The card's author and the GM can change them: the Add button under the list adds your targeted tokens (else your selected ones, else your character's token) and names them, or says why it adds no one; a row's × removes a target. On an attack, hit or miss is recomputed.
- The Place Template button sits in the list's caption, for the card's author and the GM: placing it gives the card its targets.

#### Save cards

- The list's caption is the save and its DC; each target's row shows its save. A save still to roll is a Roll button for its owner (anywhere on the row); others see an hourglass.
- "Roll for …" rolls for your tokens still to save (targeted, else selected, else your character's token), adding those not yet on the list. For the GM, it rolls only creatures no player owns; a player's character is added for its player to roll.
- You see each save's success or failure whenever you can see the DC it was against, as on your own spell's card.

#### Rolls

- Every roll is one box: a caption with its icon and short name ("Dex · Acrobatics · DC 15", "Wis save · DC 13"), the total in the middle (green or red against the DC), and the d20 at the end. Damage shows each damage type's icon by its total.
- Breakdowns open inside the roll's box, compact: one line per part, its dice then its total. Dice keep Foundry's die images, with readable numbers; a die you can reroll shows a gold outline and the reroll icon on hover.
- A critical damage shows a small explosion by its total.
- Plain chat rolls (/r 5d10 + 5) get the same look.
- Death saves show the tally after the roll. A concentration save rolled from dnd5e's prompt shows inside the prompt, with Break Concentration while it failed.
- With Dice So Nice, totals settle into place as the dice land, and a breakdown opens while its dice still roll.
- The critical toggle can be switched while the damage dice still roll, by whoever rolled them.

### Changed

- Requires dnd5e 6.1 (verified on 6.1.0) and is verified on Foundry 14.370; on dnd5e 6.0, stay on beta.2. Cards follow dnd5e 6.1's button layout, and a defence the attacker's own features bypass shows as Bypassed.
- Advantage and disadvantage are one switch of two arrows on either side of the total; the dropped d20 shows faintly behind the kept one.
- Damage given from a card is recorded on the actor that took it, not on the card: players can apply damage to their own tokens, and undo it, with no GM connected. Whether players get Apply at all is still dnd5e's "Allow Player Damage Application" setting.
- A change to a creature redraws only the cards that show what changed: its defences, its AC, a damage record or an effect from that card. Spending Legendary Resistance, using a spell slot or an item, a hit point change or an effect's duration no longer redraws every card listing it (a creature on ten cards: from ten redraws to none or one), which made the client stutter.
- When no GM is connected, the owner of an actor whose roll someone else made sees its advantage and critical toggles disabled, saying they need the GM, instead of not at all.
- Controls follow one style: icons or small outlined buttons, gold when on or given, green and red only for outcomes, amber for what needs attention, and a solid outline for keyboard focus. In Windows high contrast, selected and given states keep an outline.

- Legendary Resistance moved onto a save's total, in the save list and on the save's own card, in place of dnd5e's Resist button. It is a toggle like critical and advantage, shown in the total's place: on a failed save, the creature's owner hovering the total sees the dragon ("Use Legendary Resistance (2/3 left)"); a click spends a use, the save succeeds, and the dragon stays in place of the total, switched on and green, as the success it made (its advantage arrows gone). Clicking it again gives the use back. Players see the dragon too, also in pills, unless the GM turns off the new "Show Legendary Resistance" setting.

### Removed

- Ignoring or weakening a single resistance, immunity or vulnerability by hand: a multiplier set by hand replaces them all.
- Cards no longer follow your targets, and the "Cards follow targets" setting is gone: change a card's targets from its list instead.
- The Apply tray's marks for damage taken, and their undo: the target list replaces them.

### Fixed

- Undoing healing no longer asks for a concentration save.
- Temporary hit points granted from a card can be undone.
- With Dice So Nice, a roll an owner changed on someone else's card no longer stays hidden for 30 seconds after its dice land.
- With dnd5e's card summaries off, cards keep dnd5e's own trays, so the same damage can't be applied from two places.
- A roll's breakdown opens across its whole box, not squeezed under its total.
- Controls shown on hover (advantage, critical, remove, undo) no longer stay shown after a click.
- The item card's header, which opens its description, works from the keyboard and tells screen readers whether it is open.
- A target's undo takes back only what you may give: a player who may give effects but not damage no longer undoes the GM's damage with them (and the reverse).
- Taking or losing cover shows a target's changed AC on past attacks at once.
- A target's AC refresh or Remove that fails can be tried again (its button no longer stays disabled).
- With Dice So Nice and automatic damage, an attack rolled outside a card is no longer held back for 30 seconds.
- A list with effects is drawn once with them, not first without (no flicker of its fold or gold).
- A rolling die is no longer gold, and hovering a reroll's undo no longer turns it gold: gold means selected or applied.
- A reroll's card is from the actor whose die was rerolled, not from the token you had selected.
- The target list folds by itself once you have given everything you may give, even if a target only someone else can apply to (the GM's monster) still waits, and also after you opened or folded it by hand.
- A player's concentration save, rolled from the GM's prompt, shows green or red again, as on its own card.
- A save's success or failure, and its DC, follow dnd5e's Challenge Visibility: a player's own save against the GM's spell no longer shows them where the GM's DC is hidden.
- Apply and a damage still to roll are solid buttons, clear on the light theme too; disabled, they stay faint.
- Another's pill shows the target's AC on a shield, green or red, when dnd5e's Attack Result Visibility shows target ACs to players.
- Another's pill after a miss, or a save that negates everything, is greyed (its image washed out, a grey surface instead of its outline) instead of looking like a target still to give; waiting for its save, it is dashed.

## [0.2.0-beta.2] - 2026-11-08

### Added

- Placing an area of effect targets the tokens inside, on your targets and on the item card, so its save and damage buttons use them. Spells that affect only allies or enemies take only those. While placing, your targets are released and the tokens it will target show faint target arrows, walls taken into account; cancelling brings your targets back.
- Save cards have a saves section before the damage: the DC, then a row per target, by name, each in a box that is its button: a rolled save's opens its dice, a save still to roll is rolled by its owner (an hourglass for others). Below, a button that rolls for your selected tokens, or your character's token on the scene, and names them; a token that already rolled is struck through and not rolled again (reroll its dice instead). A save you can't see shows its total as "?".
- While an area of effect is being placed, its preview is cut by walls, as the placed area will be (dnd5e's own preview ignores them).
- Areas snap to square corners and edges, not centres, and cover whole squares: a 5 ft line along a grid line covers one row, not two. Moved later, they keep it.
- Areas thinner than a square, like Prismatic Wall, cover no square: they are drawn as their shape, with an outline thick enough to see.
- An area of effect can take the color of its damage or healing type, like orange for fire, instead of your player color (off by default).
- Right-clicking while placing an area of effect asks whether to use the item without it, and dragging with the right button pans the map. Escape still skips the area at once.
- These area aids can each be switched on or off in the client setting "Area templates": Auto-target, Snap to edges, Damage colors, Outline walls, Confirm skip.
- Legendary Resistance on a save is a toggle, like critical: on a failed save with uses left it turns the save into a success and spends a use; switched off, the use comes back. It replaces dnd5e's Resist button, in the save list and on the save's own card.
- The owner of an actor can switch advantage and reroll on its rolls even when someone else rolled them (the GM saves the change).
- A token that saves without being targeted joins the save card's targets, and the caster's targets while it is their newest card. A save card's damage has the card's targets, from before anyone saves; a token that saved stays even when untargeted. Holding Shift shows dnd5e's delete button on each save in the list.
- Cards follow your targets: changing your targets changes them on the newest card you made, its attack (hit or miss recomputed) and its damage, until you make another card. Once damage is applied from it, untargeting removes no one, and tokens you target are added only for now: when you make another card, they leave the old one unless they took damage from it (or saved, on a save card). A client setting turns it off.
- In the Apply tray, a mark on each target that took damage from that card, with the amount; its owner can click it to undo that damage. Undo takes back the hit-point changes, so damage or healing from elsewhere since stays.

### Fixed

- Buttons that can't be pressed, like the Save button with no tokens selected, no longer light up on hover.
- A save changed after it was rolled (advantage, a reroll, Legendary Resistance) now changes the damage it takes in the Apply tray: half on a success.
- In a save card's Apply tray, a target that hasn't saved yet shows an hourglass instead of its damage, and one whose save is still rolling a rolling die; meanwhile no multiplier shows pressed. Selected tokens that aren't targets keep their damage.
- Tokens that save at the same time, untargeted, all join the card's targets.
- Advantage and disadvantage can be switched while the first d20 is still rolling; the result shows when both dice land (Dice So Nice rolls the second die after the first).
- The advantage, disadvantage and critical toggles no longer fade in again, or vanish while new dice roll, after a click.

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
