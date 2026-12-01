# GetThere: live CTA train and bus widgets for Android

GetThere puts your train or bus on your home screen: a widget draws your line running into your stop, with every train (or bus) on it where it is right now, so you watch it come closer, plus a countdown that ticks every second. It's made to sit next to the Transit app: tapping a widget opens Transit.

It's also a full live map of Chicago where every 'L' train and CTA bus moves as it runs (open the GetThere app).

`GetThere.apk` is the installable app; `build-apk.ps1` writes it into this folder (it isn't kept in the Git repository, see *Rebuilding the APK*). **Version 1.4.0** saves the route you pick, not just where you start and end, and a widget can be made from a saved route in one tap; a widget's countdown also no longer runs on below zero ("−0:12") when a train is due. Version 1.3.0 added trip planning: type where you start and where you're going (an address, a place, a station or a stop) and choose from the train and bus routes, like Google Maps; save a trip with your own note ("Trip from work to home"). Widgets can now be set up from a trip, with the station you get on, the station you get off, and your note shown on the widget. Version 1.2.0 was a redesign: a "platform sign" look (black and white like a CTA sign, colour only for the lines, times in Big Shoulders, the typeface made for Chicago), larger touch targets, clearer text contrast, and a new app icon. Everything else works as in 1.1.0; it installs over it and keeps your keys, saved stops and widgets.

## The widgets

| Widget | Size | What it shows |
|---|---|---|
| **Train approaching** | 4×2 (stretch it wider or taller) | Your line with its colour bar ("Red Line to Howard") and your stop ("Belmont"). The stations before yours run left to right into your stop; each train sits where it is with its minutes above it ("5 min"), the next one highlighted. A ticking countdown to the next train, "then 10, 15 min", and how many stops away it is. |
| **Countdown** | 2×2 | The next train or bus in big numbers (ticking), a small strip of the line with it on it, and "1 stop away". |

Both work for **'L' trains** and **buses** (buses need your Bus Tracker key, see section 2).

**Add one:** touch and hold an empty spot on your home screen → **Widgets** → **GetThere** → drag *Train approaching* or *Countdown* onto the screen. The setup screen opens:

1. **Start from a route** (optional): tap a route you saved in the Trip tab and the next steps fill themselves in (for a route with a change, you pick which ride the widget shows). Or type where you start and where you're going and pick the route you take.
2. **Train or bus.**
3. **Where you get on:** search ("Belmont", "Clark & Diversey"), tap **Stops near me**, or pick one you starred in the GetThere map.
4. **Which way you're going:** e.g. *Red Line to Howard* (comes in from Fullerton) or, for the 22 bus, *Northbound to Howard*.
5. **Where you get off** (optional): any station or stop after yours in that direction. The widget then reads "Belmont to Jackson".
6. **Note** (optional): any text up to 60 characters, e.g. "Trip from home to work". The big widget shows it next to the line's name (a long note gets a second line when the widget is tall enough); the small one shows it as its title.
7. **Look:** Auto / Dark / Light, and whether a tap opens **Transit** or the **GetThere map** at your stop.

On the phone the setup screen shows a live preview of the widget with real CTA data before you add it, at the size it will have on your home screen. To change a widget later, touch and hold it → **Edit** (Android 12+), or remove it and add it again. Want both directions? Add two widgets.

**How fresh it is:** while your screen is on, widgets refresh about once a minute; tap the refresh arrow (top right of a widget) and it refreshes now, then every ~20 seconds for 3 minutes. The countdown ticks by itself in between; the widget also refreshes just before it would reach zero, so it turns to "Due" instead of counting below zero. With the screen off nothing runs, and the widget catches up the moment you turn the screen on (a countdown that ran out meanwhile is redrawn first, from the last times it had). CTA itself only reports a train's position about every 20 seconds and a bus's about every 30.

---

## 1. Install on your phone

**Without a cable:** copy `GetThere.apk` to the phone (Google Drive, Quick Share, email to yourself…), tap it, allow *Install unknown apps* for the app you opened it from when Android asks, then tap **Install**. If Play Protect warns about an unknown app, tap **More details → Install anyway**.

**With USB debugging on:**

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r GetThere.apk
```

Because the APK is signed with the same key every time (`android/keystore/`), future versions install as updates and keep your keys and saved stops.

## 2. Trains work right away; buses need a free key

**Trains** move as soon as you open the app. Without a key, GetThere reads the same public feed CTA's own Train Tracker map on transitchicago.com uses. That feed isn't an official API, so CTA could change it; adding your own Train Tracker key (below) switches GetThere to CTA's official train feed.

**Buses** need your own free **CTA Bus Tracker API key**:

1. Open [Bus Tracker](https://www.ctabustracker.com/) and create a free account (or sign in).
2. Open the **Developer API** page (<https://www.ctabustracker.com/dev-account>) and request a key. CTA's instructions: <https://www.transitchicago.com/developers/bustracker/>.
3. CTA may take a little while to activate the key. Once it's active, open GetThere → **Settings** (the sliders button at the right of the search bar) → **Bus Tracker key**, paste it, and tap **Save**. GetThere checks it with CTA right away ("Key works. Buses are on.").

**Train Tracker key (optional):** apply at <https://www.transitchicago.com/developers/traintrackerapply/>; CTA emails it to you. Paste it in Settings the same way. With it, station boards also list scheduled departures, and GetThere uses CTA's official feed. If CTA ever rejects the key, GetThere quietly goes back to the public feed for trains.

Both keys stay on your phone. The Bus Tracker key allows 100,000 requests a day, far more than GetThere uses.

## 3. Using it

| Where | What you can do |
|---|---|
| **Map** | Trains in their line colours, buses as plain badges with the route number (white at night, black by day). A small arrow on each shows which way it's going. Between CTA's reports (about every 20 s for trains, 30 s for buses) each vehicle glides along its own track or route, so you see it move instead of jump. |
| Tap a **train or bus** | Its destination, run or bus number, whether it's delayed, how full a bus is (when CTA reports it), and its next stops with times. **Follow** keeps the map on it; dragging the map stops following. For a bus, **Pin route** keeps that route on the map. |
| Tap a **station** | Live arrivals grouped by line and direction, the lines that stop there, and accessibility. The star saves it. Tap an arrival to jump to that train. |
| Tap a **bus stop** (zoom in to see them) | Live arrivals for every route at that stop. The star saves it. |
| **Layers** (stack button, or tap the *Live* status under the search bar) | Turn trains or any of the eight lines on/off. *Buses around you* shows every bus on the routes crossing the screen once you zoom in a little; *Pinned routes* are always shown, at any zoom. |
| **Search** | Stations ("Clark/Lake"), bus routes ("22", "Ashland") and bus stops ("Clark & Diversey"). Picking a route pins it and shows its buses. |
| **Trip** | From / To: an address ("233 S Wacker"), a place ("Wrigley Field"), an 'L' station, a bus stop or *Your location*. Leave now, depart at or arrive by a time. Each route shows its trains, buses and walking; tap one for every step, with live times for your first train or bus. **Show on map** draws it; **Save route** keeps that route with your note (on the Saved tab; tapping it later finds it again with today's times, and a widget can be made from it). Station and stop panels have a **Directions** button. |
| **Nearby** | The closest 'L' stations and bus stops with their next arrivals: around you (tap *Use my location*) or around the middle of the map. |
| **Saved** | Your saved routes, your starred stations and stops with live arrivals, and your pinned bus routes. |
| **Settings** (sliders button) | Dark / Light / Auto theme, your CTA keys, and where the data comes from. |

The **Android back button** closes whatever is on top (search, a panel, a page) before leaving the app. While GetThere is in the background it stops asking CTA for updates.

## 4. Where the data comes from

- **Live positions and times:** CTA Train Tracker and Bus Tracker. The map asks for trains every 10–15 s and for buses every 15 s, only while it's on screen. Widgets ask about once a minute while the screen is on: one request per line (trains) or per 10 stops (buses), however many widgets you have.
- **Lines, stations and stops:** CTA's published schedule (GTFS), bundled in the app (`android/app/src/main/assets/web/data/`). Refresh it when CTA changes routes (see below).
- **Map:** OpenFreeMap (OpenStreetMap data), loaded as you move around.
- **Trip planning:** [Transitous](https://transitous.org) (free, community-run, built on CTA's schedule and OpenStreetMap; sources: <https://transitous.org/sources/>). When you plan a trip, the addresses you type and the two points of your trip go to Transitous; nothing else does. Widgets never ask it anything. Transitous is for open-source apps, which is why GetThere's code is published.
- GetThere talks only to those CTA servers, the map server and (for trips) Transitous. It has no account, no analytics, and sends nothing about you anywhere else. Your location is used only to put you on the map or start a trip, and only after you allow it.

Data provided by Chicago Transit Authority. GetThere is not affiliated with or endorsed by CTA.

---

## Rebuilding the APK

Needs a Java 17+ JDK and the Android SDK (Gradle 8.10.2, AGP 8.7.3, Kotlin 2.1.0).

```powershell
powershell -ExecutionPolicy Bypass -File .\build-apk.ps1
```

That writes a fresh `GetThere.apk` here. Raise `versionCode` in `android/app/build.gradle` for each release you install over an older one.

**Back up `android/keystore/` and `android/keystore.properties`.** They are the app's signing key. A rebuild signed with a different key can't update the installed app; you'd have to uninstall it, which deletes your keys and saved stops. Both stay out of Git on purpose: a fresh clone has neither, and its build is signed with Android's debug key instead (it installs fine, but can't update a copy signed with the release key).

## Refreshing the map data

```powershell
node tools/build-static.js
```

Downloads CTA's schedule (about 50 MB), and rewrites `rail.json` (8 lines, 143 stations), `bus.json` (124 routes, 10,600+ stops), and for the widgets `rail-dirs.json` (which stations a train passes on its way into each station, each direction) and `bus-patterns.json` (each route's stop order). Rebuild the APK afterwards. Widgets you already placed keep the stops they were set up with; edit them to pick up changes.

## Trying it on the PC

```powershell
node tools/serve.mjs
```

Then open <http://localhost:5179>. It's the same app, with the PC answering the app's CTA requests. For testing without real keys, enter **DEMO** as a key on the PC only: Bus Tracker key DEMO gives simulated buses driving the real routes, and Train Tracker key DEMO runs the official-API code path on live train positions. (DEMO does nothing in the phone app.)

The widget setup screen runs there too: <http://localhost:5179/widget.html> (without the phone it can't show the live preview or add a widget).

Tests for the feed parsing, time zones, track geometry and vehicle motion:

```powershell
node --test tools/test.mjs
```

Widget tests (which trains count as coming to your stop, how far away they are, bus key errors, reading what the setup screen saves, and when the widget timer must be back so a countdown never shows time below zero). They also draw every widget as a picture: open `android/app/build/widget-previews/index.html` afterwards. They run in `android/` with `JAVA_HOME` set to a Java 17+ JDK:

```powershell
.\gradlew.bat testReleaseUnitTest
```

## Design

[DESIGN.md](DESIGN.md) is the design's source of truth: the direction, the type scale, the colours for both themes, corner radii, motion, icons, the logo, and the rules from the design skills it follows (each quoted word for word). Fonts: Big Shoulders and Barlow Semi Condensed, both under the SIL Open Font License (license files next to them in `assets/web/fonts/`).

Two checkers keep the code in line with it:

```powershell
node tools/verify-design.mjs --selftest
```

breaks each design check on purpose and fails unless every one notices (the plain run, `node tools/verify-design.mjs`, also wants `--skills`, `--snapshot` and `--manifest` folders that only exist on the PC where the redesign was made). `tools/ui-audit.js` checks what the browser actually draws: start `node tools/serve.mjs`, open <http://localhost:5179>, and in the browser console run `const a = await import('/__audit.js'); await a.tour('dark'); a.summary()` (`a.selftest()` breaks each of those checks on purpose).

## Project layout

```
android/                               Gradle project
  app/src/main/java/com/getthere/app/
    MainActivity.kt                    WebView shell for the map: location permission, back button, insets, theme, keys for widgets
    AppWeb.kt                          serves the web pages from the APK; CtaProxy.kt answers their /api calls (CTA only); Http.kt
    widget/Model.kt, Feeds.kt          widget settings; which trains/buses are coming to your stop and how far (plain Kotlin)
    widget/Track.kt                    draws the line with the vehicles on it (same code for the phone and the PC previews)
    widget/WidgetViews.kt              the home-screen layouts: texts, countdown, picture, taps
    widget/WidgetEngine.kt             fetching, the once-a-minute refresh while the screen is on
    widget/Widgets.kt                  the two widgets and the refresh receiver
    widget/WidgetSetupActivity.kt      the setup screen (widget.html) with its live preview
  app/src/main/res/layout/widget_*.xml widget layouts; res/xml/widget_*_info.xml sizes and picker previews
  app/src/test/                        widget tests and saved CTA replies (fixtures)
  app/src/main/assets/web/             the web pages
    index.html, css/app.css            the map
    widget.html, js/widget.js, css/widget.css   the widget setup screen
    js/main.js                         start-up, polling, the animation loop, map taps
    js/map.js                          MapLibre map: basemap styling, lines, stations, stops, vehicle icons
    js/fleet.js                        vehicle state and motion between reports
    js/geo.js                          track geometry: snapping a move onto the line it runs on
    js/feeds.js                        CTA replies -> GetThere's own records (trains, buses, arrivals)
    js/api.js                          which CTA feed to ask, with or without your keys
    js/screens.js                      sheets and pages: vehicle, station, stop, layers, search, Nearby, Saved, Settings
    js/trip.js                         trip planning: Transitous addresses and routes in GetThere's terms; stations ahead on a line
    js/places.js, tripview.js          the From / To fields with suggestions; route cards (shared with the widget setup)
    js/trippage.js                     the Trip tab
    js/data.js, store.js, ui.js, app.js
    data/*.json                        bundled lines, stations, routes, stops, stop orders (from tools/build-static.js)
    lib/maplibre-gl.*                  MapLibre GL JS 4.7.1 (BSD-3-Clause)
    fonts/                             Big Shoulders and Barlow Semi Condensed (SIL Open Font License)
tools/
  build-static.js                      CTA schedule -> data/*.json
  serve.mjs                            run the app on a PC (with DEMO keys for testing)
  test.mjs                             unit tests
  verify-design.mjs                    design checks that need no browser (see Design)
  ui-audit.js                          design checks in the browser, served by serve.mjs at /__audit.js
DESIGN.md                              the design: direction, tokens, rules
build-apk.ps1                          build GetThere.apk
LICENSE                                MIT, for GetThere's own code
```

## License

GetThere's own code is under the [MIT License](LICENSE). What it bundles or uses keeps its own terms:

- **MapLibre GL JS 4.7.1:** BSD-3-Clause (`android/app/src/main/assets/web/lib/maplibre-gl-LICENSE.txt`).
- **Big Shoulders and Barlow Semi Condensed:** SIL Open Font License 1.1 (the `*-OFL.txt` files in `assets/web/fonts/`).
- **Lines, stations and stops** (`assets/web/data/*.json`): made from CTA's published schedule. Data provided by Chicago Transit Authority under its developer terms (<https://www.transitchicago.com/developers/>); not covered by the MIT License.
- **Map:** © OpenStreetMap contributors (ODbL), served by OpenFreeMap. **Trip plans:** Transitous and its sources (<https://transitous.org/sources/>).
- [DESIGN.md](DESIGN.md) quotes short rules, each credited where it appears, from four MIT-licensed design skill repositories: samber/cc-skills, Moddingflow/better-design, jakubkrehel/make-interfaces-feel-better and kaankiziltug/logo-design-skill.
