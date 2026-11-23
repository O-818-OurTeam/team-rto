# Team Time Clock (phone app)

A single-page attendance app. No server, no accounts. Data is stored in the browser (localStorage).

## Publish on GitHub Pages
1. Create a new GitHub repository (public).
2. Upload the files in this folder: `index.html`, `manifest.json`, `icon.svg`, `sw.js`, `README.md`.
3. Repository **Settings -> Pages -> Build and deployment**: Source "Deploy from a branch", branch `main`, folder `/ (root)`. Save.
4. After a minute the site is live at `https://<your-user>.github.io/<repo>/`.
5. Open that address on the phone. Then **Add to Home Screen** (iPhone: Share -> Add to Home Screen; Android Chrome: menu -> Install app / Add to Home screen). It then opens full screen and works offline.

## Open locally
Double-click `index.html`. It works, but offline install (home screen) needs the http(s) address above.

## Limits - please read
- Data lives only on that one device and browser. Phones do not sync with each other. Use **one shared phone or tablet** as the check-in device.
- Take regular backups: Team & rules -> Data -> **Download backup**. Restore with **Restore backup**.
- Clearing browser data / site data (or uninstalling the browser) erases everything.
- The manager PIN (Team & rules) only keeps casual users out of the manager tabs on a shared device. It is a deterrent, not security: the data is readable by anyone with access to the browser, and the PIN is stored in plain text in the backup.
