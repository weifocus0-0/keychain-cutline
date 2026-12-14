# Keychain Cutline

**Turn any image into a print-and-cut acrylic keychain file in 30 seconds** — cut line, keyring hole and true millimetre sizing included. Free, open source, and it runs entirely in your browser: your artwork never gets uploaded anywhere.

> 中文说明见 [README.zh-CN.md](README.zh-CN.md)

## What it does

1. Drop in an image (transparent or white background, PNG/JPG — paste works too)
2. It finds the subject, removes the background and traces a smooth outline
3. Adjust the outline offset (巡边) in millimetres, set the finished size, drag the keyring hole where you want it
4. Export a layered SVG at true size: **print layer** (your artwork, clipped to the outline) + **cut layer** (red outline and hole), ready for LightBurn, CorelDRAW or Illustrator

Warnings are built in for the two ways keychains actually fail: a hole wall that's too thin and will snap, and detached islands that would fall off after cutting.

## Why

Making acrylic keychains usually means tracing outlines by hand in CorelDRAW/Illustrator/LightBurn — offsetting, smoothing, adding the hole, checking sizes, for every single design. Full laser editors exist, but they're heavy tools you have to learn. This does one job, in one browser tab, with no account and no install.

## Run it

It's a static page — no build step, no server.

```bash
git clone <this-repo>
cd keychain-cutline
# open index.html, or serve it:
python3 -m http.server 8000
```

**Live demo:** https://weifocus0-0.github.io/keychain-cutline/

## Roadmap

- [x] v0.1 — single image → cut line + hole + layered SVG / transparent PNG
- [ ] v0.2 — batch import + sheet nesting (300×200 / A4 / 600×400 mm) + DXF export
- [x] AI background removal for photos (in-browser ORMBG, Apache-2.0)
- [ ] Double-sided mirror print layer, text keychains
- [ ] v1.0 — more UI languages, template shapes, offline PWA

## How it works

Pure front-end JavaScript, zero dependencies. Background removal uses the alpha channel or a border flood-fill against the sampled background colour (so same-coloured areas *inside* your artwork survive). The outline offset is a distance-transform dilation of the subject mask, which stays robust on concave shapes where polygon offsetting breaks. Contours are traced, simplified (Douglas–Peucker) and emitted as smooth Bézier paths.

## Contributing

Issues and PRs welcome — especially real-world test files that produce a bad cut line. Please attach the image and the settings you used.

## License

MIT — see [LICENSE](LICENSE). Third-party components: see [NOTICE](NOTICE).

## Demo

![Demo: artwork with generated cut line](assets/demo.svg)
