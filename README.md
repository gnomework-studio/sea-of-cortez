# Sea of Cortez — Ocean Discovery

A calm, kid-friendly (age 9) offline discovery and merge PWA celebrating the marine life, desert islands, and natural wonders of the **Sea of Cortez / Baja California**.

**Play online (or install to your Home Screen for 100% offline play):**
https://gnomework-studio.github.io/sea-of-cortez/

## Features
- **4 Starting Elements → 180 Discoveries**: Begin with `Water`, `Sun`, `Sand`, and `Air` and combine them through 328 recipes across 8 Baja categories (*Base, Sea, Plants, Shells, Fish, Giants, Shore, Baja*).
- **Illustrated Field Journal**: Every discovery unlocks an entry with custom SVG/emoji artwork, its recipe, and a kid-friendly 1–2 sentence Baja marine biology fun fact.
- **Progress & Milestone Celebrations**: Track progress (`4 / 180 discovered`) with confetti celebrations and Baja Explorer ranks at 25, 50, 75, 100, 125, 150, and 180.
- **Smart Hint System**: Reveals one craftable undiscovered combo and recharges calmly every 3 minutes.
- **Touch-First for Android Portrait & Landscape**: Responsive layouts for phones (portrait & landscape) and tablets, big tap targets, pointer-event drag-and-drop, tap-to-spawn, and double-tap to duplicate. No timers, no fail states, and no hover-dependent UI.
- **100% Offline PWA**: Zero CDNs, remote fonts, or runtime network calls. All code, SVG art, icons, and local WAV sound effects are bundled by Vite and precached by the auto-generated Service Worker (`dist/sw.js`). Calls `navigator.storage.persist()` on first launch and protects game reset behind a 3-second continuous long-press in Settings.

## Development

```bash
npm install
npm run dev      # Start Vite dev server
npm test         # Run Vitest unit tests (combine engine, recipe reachability, save migration, PWA storage)
npm run build    # Type-check + build production bundle and dist/sw.js
npm run preview  # Preview built production PWA locally
```

## Extending Discoveries
1. Add your new discovery entry to `ELEMENTS` in [`src/data/elements.ts`](src/data/elements.ts) (and optional custom SVG body in [`src/assets/svgIcons.ts`](src/assets/svgIcons.ts)).
2. Add one or more `[ingredientA, ingredientB, resultId]` rows to `RECIPES` in [`src/data/recipes.ts`](src/data/recipes.ts).
3. Run `npm test` to verify 100% BFS reachability and zero recipe conflicts.
