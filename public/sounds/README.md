# Sounds

The game plays recordings from this folder; it generates none. `src/audio/sounds.ts` lists every
sound and the file names it looks for here. A file that is missing is silent — nothing else changes.

- 44.1 or 48 kHz, 16 bit or better. Ogg Vorbis or Opus at a rate that leaves no artefact, or FLAC.
- Loops must loop: the end runs into the start with no click.
- Several files for one sound are variants; one is drawn each time, at a pitch and loudness of its own.
- Every file here was found under a licence that allows it, or made with our own tools: its source, author and licence are in `SOURCES.md` at the top of the repository.
