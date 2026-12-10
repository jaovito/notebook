# iPad writing check

Use the iPad Air M3 and Apple Pencil Pro on the same private Wi-Fi as the development Mac. Use a practice page with fictitious marks.

## Open the build

On the Mac, build the current workspace and start the HTTPS device server. On macOS, `ipconfig getifaddr en0` reports the address when Wi-Fi uses `en0`; substitute the actual Wi-Fi interface if needed.

```sh
bun run build:web
DEVICE_BIND="$(ipconfig getifaddr en0)" bun tooling/device/serve.ts --temporary-certificate
```

Open the printed HTTPS address in Safari. The server reads the compiled app and exposes a read-only readiness check. A rebuilt app is available on the next online load once its service worker activates. Keep the Mac awake for the online portion of the test.

Safari may offer a temporary exception for the writing trial. For installation, Web Crypto and offline checks, use an HTTPS origin trusted by the iPad. The server also accepts an existing certificate via `DEVICE_TLS_CERT`, `DEVICE_TLS_KEY`, and an optional matching `DEVICE_HOSTNAME` in place of `--temporary-certificate`.

If using the generated certificate, open the printed **public profile** link in Safari and allow the download. In Settings → Profile Downloaded (or General → VPN & Device Management), compare the certificate name and SHA-256 fingerprint with the Mac terminal. Install the matching profile, then enable it in General → About → Certificate Trust Settings. The leaf is valid for one day; its issuing key is discarded on startup. Remove the profile after testing under General → VPN & Device Management and stop the Mac server with Ctrl-C. [Apple certificate trust](https://support.apple.com/en-us/102390)

## Test account sync on private Wi-Fi

For a full-account trial, provision the local owner in a private terminal with `bun run owner:provision`. Set `DEVICE_BIND` to the Mac's private Wi-Fi IPv4 address and export `NOTEBOOK_WEB_ORIGIN="https://${DEVICE_BIND}:45443"`. Run `docker compose up -d --build --wait api`. Start the device server with `--with-sync --temporary-certificate` to serve the local API through the same HTTPS origin. Trust the matching certificate on the test device. Omitting `--with-sync` runs the writing and offline-vault trial. Restore the normal localhost origin by unsetting `NOTEBOOK_WEB_ORIGIN` and recreating the API after the trial.

For a separate local API, set `DEVICE_API_PORT` to its loopback port (default `3000`). If a device trial is already running, choose unused `DEVICE_PORT` and `DEVICE_PROFILE_PORT` values and use the new HTTPS port in `NOTEBOOK_WEB_ORIGIN`. Reuse the same HTTPS address to reopen the iPad's local vault.

## Record on-device evidence

Record the build revision or web asset hash, iPad model and screen size, iPadOS version, Pencil model, Scribble and hardware keyboard settings, orientation, and Safari or Home Screen mode. Repeat the interaction checks in both modes. For each observed failure, record exact steps, expected and observed results and, when useful, a recording of the test page.

| Check | Expected behavior |
| --- | --- |
| Write with palm resting before, during and after each stroke. Make 100 finger contacts across the page and toolbar. | Pencil adds ink. The page stays fixed; a finger can activate only the mode switch. |
| Draw dots, short letters and quick curves. Tap the mode button during a stroke. | Starts remain visible and contacts stay separate. The mode stays locked during the stroke. |
| Leave a finger down while switching to Navigate. Pan and pinch with fresh contacts; lock again mid-gesture. | The old contact stays inert. One fresh finger pans, two zoom. Locking stops movement. |
| Activate Keyboard explicitly, type, finish, then rotate, use Split View, and background and resume. | Editing opens only after the explicit action; the field closes and Write returns locked. The mode button remains reachable. Test Scribble and a hardware keyboard when available. |
| Inspect a PNG preview of real strokes and text. | The page crop, stroke positions and weights match the writing surface; predicted points do not persist. |
| Wait for local save; close, reopen and unlock in airplane mode. | The installed shell loads and recovers the last confirmed content. Record Safari and Home Screen results separately. |
| Use the app for a 60-minute study session. | Handwriting stays comfortable. Record session duration, observed latency or pauses, memory warnings, crashes and any lost edits. |

G0 awaits recorded hardware results for input, palm rejection, focus and viewport behavior. G1 additionally requires evidence of accurate ink and confirmed local persistence. Synthetic browser tests cover regressions in event handling.
