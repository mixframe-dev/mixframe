# Hosting this website

`npm run build:demo` puts what a static host needs into `demo-dist`. By default that is the demo alone. With one setting it is the whole website, and `npm run build:site` turns that on whatever the settings say:

|                 |                              |
| --------------- | ---------------------------- |
| `/`             | The product                  |
| `/app/`         | The app itself               |
| `/sdk/`         | For people who build with it |
| `/start` and on | These guides                 |

Nothing of this is in the package or in the app: they never build the website.

## Settings

Set these in the environment of the build, or in `.env`. The environment wins.

| Setting          | What it does                                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOCS_SITE`      | `true` builds the website and the guides. Without it, the demo alone — unless `npm run build:site` passes `--site`                                                               |
| `DOCS_SHOTS`     | `true` takes [the pictures](#the-pictures) anew. Without it, those in the repository are used                                                                                    |
| `DOCS_BASE`      | The folder the site is served from, such as `/mixframe/`. Empty for the root of a domain                                                                                         |
| `DOCS_APPS`      | Which apps to offer: any of `macos`, `windows`, `linux`, `ios`, separated by commas                                                                                              |
| `DOCS_APPS_FROM` | Where they come from. Empty: they are built now. A folder: ready ones in it. `github:owner/repo`: the files of its latest release, or of one tag with `github:owner/repo@v1.2.0` |

The first page and [the page about the app](./desktop.md) show a download for each app that was asked for, and no trace of them otherwise. If one can't be had, the build stops and says why, so a site never goes out without a download it should have.

```sh
npm run build:site                                     # website, guides and app, whatever .env says
DOCS_SITE=true npm run build:demo                      # the same, by the setting
DOCS_SITE=true DOCS_APPS=macos npm run build:demo      # and the Mac app to download, built first. Needs a Mac
npm run dev:docs                                       # the pages alone, reloading while you write
```

::: warning An app is built on its own system
The ones for Mac, iPhone and iPad need a Mac, the one for Windows needs Windows. A host that builds on Linux, as Render does, can't make them. Let GitHub build them, as below, and link to them.
:::

## GitHub Pages

`.github/workflows/site.yml` builds each app on a machine of its own kind, then the site with all of them in it, and publishes that with every push to `main`. It does nothing until you switch it on:

1. Under Settings, Pages, choose **GitHub Actions** as the source.
2. Under Settings, Secrets and variables, Actions, Variables, add `DOCS_SITE` with `true`, and `DOCS_SHOTS` with `true` for fresh pictures each time.
3. For downloads, add `DOCS_APPS` there too, such as `macos,windows`.

The address is filled in for you. Building apps takes a while, up to half an hour for the Mac, and uses minutes of your GitHub plan in a private repository. Without `DOCS_APPS` the site takes a few minutes.

With [Apple's secrets](./desktop.md#build-it-by-hand) in place the Mac app is signed. Without them people have to allow it once in System Settings.

`ios` makes an app for registered devices of your team only, and needs a signing setup on the machine that builds it, so it isn't part of the workflow. Build it on your Mac.

## Render, Netlify, Cloudflare Pages and others

|                   |                                |
| ----------------- | ------------------------------ |
| Build command     | `npm ci && npm run build:demo` |
| Folder to publish | `demo-dist`                    |
| Environment       | `DOCS_SITE=true`               |

For downloads, set `DOCS_APPS=macos,windows` and `DOCS_APPS_FROM=github:owner/repo`. The page then links to the files of that repository's latest release. The workflow "App" makes such a release for each tag that starts with `v`:

```sh
git tag v0.37.0 && git push origin v0.37.0
```

The repository has to be public for people to download from its releases.

## The pictures

Every picture on the website is the editor at work, taken by `scripts/shots.mjs` from the app that was just built. With `DOCS_SHOTS=true` that happens in each build and takes about a minute, so the pictures never fall behind the product. The repository stays as it is.

They are taken with Chrome, or with the browser that `npx playwright install chromium` gets. Where neither runs, the build says so and uses the pictures in `docs/public/shots`. To renew those:

```sh
npm run make:shots
```

What is in a picture is set in the same script: it opens the sample film, runs commands and waits until the window is still. The assistant's answer there comes from a script, since a build has no model to ask; the edit it makes is a real one. If a change to the editor breaks a step, the script stops and names it.

## The film

Half a minute of *Sprite Fright* comes with the repository, for the app and the pictures. The whole film is too big for it. To offer that as well, put the reels in `demo/public` before the build, with `node scripts/cut-film.mjs <the film as WebM>`. `node scripts/cut-sample.mjs` makes the short cut from those.
