# Steady Rolls

Foundry VTT v14 module for dnd5e 6.

- Attack, damage and healing rolls are shown inside the item card that made them.
- Each further attack gets its own short card, with its own damage.
- The Attack and Damage buttons sit at the bottom of the card. Once used, they roll again on a new card: a new attack, or damage or healing on its own.
- Attack, check, save and initiative breakdowns name each bonus: ability, proficiency, item, effects.
- Rolls with advantage or disadvantage show the dropped d20 faintly behind the kept one.
- Advantage, disadvantage (one switch) and critical damage can be switched after the roll, keeping the dice already rolled.
- A die can be rerolled from the roll's breakdown. The old value stays there crossed out: clicking it, or Undo on the info card in chat, goes back to it.
- Placing an area of effect targets the tokens inside, for the item card's save and damage buttons too; while placing, the tokens it will target are previewed, and the preview is cut by walls as the placed area will be. Areas snap to square corners and edges and cover whole squares, can take their damage type's color, walls are drawn as outlined lines, and right-click asks before skipping the area (a right drag pans).
- Save cards list each target with its save, or a Roll button for its owner; "Roll for …" rolls for your targeted or selected tokens (or your character), listed or joining with their save; Add adds the others without rolling. A token that saves untargeted joins the targets.
- Legendary Resistance is a toggle on a failed save, and gives the use back when switched off.
- A card lists its targets once, as a table: hit or miss or their save, their defences, what each takes and the card's effects it gets; one button applies them to everyone ready, each row opens a drawer with its save's dice and its damage options, and an applied amount has its undo. It replaces dnd5e's target pills and Apply and effects trays on the module's cards.
- A card's targets change only when you say so: its Add button names whom it adds (your targeted tokens, else your selected ones, else your character), or says why it adds no one, and a row's × removes one. On a save card, adding your own token rolls its save.
- When a target's AC changes after the attack (Shield), its row offers to update it; hit or miss follows.
- Death saves show the tally of successes and failures.
- A concentration save after damage is rolled inside dnd5e's prompt, with Break Concentration under it if it fails.
- Optional fast-forward per roll type, automatic damage (never, on hit, always) and automatic save damage.
- With Dice So Nice, cards appear at once and show their results when the dice land.

## Installation

In Foundry, Add-on Modules → Install Module, with this manifest URL:

`https://github.com/MatteoZanella/steady-rolls/releases/latest/download/module.json`

## Hooks

Changes made after a roll (advantage, critical, rerolls, undo) update the message without dnd5e's roll hooks. Modules can follow them with:

- `steady-rolls.preChangeRolls(message, rolls, cause)`: the new rolls, evaluated, before they are saved. Return `false` to cancel.
- `steady-rolls.changeRolls(message, previous, cause)`: after they are saved; `previous` are the rolls they replaced.

`cause` is `"advantage"`, `"critical"`, `"reroll"` or `"undo"`.

## License

MIT, see [LICENSE](LICENSE). Some templates are adapted from the dnd5e system; see [NOTICE](NOTICE).
