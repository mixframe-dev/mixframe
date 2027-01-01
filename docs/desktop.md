# The desktop app

All the editors for Mac, Windows, Linux, iPad and iPhone, with a page in front to choose from, made with [Tauri](https://tauri.app). The page is the same code as on the web; `app/src-tauri` adds a window, menus and the disk. It draws with the web engine of the system: WebKit on Apple's systems and Linux, WebView2 on Windows.

<Downloads />

## Where things are

```text
Movies/Mixframe/My film/
  My film.mixframe    the project, which says which editor it is for; double-click to open it
  Media/             what was recorded or generated for it
  Backups/           the last 20 versions, one every ten minutes of work at most
```

- **Footage stays where it is** and is never copied. The project keeps its path, and the way there from the project, so moving both together or a disk with another name breaks nothing. What can't be found is offered under Project, Manage media.
- **On iPad and iPhone** what you choose is copied into the project, because the system takes access to other places away again. Projects and exports are in the Files app.
- **On Windows** files dropped on the window are copied into the project. Choosing them with Import leaves them where they are.
- **Media is read in pieces** of 4 MB at most, and exports are written while they are made. The length of a film doesn't matter for memory.
- **A save is whole or not at all**: it is written beside the old file and then put in its place.
- **Keys** for AI services are in the Keychain, the Credential Manager or the Secret Service.
- **The page never names a path.** It can read only media that the person chose or that the open project names.

## Make it with one command

```sh
npm run make:app            # for the computer you are on
npm run make:app:macos      # .app and .dmg, for Apple silicon and Intel
npm run make:app:windows    # an installer
npm run make:app:linux      # .deb and .AppImage
npm run make:app:ios        # needs Xcode, CocoaPods and APPLE_DEVELOPMENT_TEAM; `-- --simulator` needs no team
npm run dev:app             # opens it, and reloads with every change
```

It checks what is needed, offers to install Rust, gets the packages, builds, and puts the result in `artifacts/app`. `-- --yes` installs Rust without asking. `-- --quick` builds the Mac app for this Mac's own processor only, in about half the time. An app can only be made on its own system; the GitHub workflow makes them all.

## Build it by hand

You need [Rust and what your system asks for](https://v2.tauri.app/start/prerequisites/), and for Apple's systems a Mac with Xcode.

```sh
npm install && npm --prefix app install
cd app
npm run dev                 # with reloading
npm run build               # .app and .dmg, .exe and .msi, or .deb and .AppImage
npx tauri ios init          # once
npx tauri ios dev           # on a simulator or a connected device
npx tauri ios build         # needs a developer team: set APPLE_DEVELOPMENT_TEAM
```

`.github/workflows/app.yml` builds it for Mac and Windows, and checks that it compiles for iOS. For a tag that starts with `v` it makes a release with them. Without a certificate the Mac app is signed for nobody in particular: it runs, but after a download macOS wants a yes under System Settings, Privacy & Security. With the secrets `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` it is signed and checked by Apple.

It needs macOS 14 with Safari 26, iOS or iPadOS 26, or Windows 10. `npm test` in `app/` tests the disk part anywhere, and the whole app on Linux with `webkit2gtk-driver`.
