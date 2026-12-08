# Notice and credits

The code and text in this repo are MIT licensed (see LICENSE). It depends on the third-party parts below, each under its own licence.

## Installed by `npm install` in `lib/qa/` (not bundled)

| Package | Licence | Used for |
| --- | --- | --- |
| puppeteer-core | Apache-2.0 | driving Chrome for screenshots, captures and checks |
| pngjs | MIT | composing contact sheets |
| axe-core | MPL-2.0 | optional accessibility scan in the QA helpers |

## Tools the scripts call if present (not bundled)

- Google Chrome or Chromium.
- ffmpeg (LGPL or GPL, depending on the build).
- Python 3 with Pillow (contact sheets).
