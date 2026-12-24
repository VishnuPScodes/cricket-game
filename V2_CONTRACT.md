# v2 shared contract (for parallel work)

## Events
`game.emit(type, data)` pushes `{type, t, ...data}` onto `game.events`; the presentation layer calls
`game.drainEvents()` once per frame. Emitters must never depend on anyone consuming the events.

| type | data | emitted by |
|---|---|---|
| `delivery` | `{ bowler, kind, speedKmh, variation, pitch }` at release | bowling (game.release) |
| `shot` | `{ name, foot }` when a shot starts (foot: 'front'/'back'/'down'/'none') | batting |
| `timing` | `{ ms, verdict, dirDeg, shot }` verdict 'early'/'late'/'perfect'/'missed'; dirDeg 0 = straight, + leg side | batting |
| `edge` | `{ kind }` 'inside'/'outside'/'top'/'bottom' | batting |
| `appeal` | `{ kind }` 'lbw'/'caught'/'runout'/'stumped' | rules |
| `decision` | `{ out, how, reason, tracking }` tracking = `{ pitch:{x,z}, impact:{x,y,z}, path:[{x,y,z}], hitting:bool, inLine:bool, pitchedInLine:bool }` (LBW) | rules/batting |
| `review` | `{ upheld }` DRS result | rules |
| `run` | `{ n, call }` | rules (running) |
| `runout` | `{ end }` | rules |
| `dropped` | `{ fielder }` | rules (fielding) |
| `boundary` | `{ runs }` | rules |
| `extra` | `{ kind, runs }` 'wide'/'noball'/'bye'/'legbye' | rules |
| `freeHit` | `{}` next ball is a free hit | rules |
| `overEnd` | `{ over, runs }` | rules |
| `result` | `{ runs, extras, legal, wicket, msg }` (already wired in finish()) | core |

## Shared state on `game`
- `game.stats.wagon` push `{x, z, runs}` for every scoring shot (end point of the ball)
- `game.stats.pitchMap` push `{x, z, outcome}` per delivery (first bounce)
- `game.stats.speeds` push km/h per delivery
- `game.pitch` – `{ name, ... }` pitch type object (bowling/physics agent)
- `game.bowlerInfo` – current bowler `{ name, arm:'R'|'L', style, side:'over'|'round' }`
- `game.nonStriker` – `{x, z}` position of the non-striker; `game.runners` `{ striker:{x,z}, nonStriker:{x,z}, running:bool }`
- `game.batterFoot` – `{ mode:'front'|'back'|'down'|'none', z }` current footwork (batting agent), for anim.js
- `game.fieldPlan` – name of current field setting
- `game.freeHit` – bool
- `game.format` – 'T20'|'ODI'|'Test', `game.powerplay` bool
- `game.replay` – ring buffer, maintained by main.js (presentation)

All new fields must be optional for consumers (check before use).
