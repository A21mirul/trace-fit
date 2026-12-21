# Trace Fit

Scale an image to A3, A4, A5, A6 (or a custom size), then trace it onto real paper at true size.
Runs in any browser and installs as an app on Android. No build step, no dependencies.

## What it does

- **Fit view:** the whole sheet, auto-scaled to your screen. Arrange the image here (drag it, rotate it, change scale).
- **Trace view:** the sheet at true 1:1 size after a one-time calibration. Drag to pan, pinch to zoom, **1:1** returns to true size. The screen stays awake.
- **Paper:** A3, A4, A5, A6, B5, Letter, or custom. Portrait or landscape (set automatically from your image). No margins: the image uses the whole sheet, so add any margin in the picture itself.
- **Scale:** Fit inside the page, Fill (crop), or Exact size (type a width in mm or a % of fit).
- **Tracing aids:** image opacity, contrast, invert, a grid with adjustable spacing (every 5th line is bolder).
- **Print / save as PDF** at exact paper size (about 300 dpi).
- **Fine zoom:** in Trace view, **+** and **&minus;** (left side) change the zoom by 1% per tap, about the centre of the screen. Hold to repeat; it speeds up the longer you hold. Pinch and mouse wheel still work for big jumps, **1:1** returns to true size.
- **Fine size:** in Scale, **&minus; 0.5%** and **+ 0.5%** resize the image on the paper. Hold to repeat.
- **Lock (for phones):** tap **Lock** (top right) once to lock. While locked, every other button, the settings and touches on the page are ignored, so a hand or a pen cannot change anything by accident. **Double-tap** the **Locked** button to unlock. Tick *When locked, still allow pan and zoom by touch* (Settings, App) if you want to keep panning and pinching while the buttons stay locked.
- **Offline** once installed.

## Run it on your laptop

```
cd ~/trace-fit
python3 -m http.server 8000
```

Open http://localhost:8000 in Chrome.

## Publish it (GitHub Pages) so your phone can use it

```
cd ~/trace-fit
git init -b main
git add .
git commit -m "Trace Fit v1"
gh repo create trace-fit --public --source=. --remote=origin --push
gh api -X POST repos/A21mirul/trace-fit/pages -f build_type=legacy -f "source[branch]=main" -f "source[path]=/"
```

After about a minute it is live at `https://a21mirul.github.io/trace-fit/`.

On your Android phone: open that link in Chrome, tap the **⋮** menu, then **Install app** (or **Add to Home screen**).

Installing and keeping the screen awake need HTTPS, which GitHub Pages provides.
Opening the app from your laptop over Wi-Fi (`http://192.168.x.x:8000`) works for a quick look, but it cannot be installed.

### Updating later

Edit the files, then:

```
git add .
git commit -m "Describe the change"
git push
```

The phone picks up the new version the **second** time you open the app (the first open loads the old copy and fetches the new one in the background).
To force it, change `CACHE = 'trace-fit-v1'` to `v2` in `service-worker.js`.

## Calibrating true size (do this once per device)

Screens do not report their real size to a web page, so Trace view needs one measurement.

1. Switch to **Trace**, then tap **Calibrate** (or Settings, True-size calibration).
2. Hold a bank card flat against the screen.
3. Drag the slider until the orange bar is exactly as long as the card edge, with the ends lined up.
4. Save, then check the **50 mm** scale bar at the bottom left against a ruler.

On a phone use the card's **short side** (54 mm), or turn the phone sideways. For a different reference choose **Custom length** and use a ruler.

If you change the browser zoom or Android's "Display size", calibrate again (the app tells you when it notices).

## Tips

- **Tracing with the screen under thin paper:** use Trace view, turn the screen brightness up, lower the image opacity if the lines are too heavy, and tap **Controls** to hide the panels.
- **Grid method:** turn on the grid, then draw a matching grid (same spacing, scaled up or down) on your paper and copy square by square.
- **Image bigger than the screen:** at true size you work section by section. Drag to pan and use **Center** to jump back.
- The image is not stored between sessions (only your settings are).
