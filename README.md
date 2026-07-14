# Fathom

Fathom is a browser-only bioluminescent deep-sea maze chase. Guide the Glimmerfin through a dark trench, graze plankton to score and brighten your vision, use sonar to read corridors around bends, and spend ink to break sight-based hunts.

## Install

```bash
npm ci
```

## Development

```bash
npm run dev
```

## Production Build

```bash
npm run build
```

The static site is emitted to `dist/` with page-relative asset URLs so it can be served from any base path.

## Controls

- Move: Arrow keys or `W` `A` `S` `D`
- Sonar pulse: `Space`
- Ink cloud: `Shift`
- Pause: `Esc` or `P`
- Menus: `Up`/`Down` or `W`/`S`, confirm with `Enter` or `Space`, back with `Esc`
- Mute: `M`

## Proof Capture

```bash
npm run build
npm run proof
```

The proof script serves the production build from a non-root path and writes the required screenshots and `.webm` clips to `proof/`.
