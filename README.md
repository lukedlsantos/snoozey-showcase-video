# snoozey-showcase-video

A Claude Code skill that turns a finished website into a short cinematic film: the real site in a browser frame on a dark stage, slow camera moves, one calm cursor and a phone shot.

## Who it is for

Web designers, agencies and freelancers who want a polished video of a finished site for a portfolio, a client handover or social posts.

## What it does

- Records the real site, not a mock-up. Every frame is its own capture on Chrome's virtual clock, so scrolling is smooth and no frame repeats.
- Captures at 3x pixel ratio and renders 4K at 60 fps, plus a 1080p copy for sharing.
- Keeps one calm cursor: one glide to each target, then still, with a hand over links and cards.
- Runs the site's own animations at their real speed, and checks one pulse or marquee period against the live site.
- Hides the review tool, blurs prices unless told to show them, and starts the phone shot after the loader.
- Puts all site-specific choices in one `showcase.config.json`. The scripts never change per site. A validator checks the config without a browser.

## See it work

What you get when you use it:

- A film of about a minute: fade in, a slow push into the hero, a scroll through the sections with a hover held on one card, the site's signature section, a side angle, a phone shot over a blurred ghost of the desktop, then a fade out.
- Two files per version: `<site>-cinematic-v<N>-4k.mp4` and `<site>-cinematic-v<N>-1080p.mp4`. Earlier versions are kept.
- A contact sheet (`preview-sheet.jpg`) to check the cut before the long final render.

## Install

Clone the repo and copy the skill folder into Claude Code's skills folder:

```sh
git clone https://github.com/lukedlsantos/snoozey-showcase-video.git
cp -R snoozey-showcase-video/snoozey-showcase-video ~/.claude/skills/
```

To use it in one project only, copy it into `.claude/skills/` inside that project instead. Start a new Claude Code session so the skill is picked up.

The scripts that drive Chrome need a one-time install of their helpers:

```sh
cd ~/.claude/skills/snoozey-showcase-video/lib/qa && npm install
```

## Requirements

- Claude Code.
- Node 18 or newer, and a one-time `npm install` in the skill's `lib/qa` folder.
- Google Chrome or chrome-headless-shell. Set `CHROME_PATH` if it is in an unusual place.
- ffmpeg for the final render (`FFMPEG` if it is not on your PATH).
- Python 3 with Pillow, only for the preview contact sheet. Optional.
- Time and disk: the 4K render runs for a long time and writes many frames, so start it in the background.
- No API keys.

## Works with other skills

- [snoozey-design](https://github.com/lukedlsantos/snoozey-design): builds the site this skill films.

This skill works on its own with any site you can serve locally or reach by URL.

## Make it yours

Copy `showcase.config.example.json` to `showcase.config.json` in your working folder and set the sections, hovers, accent colour and anything to hide. The stage look (dark background, warm glow in your site's accent colour, grain) comes from the config and `scripts/stage.html`. A brand-free edition for partner agencies is available on request.

## Tests

One test file checks that the scripts parse, the example config validates, bad configs fail cleanly and the folder carries no personal paths.

```sh
python3 -m unittest discover -s tests -v
```

## More snoozey skills

Website skills:

- [snoozey-design](https://github.com/lukedlsantos/snoozey-design): design, build and check a website
- [snoozey-website-samples](https://github.com/lukedlsantos/snoozey-website-samples): five page styles, your picks, a local review hub
- [snoozey-quiet-minimal](https://github.com/lukedlsantos/snoozey-quiet-minimal): quiet minimal homepages
- [snoozey-seo](https://github.com/lukedlsantos/snoozey-seo): SEO and local SEO checks
- [snoozey-docs](https://github.com/lukedlsantos/snoozey-docs): proposals, one-pagers and decks

Other skills:

- [snoozey-reels](https://github.com/lukedlsantos/snoozey-reels)
- [snoozey-carousel](https://github.com/lukedlsantos/snoozey-carousel)
- [snoozey-captions](https://github.com/lukedlsantos/snoozey-captions)
- [snoozey-gtm](https://github.com/lukedlsantos/snoozey-gtm)
- [snoozey-capcut-editor](https://github.com/lukedlsantos/snoozey-capcut-editor)
- [snoozey-reel-copy](https://github.com/lukedlsantos/snoozey-reel-copy)
- [reanimate-snoozey](https://github.com/lukedlsantos/reanimate-snoozey)
- [snoozey-humanizer](https://github.com/lukedlsantos/snoozey-humanizer)

## Licence

MIT, copyright snoozey. Third-party parts keep their own licences; see [NOTICE.md](NOTICE.md).
