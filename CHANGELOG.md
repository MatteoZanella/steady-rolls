# Changelog

Notable changes, newest first ([Keep a Changelog](https://keepachangelog.com), versions in [SemVer](https://semver.org)). Before tagging a release, rename "Unreleased" to its version and date, e.g. `## [0.1.0] - 2026-11-01`; the release notes are taken from that section.

## [Unreleased]

### Added

#### Target list

- Every card with targets lists them under its rolls: each target's outcome (hit or miss against its AC, or its save), the damage it takes and the effects it gets. It replaces dnd5e's damage tray, effects tray and target pills.
- One **Apply** gives damage and effects to every target that's ready, and **Undo all** takes them back, also when only some were given. Each target's details have their own Apply and Undo.
- Click a target's amount to leave it out or put it back, or to take back damage already given.
- Open a target's details to bypass its resistances, immunities and vulnerabilities one by one, or to set the multiplier by hand (Auto, ×0 to ×2, Heal). The GM also sees the hit points left.
- The card's effects are toggles on each row, set by the outcome. Past two, they stack.
- Hold **Shift** to undo everything a card gave a target, or to remove the target.
- If a target's AC changes after the attack (Shield, an effect), a refresh mark lets the attacker or the GM recompute hit or miss.
- What you see follows your permission: owners and the GM get the full row, observers the row without actions, everyone else a compact pill with what dnd5e shows players.
- The list folds into pills once everything is given, or by hand. Click a pill to open the list at that target.
- Hovering a target highlights its token.

#### Choosing targets

- A card keeps the targets it had when used, the tokens inside its placed area, or your own token for an activity that affects only you.
- The card's author and the GM can add their targeted or selected tokens, remove a target, and place the area, all from the list.

#### Save cards

- Each target's save shows in its row. A save still to roll is a **Roll** for its owner and an hourglass for everyone else; your own next step stands out.
- **Roll for …** rolls for your tokens still to save. For the GM, it rolls only creatures no player owns.
- You see a save's success or failure whenever you can see its DC.
- **Legendary Resistance** is a toggle on a failed save's total: click to spend a use and turn the save into a success, click again to give the use back. The new "Show Legendary Resistance" setting decides whether players see it.

#### Rolls

- Every roll is one compact box: a short caption ("Wis save · DC 13"), the total in green or red against the DC, and the die. Plain `/r` rolls, reroll cards and hit dice look the same.
- Switch advantage, disadvantage or a critical after rolling, from the controls beside the total.
- A roll still to make shows as the box it will fill, with its Roll button; anyone else sees it waiting.
- Breakdowns open inside the box: one line of dice, modifiers as badges with their sum.
- Hit dice rolled back to back, by hand or during a short rest, join one card if less than 30 seconds apart.
- With Dice So Nice, totals appear as the dice land, and hit dice are thrown one after another.
- Death saves show their tally. A concentration save shows inside dnd5e's prompt, with Break Concentration when it fails.

### Changed

- Requires dnd5e 6.1 and Foundry 14 (verified on 6.1.0 and 14.370). On dnd5e 6.0, stay on 0.2.0-beta.2.
- A new look for light and dark themes: raised buttons, tinted toggles, gold for what's chosen or given, clearer green and red for outcomes, and damage types told apart by colour.
- Damage given is recorded on the actor that took it, so players can apply and undo damage on their own tokens without a GM connected. dnd5e's "Allow Player Damage Application" still decides who gets Apply.
- Cards redraw only when something they show changes, and Apply or Undo all redraws once: less stutter with many cards in the chat.
- If a dnd5e update breaks something Steady Rolls relies on, it leaves dnd5e's cards as they are instead of breaking them.

### Removed

- Cards no longer follow your current targets, and the "Cards follow targets" setting is gone: change a card's targets from its list.
- dnd5e's Apply tray marks and their undo: the target list replaces them.

### Fixed

- A player switching advantage on their roll in a card the GM made no longer fails.
- Undoing damage no longer cuts hit points to the maximum without its temporary bonus.
- Two listed tokens of one linked creature no longer both take the damage.
- Creatures without a token can be added as targets.
- Effect bonuses keep their names in a breakdown when one is a penalty or the formula isn't spaced.
- An area cast by a neutral creature targets the neutral as its allies, and anyone as its enemies.
- Cards update when a creature's ownership changes for its unlinked tokens, or when a target's AC changes for another's pill.
- Undoing healing no longer asks for a concentration save.
- Temporary hit points given from a card can be undone.
- A target's undo takes back only what you may give.
- Apply uses each target's current hit points, not those from when the list was drawn.
- Taking or losing cover updates a target's AC on past attacks at once.
- With Dice So Nice, a roll changed on someone else's card no longer stays hidden for 30 seconds, a second session of the same user no longer throws the dice again, and an attack rolled outside a card is no longer held back.
- With dnd5e's card summaries off, cards keep dnd5e's trays (so damage can't be applied twice), and deleting a concentration prompt no longer deletes its saves.
- A player's own save against the GM's spell no longer shows its result when the GM hides the DC.
- Hit dice join their card by the server's clock, so a computer with a wrong clock behaves.
- Two attacks made at once (a double click) are numbered apart.
- A macro that uses an activity without its dialog keeps it without, even for spells with a choice.
- The item card's header opens its description from the keyboard too.
- Windows high contrast and reduced motion cover the new looks.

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
