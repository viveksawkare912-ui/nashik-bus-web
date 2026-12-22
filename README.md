# Nashik Bus (web / iPhone)

**Open: https://viveksawkare912-ui.github.io/nashik-bus-web/**

Citilinc city buses in Nashik: plan a trip from where you are, see buses live on the map, and check you're at the right stop.

## iPhone
1. Open the link above in **Safari**.
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Open **Nashik Bus** from the Home Screen and allow location when asked.

Android users can install the APK app instead.

> **Unofficial app.** Not made by, linked to or endorsed by Citilinc / NMPML. It shows the same public bus information as Citilinc's own website; times can be wrong, so check at the stop. See [DISCLAIMER](DISCLAIMER.md), [PRIVACY](PRIVACY.md), [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md). Citilinc / NMPML: to request changes or removal, open an issue here.

This repo only holds the built web files. They are published automatically from the main project with `tools/build_web.sh`.
Bus data comes straight from Citilinc's public service; maps and walking paths from OpenStreetMap. Nothing about you is sent anywhere else.

## Shared learning robot
`.github/workflows/learn.yml` runs every 30 minutes (05:30–23:00 IST). It measures how every running Citilinc bus compares with its timetable and publishes delay statistics to the `data` branch (`stats.json`), which the app downloads. It stores no personal data: no driver names or vehicle numbers.
