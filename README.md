# Meeting Notes

A simple notes app for meetings and events.

- Type `@Name` to tag a person and `#topic` to tag a topic. Tap any tag to see every note that has it.
- One search box searches everything.
- **Works offline.** Notes are kept on your phone or computer, and sync to your Google Drive when you have signal.
- **No lock-in.** Every note is a plain text (Markdown) file in a **Meeting Notes** folder in your Google Drive.
- Imports your Roam Research export.

Live app: **https://lestrange1920.github.io/Meeting-notes-/** (once GitHub Pages is switched on, see step 1).

---

## One-off setup

### 1. Switch on the free hosting (GitHub Pages), about 2 minutes

1. Open this repository on GitHub and go to **Settings** → **Pages** (in the left menu).
2. Under **Build and deployment** → **Source**, choose **Deploy from a branch**.
3. Under **Branch**, choose **main** and **/ (root)**, then press **Save**.
4. Wait a minute or two, then open https://lestrange1920.github.io/Meeting-notes-/.

### 2. Let the app use your Google Drive, about 15–20 minutes, free

This registers the app with Google, so that it's allowed to save files to *your* Drive. Do it on your computer.

1. Go to https://console.cloud.google.com/ and sign in with the Google account whose Drive you want to use.
2. **Create a project**: click the project picker at the top → **New project** → name it `Meeting Notes` → **Create**. Make sure it's selected.
3. **Turn on the Drive API**: go to https://console.cloud.google.com/apis/library/drive.googleapis.com and click **Enable**.
4. **Set up the sign-in screen**: go to https://console.cloud.google.com/auth/overview and click **Get started**.
   - App name: `Meeting Notes`. User support email: your email.
   - Audience: **External**.
   - Contact email: your email. Agree to the policy, then **Create**.
5. **Add yourself as a user**: go to **Audience** (left menu) → **Test users** → **Add users** → enter your Gmail address → **Save**.
6. **Create the key the app uses**: go to **Clients** (left menu) → **Create client**.
   - Application type: **Web application**. Name: `Meeting Notes`.
   - **Authorized JavaScript origins** → Add URI: `https://lestrange1920.github.io`
   - **Authorized redirect URIs** → Add URI: `https://lestrange1920.github.io/Meeting-notes-/`
     (include the slash at the end)
   - Click **Create**.
7. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`). You don't need the client secret.
8. Open the app → **⚙ Settings** → paste the Client ID → **Connect Google Drive**.
   Google will warn that the app "hasn't been verified". That's expected, because you made it yourself. Click **Continue**.

Google can take a few minutes to recognise a new client. If you see `redirect_uri_mismatch`, wait 5 minutes and try again.

### 3. Put it on your iPhone's Home Screen

1. Open https://lestrange1920.github.io/Meeting-notes-/ in **Safari**.
2. Tap the **Share** button → **Add to Home Screen** → **Add**.
3. Open it from the new icon, go to **⚙ Settings**, paste the same Client ID and tap **Connect Google Drive**.

From then on it opens with no signal. On your PC you can do the same in Chrome or Edge (address bar → **Install app**).

### 4. Bring your Roam notes over

1. In Roam: **•••** (top right) → **Export All** → choose **JSON** → **Export All**.
2. In the app: **⚙ Settings** → **Roam export** → pick the file.

Roam links like `[[Sarah Jones]]` become `#Sarah-Jones` tags. Importing the same file again updates those notes rather than duplicating them.

---

## Good to know

- **Sync button** (top right) shows the status. "Tap to sync" means Google wants you to sign in again (keys last an hour). Your notes are always safe on the device in the meantime.
- **Edited the same note on two devices while offline?** You'll get both versions, one marked "(other copy)". Keep the one you want and delete the other.
- **Dictation**: on iPhone, use the microphone on the keyboard. On a computer in Chrome or Edge, there's a **Dictate** button.
- **Backup**: **⚙ Settings** → **Download all notes** saves everything as one text file. Your Drive folder is a backup too.
- **Ctrl+K** jumps to search on the computer.

## How the code is organised (for tinkering in VS Code)

| File | What it does |
| --- | --- |
| `index.html` | The page layout |
| `style.css` | Colours and layout |
| `app.js` | Screens, tags, search, when to sync |
| `db.js` | Saves notes on the device (IndexedDB) |
| `drive.js` | Google sign-in and Drive sync |
| `roam.js` | Roam import |
| `sw.js` | Keeps the app available offline. **Bump `VERSION` whenever you change any file** |

To try changes on your computer: open a terminal in this folder, run `python -m http.server 8080`, then visit http://localhost:8080. To use Drive sync locally, also add `http://localhost:8080` as a JavaScript origin and `http://localhost:8080/` as a redirect URI in Google.
