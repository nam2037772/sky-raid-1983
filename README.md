# SKY RAID 1983

An original mobile-first vertical scrolling arcade shooter built with HTML Canvas, vanilla JavaScript, and Web Audio. It uses no external assets or runtime dependencies.

## Run locally

```powershell
python -m http.server 8133
```

Open `http://localhost:8133`.

## Controls

### Desktop

- Move: Arrow keys or WASD
- Air fire: Space
- Ground bomb: X
- Restart: R

### Mobile

- Drag anywhere on the playfield to move
- Hold FIRE to shoot airborne enemies
- Tap BOMB to strike the ground reticle
- Movement, FIRE, and BOMB use independent pointers for true multitouch

## Combat rules

- AIR FIRE only damages airborne enemies and the boss's upper components.
- BOMB only damages ground targets, secrets, and the boss's ground core.
- Destroying RADAR suppresses enemy pressure temporarily.
- Watch and listen for a subtle reticle reaction over hidden terrain nodes.

Three authored terrain areas culminate in the dual-layer OBELISK-7 encounter.
