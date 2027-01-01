<p align="center">
  <img src="assets/StoneGate-logo.png" width="550" alt="StoneGate Logo">
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/zexorion/StoneGate-plugin?label=Release&color=483699&style=flat-square" alt="Release">
  <img src="https://img.shields.io/github/stars/zexorion/StoneGate-plugin?style=flat-square&color=EBCB8B" alt="Stars">
  <a href="https://obsidian.md/plugins?id=stonegate"><img src="https://img.shields.io/badge/dynamic/json?logo=obsidian&color=483699&label=downloads&query=$[%22stonegate%22].downloads&url=https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugin-stats.json&style=flat-square" alt="Downloads"></a>
  <img src="https://img.shields.io/github/license/zexorion/StoneGate-plugin?style=flat-square&color=81A1C1" alt="License">
  <img src="https://img.shields.io/badge/platform-desktop%20%7C%20mobile-informational?style=flat-square" alt="Platform">
</p>

StoneGate protects your Obsidian vault and individual folders with password authentication, idle timeouts, brute-force lockouts, and an optional stealth mode that hides protected folders entirely.

<p align="center">
  <img src="assets/hero-preview.png" width="700" alt="StoneGate lock screen">
</p>

## <img src="assets/bonefire.gif" width="40"> Installation

**From Community Plugins (recommended)**

1. Open Obsidian's **Settings → Community plugins**.
2. Make sure **Restricted mode** is turned off.
3. Click **Browse** and search for ["StoneGate"](https://community.obsidian.md/plugins/stonegate).
4. Click **Install**, then **Enable** the plugin.

<p align="center">
  <img src="assets/install-demo.gif" width="600" alt="Install and enable demo">
</p>

**Manual installation**

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/zexorion/StoneGate-plugin/releases/latest).
2. Create a folder named `stonegate` inside your vault's `.obsidian/plugins/` directory.
3. Copy the three downloaded files into that folder.
4. Reload Obsidian and enable StoneGate from **Settings → Community plugins**.

## <img src="assets/bonefire.gif" width="40"> Features

**Vault & Folder Protection**
Lock your entire vault or specific sensitive folders, each with its own password.

<p align="center">
  <img src="assets/feature-wrong-password.png" width="600" alt="Password protection">
</p>

**Idle Timeout**
Automatically re-lock a path after a configurable period of inactivity.

**Persistent Lockout**
Blocks further attempts for a cooldown period after repeated failed passwords.

<p align="center">
  <img src="assets/feature-lockout.png" width="600" alt="Lockout after failed attempts">
</p>

**Emergency Recovery**
Generate an emergency recovery code to regain access if you forget your password.

<p align="center">
  <img src="assets/feature-recovery-code.png" width="600" alt="Recovery code entry">
  <br><br>
  <img src="assets/feature-recovery-key-gen.png" width="600" alt="Generate recovery key">
</p>

**Ghost Mode**
Hide protected folders from the File Explorer entirely until unlocked.

<p align="center">
  <img src="assets/feature-ghost-mode-demo.gif" width="600" alt="Ghost mode demo">
</p>

**Custom Backgrounds**
Set a custom lock screen background from a URL or a file in your vault.

<p align="center">
  <img src="assets/feature-background-demo.gif" width="600" alt="Custom background demo">
</p>

## <img src="assets/bonefire.gif" width="40"> Configuration

- **Master Password** — set in the plugin's settings tab to enable base vault protection, along with an optional Master Password Hint.
- **Per-folder passwords** — add a protected path and give it its own password, independent of the master password. Set timeout to `0` to disable automatic idle locking for a path.
- **Recovery Code** — generate under **Security → Recovery Code (Global Skeleton Key)**. Keep this code offline; it's the only way back in if you forget your password.
- **Ghost Mode** — when enabled on a path, that folder disappears from the File Explorer while locked. Reach it via the Command Palette (`StoneGate: Unlock hidden/locked path`).
  - *Keep Ghost Mode paths hidden on regular unlock* (enabled by default) ensures unlocking the vault or a regular protected path with the Master Password does not automatically reveal Ghost Mode folders.
  - *Unlock Menu skips second password* (optional, disabled by default) lets you unlock paths that don't have their own custom password immediately after authenticating with your Unlock Menu Access Password.

<p align="center">
  <img src="assets/config-settings-1.png" width="600" alt="Settings tab 1">
</p>
<br>
<p align="center">
  <img src="assets/config-settings-2.png" width="600" alt="Settings tab 2">
</p>
<br>
<p align="center">
  <img src="assets/config-protect-path.png" width="600" alt="Protect new path with Ghost Mode">
</p>

## <img src="assets/bonefire.gif" width="40"> Hotkeys

Configure these under **Settings → Hotkeys**:

- **Lock vault now** — manually trigger the lock screen.
- **Lock current folder** — lock just the folder containing the active file.
- **Unlock hidden/locked path** — open the menu to find and unlock a protected or hidden path.

<p align="center">
  <img src="assets/hotkeys.png" width="600" alt="Hotkeys settings">
  <br><br>
  <img src="assets/hotkeys-command-palette.png" width="600" alt="Command palette unlock">
</p>

## <img src="assets/bonefire.gif" width="40"> Security Practices & Threat Model

- **Hashing** — passwords and recovery codes are hashed with PBKDF2 (SHA-256, 200,000 iterations) via the Web Crypto API, each with a unique random salt.
- **Local only** — all secrets stay on your device. Nothing is transmitted to an external server.
- **UI-level protection (not disk encryption)** — StoneGate protects your vault inside Obsidian's user interface (casual access, shared devices, and shoulder-surfing). Your notes remain plain Markdown files on disk and can still be read outside Obsidian or if plugins are disabled manually.
- **Ghost Mode & Obsidian search/embeds** — Ghost Mode visually hides locked paths in the File Explorer only. File names or snippets may still appear in Obsidian's Search, Quick Switcher, Graph View, Backlinks, or `![[embed]]` previews.
- **Defense in depth** — for truly sensitive data, pair StoneGate with OS full-disk encryption or file-level encryption (e.g., Cryptomator) rather than relying on a UI lock alone.

## <img src="assets/bonefire.gif" width="40"> Translations & Localization

StoneGate ships with **English (`en`)** and **Arabic (`ar`, with full RTL support)** and automatically follows your Obsidian language setting (or lets you pick a language explicitly under **Settings → StoneGate → Appearance → Language**). Any untranslated keys fall back to English.

Community translations are welcome via Pull Requests! To add a new language:

1. Copy [`src/i18n/locales/en.ts`](src/i18n/locales/en.ts) to `src/i18n/locales/<locale>.ts` (using a lowercase BCP-47 code such as `de.ts`, `fr.ts`, or `zh-tw.ts`).
2. Type the exported object with `TranslationDictionary` (partial translations are supported — any omitted key falls back to English) and translate the string values while keeping `{{placeholder}}` tokens intact.
3. Register the locale in [`src/i18n/index.ts`](src/i18n/index.ts) inside `LOCALES` and `LOCALE_DISPLAY_NAMES`.
4. Run `npm test && npm run build` to verify types, tests, and the bundle before opening your PR.

## <img src="assets/bonefire.gif" width="40"> License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for more information.

---

<p align="center">
  Created with 🤍 by <b><a href="https://github.com/zexorion">𝐚𝐛𝐝𝐨𝐮 | 𝐳𝐞𝐱</a></b>
</p>
