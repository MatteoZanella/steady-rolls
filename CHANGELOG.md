# Changelog

Notable changes, newest first ([Keep a Changelog](https://keepachangelog.com), versions in [SemVer](https://semver.org)). Before tagging a release, rename "Unreleased" to its version and date, e.g. `## [0.1.0] - 2026-11-01`; the release notes are taken from that section.

## [Unreleased]

### Added

- **Target list** on every card: hit, miss or save, damage and effects per target. Replaces dnd5e's trays.
- **Apply** and **Undo all** for every target; per-target Apply, Undo and multiplier.
- Bypass resistances, immunities and vulnerabilities per target.
- Add or remove targets from the list; areas target the tokens inside.
- Save rows: **Roll** for your own, hourglass for others; **Roll for …** for all yours.
- **Legendary Resistance** toggle on a failed save, undoable, death saves included.
- Compact roll boxes with inline breakdowns, for every roll.
- Advantage, disadvantage and critical switchable after the roll, death saves and initiative included.
- Hit dice within 30 seconds join one card.
- Death save tally on the card; its dots animate as they change.
- **Bonuses after the roll**: "+" in a roll's breakdown adds a number or dice (after a d20's modifiers, or to one damage type's line), kept through advantage, critical and rerolls; each shows as a chip that removes it.

### Changed

- Requires dnd5e 6.1 and Foundry 14.
- New look, light and dark.
- Damage given is recorded on the target: players apply and undo without a GM.
- Fewer redraws: less stutter.
- Apply names whom it applies to; what it applies is in its tooltip.
- Clicking a target's amount applies everything the row gives, or takes it all back; leaving damage out is ×0 in its drawer. Ready and given amounts look apart, and show the Apply or Undo icon on hover. A target given only effects has an Apply icon in its place; the drawer's Apply bar is gone.
- A target list's buttons share one row: Add first, always there (disabled with no one to add, a dot on its icon counting whom it would add; the whole row when it's alone, naming them); then Roll and Apply, each only with someone to act on. Once everything is given and no save waits, "Undo for …" takes back what you applied, not what others did.
- Hover, press, disabled and focus follow Material 3's current values.
- A save card's Roll rolls for all your targets still to save, whatever is selected; Add is the only button following the selection.
- Shift on a target's avatar only removes it, and not once it was given something: undo first.
- Hovering Roll or Add highlights whom they act on, as Apply does.
- Players who can read the card's item (their own, or a party member's they observe) see its effects on every target, still to come or given, before the GM applies them.
- Targets whose token is hidden don't show to players until revealed. A target whose token was deleted keeps its actor's row, as in dnd5e, and shows once. Who owns or observes a target sees its hit points before and after, as the GM does.
- A damage roll's die sits at the end, where its total lands.
- A rerolled die keeps its old values beside it, greyed out; pointing at one goes back to it.
- Reroll cards: one line per die, its values left to right; rerolling the same roll again grows the newest card.
- Captions read "Title · Type": "Check · Strength (Athletics)", "Save · Death", "Initiative · Dexterity", several abilities shortened ("Str / Dex"); a card's DC sits at the start of its roll row (a save list keeps it in its caption); a reroll card takes its roll's caption, marked by its icon.
- Hovering Apply or Undo all highlights the targets it acts on, in the list and on the canvas.
- A roll still to make keeps its size when rolled.
- Every roll number that changes pops in, whatever changed it: dice landing, a bonus, a switch, a reroll.
- The "Rerolls" setting is now "Change rolls": it covers bonuses too.

### Removed

- "Cards follow targets": edit targets from the list.
- dnd5e's Apply tray marks.
- The modifier beside a roll still to make (an attack's to-hit, a concentration bonus): the roll's breakdown tells it.

### Fixed

- Switching advantage on a GM's card as a player.
- Hidden DCs no longer leak a save's result.
- Effect bonus names in breakdowns.
- Neutral casters' area targeting.
- Cover changes update past attacks.
- Dice So Nice: stuck hidden rolls, double throws; reloading while the dice roll no longer leaves them rolling.
- Double-clicked attacks numbered apart.
- Buttons other modules add to usage cards stay on attack and damage cards.
- A save list's caption shortens its abilities when too long while the list is open, not only folded.
- Macros skipping the dialog keep skipping it.
- Card summaries off: dnd5e's trays kept.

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
