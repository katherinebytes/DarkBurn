# DarkBurn

[Website](https://darkburn.k8i.xyz) · [Latest builds](https://github.com/katherinebytes/DarkBurn/releases/latest) · [Report a bug](https://github.com/katherinebytes/DarkBurn/issues)

Offline design, job planning and experimental USB serial control for a ZING CO₂ cutter with a Ruida controller. This is an engineering preview. The physical cutter has not been connected or commissioned. Use the editor and simulator for evaluation. **Do not rely on this build for live cutting, physical framing or emergency protection.**

## Install

- **Linux Mint 22, 64-bit** — [Download the .deb](https://github.com/katherinebytes/DarkBurn/releases/latest/download/DarkBurn-Mint-amd64.deb), double-click it and choose Install Package. Open DarkBurn from the Graphics menu. The package manager can fetch missing libraries during installation. The [portable archive](https://github.com/katherinebytes/DarkBurn/releases/latest/download/DarkBurn-Linux-x64.tar.gz) can be extracted and run as `./darkburn` if GTK 3, WebKitGTK 4.1 and the other runtime libraries are already present. No system installation is required for that archive.
- **Windows x64** — [Installer](https://github.com/katherinebytes/DarkBurn/releases/latest/download/DarkBurn-Setup-x64.exe) or [portable ZIP](https://github.com/katherinebytes/DarkBurn/releases/latest/download/DarkBurn-Windows-x64-portable.zip). Extract the whole folder before opening `darkburn.exe`. The installer installs for the current user.
- **Mac** — [Universal ZIP](https://github.com/katherinebytes/DarkBurn/releases/latest/download/DarkBurn-macOS-Universal.zip) for Intel and Apple silicon. Extract it and put DarkBurn.app in Applications.

DarkBurn checks for updates by default every 24 hours while open. If a check is due while the app is closed, asleep or connected to a machine, it runs when DarkBurn is next open and disconnected. Use **Preferences → Recheck now** at any time while disconnected. The daily check can be turned off there. A saved opt-out stays off.

The update prompt shows the installed version and the available one. **Later** keeps the offer in Preferences until the next check. **Install and restart** saves your project before installing. Only the updater contacts GitHub for release information and downloads. No project files, presets or diagnostics are submitted. Updates need a disconnected machine, an explicit install confirmation and a matching signed version. A local revision is saved before installation. The Mint package update uses the system authorisation prompt. Portable copies need write access to their own folder. The public preview has no hardware validation.

Linux setup looks for `/dev/ttyUSB*` and `/dev/ttyACM*`. Missing account access is shown separately from a missing serial driver. Ask the computer administrator for serial access if needed. The app never changes device permissions.

## Getting started

- Open DarkBurn. The first project is an editable mountain sign. File → New project saves a recovery copy. Select Templates to insert parts.
- Use the left rail to draw. With an object selected, click an operation to reassign it. With nothing selected, the operation becomes the default for drawing. Hide a layer to exclude it from output. A lock only protects edits.
- Switch between Simple and Advanced at any time. Use Arrange for transforms, arrays and shelf nesting, Path for operations on vector paths and Edit for image processing. For freehand curves, select Pen, drag to add handles and press Enter to finish. Hold Space to pan. Tab toggles focus mode.
- File → Save project creates a portable `.darkburn` archive. The embedded drawing contains image data and text outlines. External fonts must be available to edit the text again. Save revision and Queue keep local snapshots. No queued job starts automatically.
- Select Connect laser → Use simulator for training. Its readings are artificial, independent of actual machinery. Diagnostics → Capture snapshot records an extended sample. Export report includes device identifiers, captured bytes, events and local project names. Review before sharing.
- All profiles start as templates without production parameters. Verify actual materials and machine settings independently. Material Studio stores versions, stock notes, photos and operation settings. Estimates use bounding area, nominal speeds and simplified travel. Unset speeds use illustrative timing only.

## Local logs

Open **View → Logs** or **Diagnostics → Logs**. The shortcut is **Ctrl+Shift+L** on Windows and Linux, **⌘⇧L** on macOS. The stop dialog also shows the last 20 events without resetting the latch.

- **ERR** records failures such as an unreadable controller response or a failed save. **WARN** covers retries, import warnings and partial snapshots. **INFO** covers routine activity.
- Filter by source, severity and current session. Search matches words across messages and details. Expand an entry for its date, local time and session. Freeze view holds the list still while recording continues.
- TXT and JSON save the matching entries, including rows below the visible list. Check for file names and device information before sharing. The full diagnostics report includes application history.
- Desktop builds keep the latest 2,000 events in local SQLite storage. Older plain-text entries appear as Legacy. Clear removes application logs through the displayed entry number after confirmation. The separate USB trace keeps raw traffic in memory.

## USB troubleshooting

Open **Machine setup → Diagnostics → USB & latency** with or without a controller. The scanner lists USB devices and serial ports separately. It never sends a test command when you plug something in.

- **Mac** checks IOKit and USB callout devices in `/dev`. Host counters cover every USB device. Look for a new address or enumeration failure during a reconnect. The serial driver needs macOS to enumerate the device first.
- **Windows** checks SetupAPI and USB serial or VCP entries in SERIALCOMM. A USB device without a COM port may need a driver. The Windows portable app does not install drivers.
- **Mint** checks USB tty nodes, sysfs, kernel driver names and the current user's access. Incomplete sysfs information is marked separately.

Confirm the correct port before choosing Identify. Once waits 500 ms. Balanced allows 500, 900 and 1500 ms. Patient allows 1000, 1800 and 2500 ms. Only silent card ID and range reads can repeat on the same handle. DarkBurn can retry a busy open when the same serial number and port details are still present. Cancel ends the attempt. A partial, mismatched or corrupt reply stops identification. Motion, live monitoring and job commands never use this retry policy. A missing optional register can leave an idle snapshot marked partial.

**Save USB log** writes local JSON with device identifiers, the last inventory, up to 256 connection events and 256 successful monitoring reads. Review it before sharing. Freeze view pauses the display only. Clear history resets the counters in DarkBurn and retains the current inventory. OS counters are unaffected.

## Stop and safety settings

The red **E-STOP · USB** button and F12 request a controller stop and latch DarkBurn. The keyboard accelerator applies while DarkBurn is active. **Use the physical emergency stop in an emergency.** A blocked computer, failed cable, buffered transfer, stalled firmware, unreliable position report or controller power fault may prevent timely stopping. Unplugging USB or quitting an app does not guarantee a stop. Resetting the software latch never restarts a job.

All checks is the startup default. Review permits a manual placement review in place of recent USB framing. Custom also permits explicitly reviewed open cut paths and multiple passes. Overrides expire after ten minutes, on disconnection, stop or restart. Changing measured limits or relaxing the preset requires the local configuration password. Change the initial password under Preferences. There are no accounts or roles.

Fixture zones use millimetres from the upper left of the canvas, expanded by the configured head radius and clearance. The edge setback is a separate measured head-centre limit. The app checks straight travel between planned points, including approach from the reported head position for live jobs. The rectangular and convex-hull frame previews include visible output geometry and optional margin. The frame animation is illustrative. Live framing requests XY moves without emission and waits for reported positions. A firmware reply does not prove physical position, successful movement or that emission is off.

The app cannot detect head height, unexpected obstructions, lost steps, stock movement, beam output, fire, lid closure, air flow, cooling failure or all firmware faults. Physical interlocks, site procedures, supervision and machine-specific assessment remain essential. Never use unidentified stock. The school must independently validate the hardware, limits, materials and emergency procedures before considering machine use.

## Compatibility

- Built-in import covers SVG/SVGZ, common DXF entities, HPGL/PLT and linear G-code geometry, LightBurn project artwork and compatible CLB entries, Ruida RD vector moves, PDFs and PDF-compatible AI, common bitmap formats and PSD composites, Gerber and Excellon rendering, and top-view silhouettes of OBJ, STL, PLY, 3MF, STEP and IGES. Importers support subsets. Check dimensions, fill behaviour and the number of paths before accepting. PDF path mode omits text, masks and images. Rendered mode preserves appearance as a bitmap.
- DWG requires ODA File Converter in its standard install location. CDR, EPS, PS, WMF and EMF require a local Inkscape installation and compatible filters. Those integrations are untested here. Use local SVG, DXF or PDF export for TechSoft and unsupported native formats including RDWorks RLD. No external converter is contacted online by DarkBurn.
- Export formats are portable project, SVG, PNG, PDF, flattened DXF and experimental RD. The software cannot monitor an RD file after export. A transfer through Send & start can start the laser immediately. There is no verified send-only upload.
- USB uses the Ruida serial protocol only. Read-only identification checks the board ID and travel ranges. Direct streaming and framing recognise two candidate RDC6442-family card IDs. They have not been verified on hardware. Packet USB, physical controller parameter writes, onboard file management and direct sensor monitoring are not implemented. Configuration changes with backups and read-back are simulated. Job streaming has a 256 KB cap. The app does not bypass controller interlocks.
- The Windows installer includes Microsoft's x64 WebView2 offline runtime. The portable zip needs WebView2 already installed. The Mac app is universal and locally signed, without Apple notarisation. Windows builds are unsigned. Local data lives in the application data directory for `studio.darkburn.app`.

## Development

Use Node, npm, Rust and the Tauri platform prerequisites. Run `npm ci` then `npm run tauri dev`. For non-GUI checks use `npm run build` and `cargo test --release --manifest-path src-tauri/Cargo.toml`. The separate `npm test` and `npm run check` scripts drive a browser and are opt-in. No automated test sends commands to a cutter.

For Mint development install the [Linux prerequisites](https://v2.tauri.app/start/prerequisites/) plus `libxdo-dev`. Build with `npm run tauri build -- --target x86_64-unknown-linux-gnu --no-bundle`, then run `python3 scripts/notices.py x86_64-unknown-linux-gnu` and `python3 scripts/package-linux.py`.

Build macOS with `npm run tauri build -- --target universal-apple-darwin --bundles app`. For Windows use the Tauri installer build on Windows or the included NSIS script with the cross-built GNU binary, loader DLL, notices generated by `python3 scripts/notices.py` and Microsoft's x64 offline WebView2 installer in artifacts.

The Ruida support uses the public [MeerK40t Ruida protocol references](https://github.com/meerk40t/meerk40t/tree/main/meerk40t/ruida) and [Ruida file format research](https://github.com/jnweiger/ruida-laser). Keep [ZING specifications](https://www.zingcnclaser.com/productshow-laser_engraving_cutting_machine_z6040_z9060_z1390), the applicable machine manual and workshop safety procedures available offline. Refer to the [HSE work equipment guidance](https://www.hse.gov.uk/pubns/priced/puwer.pdf) and [laser cutter safety information](https://www.colorado.edu/ehs/laboratory-research-safety/laser-safety/laser-cutters) for operating context.

## Releases

Pushes and pull requests run the desktop build and Rust tests without opening an app or connecting to hardware. To publish a fix, bump the version in the npm, Tauri and Cargo manifests and lockfiles, then push a matching `vX.Y.Z` tag. The release workflow packages all three systems before signing the versioned updater payloads and publishing the release. Keep the Tauri private key in the repository Actions secret `TAURI_SIGNING_PRIVATE_KEY`. The app embeds the matching public key. Losing that private key breaks automatic updates for existing installs.

The site in `website/` is a standalone static directory. Its download links follow the latest GitHub release.

*AI-Assisted, Codex, GPT-6, macOS 27.2.1*
