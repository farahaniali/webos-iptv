# webOS IPTV App (Xtream Codes API)

A modern IPTV application tailored for **LG webOS Smart TV** as well as standard web browsers, powered by the **Xtream Codes API**.

---

## 📺 Features

1. **Xtream API Authentication & Settings**:
   - Enter your IPTV server link (e.g. `http://domain.com:port`), username, and password.
   - Saves credentials locally for instant auto-login on startup.
   - Status & expiration information displayed.

2. **Categorization & Browsing**:
   - **Live TV**: Stream channels sorted by live categories with channel logos.
   - **Movies (VOD)**: Full movie catalog with posters and ratings.
   - **Series**: Organized by seasons and individual episodes.
   - **Search Filter**: Instant real-time search across any category or title.

3. **Integrated Video Player (`Hls.js`)**:
   - Supports HLS (`.m3u8`) live streams and video on demand (`.mp4`, `.mkv`, `.ts`).
   - On-screen controls (Play / Pause, Mute, Fullscreen).

4. **LG webOS TV Remote & Focus Support**:
   - D-Pad navigation focus highlights for remote control.
   - webOS Back button (`keyCode: 461`), `Escape`, and `Backspace` mapped to return to previous screens.
   - Remote `OK / Enter` button mapped to select / play.
   - Remote Media keys (Play, Pause, Stop) supported.

---

## 🚀 How to Run Locally in Browser

```bash
npm run dev
```
Open your browser at `http://localhost:5173`.

---

## 📦 How to Package and Install on LG webOS TV

### 1. Build the production files:
```bash
npm run build
```
The compiled TV package files will be in the `dist/` directory (including `appinfo.json`).

### 2. Package into `.ipk` using webOS CLI (`webOS OSE SDK / webOS TV CLI`):
If you have the LG webOS CLI installed:
```bash
ares-package dist
```
This generates an installer package file: `com.iptv.webosapp_1.0.0_all.ipk`.

### 3. Install to your LG TV (via Developer Mode or Dev Manager):
- **Option A: webOS Dev Manager (Recommended - No CLI needed)**
  1. Turn on **Developer Mode** on your LG TV via the *Developer Mode* app in the LG Content Store.
  2. Open [webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop) on your PC.
  3. Connect to your TV's IP address.
  4. Drag and drop the generated `.ipk` (or the `dist/` folder) to install it directly on the TV.

- **Option B: webOS CLI**
  ```bash
  # Register TV
  ares-setup-device
  
  # Install to TV
  ares-install --device <TV_NAME> com.iptv.webosapp_1.0.0_all.ipk
  
  # Launch app on TV
  ares-launch --device <TV_NAME> com.iptv.webosapp
  ```
