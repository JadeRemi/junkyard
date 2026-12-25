# Sources of imported models

Only the shapes of an imported model are used. Its textures and materials are removed by
`scripts/assets/strip-glb.mjs` before anything is written to `public/models/`; the original download
stays in `assets-src/`, which is not part of the repository.

| File | From | Author | Licence | Fetched | SHA-256 of the download |
|---|---|---|---|---|---|
| `public/models/turret.glb` | [Sci-Fi Rotary Turret](https://opengameart.org/content/sci-fi-rotary-turret), `turret.zip` → `turret/turret.glb` | David W CG | CC-BY 4.0 | 2026-12-25 | `db55642d79263152aa7cb6748cdffa14e7e5e9c60000d1122aac94aa0c112794` |

To convert again: `node scripts/assets/strip-glb.mjs assets-src/models/sci-fi-rotary-turret.glb public/models/turret.glb`.

Changes made to the turret: textures and materials removed; scaled to 0.6 m across; finished in the
game's own worn-metal materials; a mounting ring, sensor pod, feed box, barrel shroud, clamp and
muzzle brake added in code (`src/vehicle/turretrig.ts`).
