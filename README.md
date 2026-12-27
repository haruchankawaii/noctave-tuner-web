# Noctave Tuner Web

Precision offline-first Swiss-design instrument tuner built with **pure TypeScript**, **Web Audio `AudioWorklet`**, and **zero runtime dependencies**.

Live target domain: **https://noctave-tuner.tveniu.com**

## Highlights

- **100% Client-Side & Static:** Zero backend server, zero audio upload, zero tracking, zero ads. Deployable as pure static assets on Cloudflare Workers Static Assets with unlimited free static requests & bandwidth.
- **Real-Time 60 Hz FFT-YIN Pitch Engine:** Dedicated zero-allocation `AudioWorklet` running anti-aliased FIR decimation, $O(N \log N)$ Radix-2 FFT-YIN with 2-pass parabolic dip selection, half-lag subharmonic guard (preventing high-E octave-down locks), adaptive room-noise gate, and 5-frame velocity-adaptive smoothing.
- **Swiss International Design:** Matte obsidian `#0B0B0C` canvas, `1px` architectural hairlines, 41-tick non-linear vernier ruler with GPU `translate3d` needle, fixed-height zero-CLS static headstock stage, smooth mechanical page/tab/drawer transitions, and `Reduced meter motion` that preserves menu animations.
- **67+ Built-In Tunings + Custom Builder:** 6/7/8/9-string electric guitar, acoustic, classical, 12-string courses, 4/5/6-string bass, soprano/concert/tenor/baritone ukulele, violin, viola, cello, double bass, mandolin, banjo, and chromatic.
- **Studio Acoustic Reference Audio (CC0):** Clean, pitch-calibrated **Meta Steel Guitar (CC0-1.0)** open-string plucks lazy-loaded on tap and pitch-shifted cleanly via Web Audio API for any tuning and A4 calibration (`380–500 Hz`).
- **Setup Workbench:** Intonation (Open → Fret 12 saddle guidance), Tuning Stability drift scan, String Tension calculator (SI / Imperial), and Local Instrument Profiles.
- **Offline PWA:** Works offline after first visit via Service Worker caching and `localStorage`.

## Development

```bash
npm install
npm run dev
```

## Verification & Build

```bash
npm run typecheck
npm test
npm run build
```

## Deploy to Cloudflare (`noctave-tuner.tveniu.com`)

Configured via [`wrangler.jsonc`](./wrangler.jsonc) as pure **Cloudflare Workers Static Assets** (no server script → unlimited static requests & bandwidth on the Free Plan):

```bash
npm run deploy
```

Or connect this GitHub repository directly in **Cloudflare Dashboard → Workers & Pages → Create → Import a repository** with build command `npm run build` and deploy command `npx wrangler deploy`.

## Support

If you find Noctave Tuner useful, you can support development on Ko-fi:

- https://ko-fi.com/ibrakaslana

## License

This project is licensed under the **PolyForm Noncommercial License 1.0.0** ([`LICENSE`](./LICENSE)).

You are free to copy, study, modify, and redistribute this software for personal, educational, and non-commercial purposes, **but commercial use is not permitted**. See [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md) for bundled font and audio sample licenses.
