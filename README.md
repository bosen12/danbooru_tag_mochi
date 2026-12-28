<img src="web/favicon.svg" width="72" height="72" alt="">

# Mochi · a card workbench for Danbooru-tag image generation

[![test](https://github.com/bosen12/danbooru_tag_mochi/actions/workflows/test.yml/badge.svg)](https://github.com/bosen12/danbooru_tag_mochi/actions/workflows/test.yml)
[![Discord](https://img.shields.io/badge/Discord-join%20the%20server-5865F2?logo=discord&logoColor=white)](https://discord.gg/UtDK9w3Hw)

Created by [bosen12](https://github.com/bosen12) · Code: GPLv3

English · [繁體中文](#繁體中文)

Danbooru tags as illustrated cards. Pin a few cards, let the engine draw the rest by its rules, and send the composition to your local ComfyUI (WAI / Illustrious SDXL). Pony, Anima, Krea 2, Z-Image Turbo and MOSS-Image are supported too: the model family comes from LoRA Manager's base model, the prompt is rewritten into that family's format, the UNET families run on their own workflows, and each family keeps its own steps, CFG, sampler and scheduler. The negative prompt can be edited per family, per checkpoint or per custom workflow, by striking or adding words on top of the default or by writing your own; the rating words and the minor guard are always added. The LoRA picker shows the LoRAs that match your checkpoint first and can sort by newest or most used.

Questions, prints to share, card requests: **[join the Mochi Discord](https://discord.gg/UtDK9w3Hw)**.

The interface is in English or Traditional Chinese. It follows your browser language, and the globe menu in the top bar switches it. ComfyUI always receives the canonical English tags.

> **Adult content.** This tool can generate adult images. The rating switch starts at *General*. The lexicon and negative prompt block `loli`, `shota`, `teen`, `child` and similar tags; those cards are never drawn or illustrated.
>
> **Sexual imagery of minors is prohibited.** Do not use this software to generate sexual or sexualized images of anyone under 18, or of characters who are or look like minors, fictional ones included. The built-in blocks are a minimum safeguard, not a permission; removing or bypassing them to make such images is misuse.
>
> The server runs on your own machine and only accepts loopback and Tailscale connections by default.

Mochi is the card interface of [danbooru_tag_random](https://github.com/bosen12/danbooru_tag_random), released on its own.

<p align="center">
  <a href="https://github.com/bosen12/danbooru_tag_mochi/raw/main/.github/mochi-demo.mp4">
    <img src=".github/mochi-demo-poster.jpg" alt="Demo video: pin cards, draw and generate with a real ComfyUI, save to the gallery" width="720">
  </a><br>
  <sub>▶ 1-minute demo, recorded live against a real ComfyUI (General content level)</sub>
</p>

| Ink Pool | Fuse Bed |
|---|---|
| ![Ink Pool: the card library, pinned cards and a draw](.github/screenshots/ink-pool.jpg) | ![Fuse Bed: cards stacked into suit layers, with four proofs](.github/screenshots/fuse-bed.jpg) |
| **Card Book** | **Intro film** (rendered live in the page) |
| ![Card Book: how often each card was used](.github/screenshots/card-book.jpg) | ![Intro film: the whole lexicon as a galaxy of cards](.github/screenshots/film-8.jpg) |


## Smart fill

Pick a card or two and **Smart fill** suggests cards that go with them. For example, `1girl, fishing` came back with:

> holding fishing rod, boat, watercraft, fish, shorts, scenery, blue sky, wide shot, black hair, water, solo, short hair, shirt, barefoot, day

It is a small neural network trained for Mochi on about 2.95 million Danbooru posts. It is included in this repo (`web/tag_completer.npz`, 20 MB), runs on the CPU, and needs no internet, API key or LLM. It can suggest 11,721 tags, and 15 cards take about half a second on the author's PC.

**Nothing to set up.** Mochi installs [NumPy](https://numpy.org/) in the background on first launch, and Smart fill works as soon as that is done. If the install fails, run `python -m pip install numpy` with the Python that starts Mochi.

It is included from v1.13 on, in the no-install package and with git. The desktop app is still v1.12 and does not have it yet.

**Use it**

- **By hand:** put cards in the pool, open **Smart fill**, then add single cards or the whole set. Ask for another set if you don't like it; your own picks stay.
- **On every draw:** switch on **Smart fill** in the draw bar. **AI first** lets the model fill before the rule engine; **Engine first** does the reverse.
- **See why:** **Fill analysis** walks through a hand step by step, and shows how often AI adds a card (big runs use your NVIDIA or AMD card by themselves if ComfyUI's PyTorch can; otherwise the CPU). With an optional 280 MB download, it also shows how common each card is in 11.7 million Danbooru posts. (That last part and the current Fill analysis page are newer than v1.13: with git now, in the packages from the next release on.)

**How well it fits.** Our own test (December 2026): 29 short SFW prompts, 3 hands each, 15 tags per hand. A tag counts as fitting when it is at least 1.5 times as common in real Danbooru posts with that prompt as in posts overall.

| | Fitting tags | Out-of-place tags |
|---|---|---|
| Mochi Smart fill | 75% | 0.7% |
| [ComfyUI-Generator-Pack](https://github.com/alchemine/comfyui-generator-pack) Tags Generator | 69% | 4% |

Tags Generator is much faster and knows more tags. The test measures how well tags go together, not how good the images look.

**Limits.** It only knows Danbooru tags, not sentences. Rare tags and unusual combinations fit less well, so look over the cards before you generate.

## Five rooms

| Room | What it does |
|---|---|
| **Ink Pool** `/` | Browse the card library by suit (Cast, Characters, Appearance, Clothing, Pose, Scene, Style), or search in English or Chinese. Pinned cards appear in every image; the engine fills the remaining slots. Rules set era, characters, pose reference and size; the content level comes from the pose panel's level cells (see below). Batch, continuous and draw-only modes. |
| **Fuse Bed** `/fuse.html` | One card per ink layer. Pinned cards stack into six suit rows; grey shadows are the engine's additions. Four same-seed proofs redraw instantly, so you see what each card changes before you generate. |
| **Card Book** `/book.html` | How often each card was used, its save and discard rates, and the images it appeared in. Achievements. Make your own **custom cards**. |
| **Gallery** `/album.html` | Saved images, the full generation history, and a report card for every checkpoint and LoRA. **Print this again** sends a work's cards, weights, era, seed, size, checkpoint and LoRA back to the Ink Pool; tap a card name to open it in the Card Book. |
| **Parse Pool** `/parse.html` | Drop, paste or pick an image; ComfyUI's [WD14 Tagger](https://github.com/pysssss/ComfyUI-WD14-Tagger) (or the built-in [PixAI Tagger v1.0](https://huggingface.co/nocturna/pixai-tagger-v1.0-onnx), which works with ComfyUI closed) reads its tags in a few seconds, and the ones in the vocabulary become cards, sorted by suit and marked *Sure* or *Likely*. Click a card to leave it out, switch to sure ones only, then take the rest to the Ink Pool or the Fuse Bed. Model, minimum confidence, character threshold and excluded tags live in **Parse settings**. |

**Card Book on desktop** — Choose Compact, Standard or Large. Press **/** to search, **↓** to browse matches, and **Enter** to open a card. Use **+** to send cards to Ink Pool across searches. Open **Selected** to review them or remove individual cards before returning to Ink Pool.

**Desktop shortcuts.** Switch on **Compact** to see four cards per row. The browser remembers this preference. Press **/** to search, **Enter** to pin the first result, or **↓** to browse the cards. **Copy tags** copies the pinned tags allowed by the current rating, including their weights. Random additions are excluded.

**Choose a workflow.** The Ink Pool randomly picks three starters from the same 30-story catalog as the Fuse Bed and has a visible size selector. Use **More starters** for another group; an empty workspace picks a new group when reopened or cleared, while ordinary redraws keep the current choices. The Fuse Bed shows four candidate prompts, with readable hair, clothing, pose and scene summaries; ≠ marks differences from the selected proof. Printing generates the image. On phones, the candidates appear before the card layers. Each workspace keeps its own cards and settings; use the destination button to transfer the selection and its weights. When the destination already has cards, the button shows how many cards it will replace. Review removed cards and changed weights before confirming.

**First open.** Every section count starts at 0 and the cast at Any, so a draw uses only the cards in your pool; raise a count to let the engine add that section. **Choose supplemental kinds.** At counts 1–4 for appearance, clothing and pose, or 1–3 for scene, choose the kinds to supplement. Each kind receives at most one random card; required dependencies may add related tags. Higher counts retain free drawing. **More kinds** includes species, makeup, nudity, garment state, sex, exposure, weather, props and lens effects. Pose has four **content-level cells** — Activity < Tease < Exposure < Sex. Each image takes its level from the highest level cell it picks (with 5 or more pose cards, one lit level cell is picked per image) and from the pose cards in your pool, and the engine never adds a pose above that level. With no level cell, only body, face, camera and gaze are filled. Under **Sub-categories per content level** (Ink Pool: the pose group panel; Fuse Bed: bottom of Rules) you tick which sub-categories each level draws from (nothing ticked = the whole level; Tease defaults to suggestive situations) and, for Tease, Exposure and Sex, how many cards per image as a range such as 1–2. Auto keeps the original behaviour; a set range adds missing cards on top of the pose count and stops the engine adding more. With several cards, it can prefer different sub-categories or draw from all at random. Cards in selected groups take priority. General rating disables Exposure and Sex. Each print shows the level of the pose cards actually sent. Pinned cards, required draws and their necessary dependencies stay, subject to compatibility rules.

**Smart fill skip list.** Devices connected to the same Mochi server share `data/ai_fill_skip.json`. On first connection each browser merges its existing list into the server copy. Offline edits sync when the connection returns. Skipping a card affects Smart fill only.

**Avoid repeats.** In the Smart fill panel, next to **Chained**, **Avoid repeats** (on by default) makes long runs less likely to bring back a near-identical set of filled cards; the change applies from the next fill. It remembers the last 100 Smart fill hands (up to 50 cards each) in this browser's local storage only: tabs share it, but it is not saved on the server or synced to other devices, and clearing browser data erases it. It only lowers the scores of cards from similar earlier hands and never bans a card. It does not touch the skip list. It works the same with **AI first** and **Engine first**; the panel and the Fuse Bed use it only with **Chained** on. Turned off, Smart fill behaves exactly as before, but hands are still recorded, so it picks up right away when turned back on.

**No limit and the rating.** With **No limit** on, every card stays allowed, and Smart fill still follows the rating you picked beside it: Explicit fully, General and Sensitive at half strength so bolder cards can still appear.

**Keep cards for later.** Favorite cards are your long-term row of individual cards, as many as you like (Ink Pool and the Card Book share one set; Overprint keeps its own). In the Card Book, + always sends a card straight to the Ink Pool mix while you keep browsing; with favorite cards open, clicking a card adds it to the row. Decks save a full selection and its weights for reuse. **Card groups** are pools to draw from: build several groups each for appearance, clothing, pose and scene on the shelf at the top of the Card Book (tap ＋, then tap cards to stamp them in), and next to each count under *Cards per category* in the Ink Pool choose which groups that category draws from. Only the slots a group covers are restricted; the rest draw as usual. The same panel sets how many cards each group gives per image, and for every slot (accessories, props, eyes…) which sub-categories to draw from and how many cards, from 0 up or a random range. With several groups checked, each image can use one whole group or mix them. The Gallery distinguishes recipe-only works from images that failed to load, and offers a retry for the latter.

**Custom cards.** Bundle cards you use together, with weights, plus words the lexicon doesn't have, into one card of your own: **Custom** (last suit in the Card Book) → **New custom card**, or **Make custom card** on an Ink Pool / Fuse Bed image or a Gallery work, or **Save as custom card** in the Decks panel. Pick cards from a full card case (the same suits, sub-categories, search and hover preview as the Ink Pool, filtered by the card's rating; Enter adds the first match, and a word the lexicon lacks can be added with one click), or **Paste prompt** and Mochi splits it into lexicon cards and words *not in lexicon* (weights like `(tag:1.2)` are kept; near spellings get a “did you mean…”). The rating can't be lower than the cards inside. **Fill** is what gets generated; **Card art** is only for baking the card's picture (built automatically, editable). **Bake art preview** uses your seed or a random one, and the preview only replaces the art when you save. In the Ink Pool and the Fuse Bed the engine treats a custom card as the cards inside — other sections still fill and conflicts still apply — and words outside the lexicon are added after the cast. It never gets drawn at random. **Copy share code** gives one `mochi-card:` line to post on Discord; **Paste share code** in the Card Book imports it. Words about minors and banned characters are refused when pasted, saved or baked.

**Characters.** 1,200+ adult anime and game characters (Yor, Makima, Raiden Shogun, Levi…) are cards in their own suit, grouped by series under Anime and Games (One Piece, Demon Slayer…; Arknights, Genshin Impact…). Pin one or several, or turn on **Draw characters** in the Ink Pool rules to give people of the selected gender named characters (up to three, any series). Pinned characters remain even when their gender is switched off. **Same series only** keeps every drawn character in the pinned character's series, or picks one series that fits the cast when none is pinned. **Add series name** puts the series tag after each character. While a character is in the image the engine stops drawing hair color, hairstyle, eye color, body type and similar traits that would change who it is. Characters who are underage, school students, child-looking, real people or VTubers, non-human, or of unknown age are banned: they are not cards, pasted prompts drop them, and the server refuses any prompt that contains them.

**Card details.** Right-click a card in the library or the Card Book to open its details: the card's Danbooru wiki text (the first paragraph, in English; for deprecated tags, the tags to use instead) and **Related cards**, the cards most often tagged together with it on Danbooru. Three dots show how closely related a card is (hover a card to see the exact value, 0–1). Click a related card to switch the same window to it; a breadcrumb at the top (← school uniform › serafuku › pleated skirt) takes you back, and one close shuts it all. ＋ puts a related card into the pool without leaving. Relatedness is computed from the full Danbooru tag set (about 11.7 million posts), not sampled.

**Related fill.** In the Ink Pool rules, *More rules → Related fill* adds related cards of the cards in your pool to each image: choose the minimum relatedness (●○○, ●●○ or ●●●) and how many cards at most. The most related go first; any the rules reject (same slot, era, content level, never-drawn words) are skipped and the next one is tried. Added cards are marked *Related* on the result. Right-click a card in the pool for a small panel that previews its related cards and brings them into the pool, never replacing a card you placed. Off by default; with it off, draws are unchanged.

The **Intro film** (`/intro.html`, 3 min) and the **Tutorial** (`/tutorial.html`, 4.5 min) are rendered live in the page with the real engine and cards. **Tour** in the top bar walks you through each room step by step. **How it works** (`/arch.html`) explains the engine, rules and architecture with live examples, and **About** (`/about.html`) is a one-page introduction with the Discord and GitHub links. **Community** in the top bar opens the Discord invite; the first visit asks once whether you want to join.

**Motion and keyboard controls.** Open **Settings → Motion level** from the gear in the top bar. System follows your device. Full keeps the card effects, Light reduces simultaneous flights, Minimal keeps short fades and color feedback, and Off skips transitions. System reduced motion takes precedence. The choice is saved in this browser and shared across tabs.

In Ink Pool, focus a pinned card and press Alt+Left or Alt+Right to reorder it. Arrow keys adjust the selected weight. In Fuse Bed, use Z to undo and Ctrl+Shift+Z (⌘+Shift+Z on Mac) to redo, or choose **Redo** after undoing an edit.

## Requirements

| | Version | Why |
|---|---|---|
| **Python** | 3.9 or newer | Runs `server.py`. Standard library only; the first launch installs [Pillow](https://python-pillow.org/) for preview thumbnails and [NumPy](https://numpy.org/) for [Smart fill](#smart-fill) (see below) |
| **ComfyUI** | found automatically at `127.0.0.1:8188` or ComfyUI Desktop's `127.0.0.1:8000` | Generates the images |
| **SDXL checkpoint** | WAI / Illustrious recommended | The lexicon is tuned for Danbooru tags |
| Browser | Chrome, Edge, Firefox or Safari from the last three years | Uses `:has()`, `popover`, `oklch()` and container queries |

**No ComfyUI? Built-in engine (experimental).** Turn on *Settings → Experimental → Built-in image engine*: when ComfyUI is off or crashes, Mochi renders with its own engine (ComfyUI's unmodified inference core) and switches back when ComfyUI returns. If you have ComfyUI it borrows its Python and models; if not, the setup panel offers to download the engine (about 3 GB for NVIDIA, about 1 GB for Mac or CPU) and the WAI-Illustrious v17 checkpoint (about 6.9 GB). NVIDIA GPUs on Windows x64 and Linux x64. Experimental: AMD Radeon RX 9000 / 7900 / 7800 / 7700 on Windows 11 (AMD's ROCm build, Adrenalin 26.2.2 or newer) and Apple silicon Macs. Without a usable GPU it can run on the CPU, but an image takes several minutes or more. It supports SDXL checkpoints, LoRAs, hires fix and card-art baking; face fix and pose reference are not offered on it. The setup panel in the lower left shows the warm-up progress.

## Getting started

**Windows desktop app (easiest):** download `Mochi-v1.12-windows-setup.exe` from the [v1.12 release](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.12) and run it. It installs for your user only (no administrator), opens Mochi in its own window with Python inside, and offers each new version when you launch it. The installer is not code-signed, so Windows SmartScreen may say it is unrecognised: choose *More info → Run anyway*. Your data lives in `%LOCALAPPDATA%\Mochi\app\data` and is kept through updates and uninstalls. Coming from an older install? *Settings → Move data from an old install*. The desktop app listens on this computer only; to reach it from a phone, set `server.host` in `app\config.json`.

**Windows, no install:** download `Mochi-…-windows-portable.zip` from the [latest release](https://github.com/bosen12/danbooru_tag_mochi/releases/latest), unzip it anywhere, and double-click `start.bat` (Python is inside). Then continue from step 1 below. Or get the code with git:

```bash
git clone https://github.com/bosen12/danbooru_tag_mochi.git
cd danbooru_tag_mochi
```

1. **Start ComfyUI** (the regular version on port 8188 or ComfyUI Desktop on 8000; Mochi finds either. Elsewhere, click the Comfy indicator in the top bar and enter the URL).
2. **Start Mochi.**
   - Windows: double-click `start.bat`. It finds Python (or opens the download page if you have none) and opens your browser.
   - macOS / Linux: `./start.sh`, or `python3 server.py` and open <http://127.0.0.1:8796>.
3. **Pick a card or two, then press Draw & generate.** On the first open every section count is 0, so an empty pool only gives you a plain "1girl, solo" or "1boy, solo". Click a few cards in the library, raise the section counts, or switch on **Smart fill** in the draw bar to have the rest filled in. Mochi picks an Illustrious / SDXL checkpoint from ComfyUI's list until you choose one with the model button in the top bar. **Tour** in the top bar walks you through each room.

Keep the server window open. After updating, reload the page with **Ctrl+F5**.

**Install as an app.** In Chrome or Edge, **Install app** appears in the top bar (or use the install icon in the address bar): Mochi gets its own window and a desktop / Start menu icon, with shortcuts to each room. On a phone, add it to the home screen (Safari: Share → Add to Home Screen; over Tailscale use `tailscale serve` so the page is HTTPS). The server still has to be running.

**Light or dark.** Until you choose, Mochi follows your system's light or dark setting. The half-moon button next to the language globe switches between dark and **Light** (cream paper, ink text). The choice is remembered across rooms and tabs. On a phone the button sits in the tool row.

### Prepared on first start

| What | Size | How | Skip |
|---|---|---|---|
| Card art, all ages (9,000+ cards) | ~110 MB + ~355 MB | Downloaded from this repo's [card art releases](https://github.com/bosen12/danbooru_tag_mochi/releases?q=card-art) in two parts: thumbnails first (the card library shows pictures after a couple of minutes, reload when the panel says so), then full-size images in the background. Checked with SHA-256, unpacked into `web/cards/`. Resumes if interrupted; never overwrites cards you baked yourself | `NO_CARD_FETCH=1` |
| Character card art (1,200+ anime and game characters) | — | Not published (copyrighted characters). Every start checks it: up to 20 missing are baked straight away, more than that (about two hours the first time) and the page asks first (Bake / Not now / Never ask) | `.no-character-bake` file or answer *Never ask* |
| Sensitive / explicit card art | — | Not published. Once the download is in, the page asks whether to bake them with your checkpoint (`scripts/bake_card_art.py`). Missing or outdated all-ages cards are baked without asking | `NO_CARD_BAKE=1` or a `.no-card-bake` file |
| [Pillow](https://python-pillow.org/) | ~7 MB | Installed into the Python that runs `server.py` (or your user folder) so LoRA and checkpoint previews are shrunk to small WebP files: the checkpoint panel opens with about 1 MB instead of 20 MB. Without it everything still works and previews load at full size | `NO_PILLOW_INSTALL=1` |
| [NumPy](https://numpy.org/) | ~15 MB | Runs the Smart fill model. Installed the same way as Pillow; no restart needed. Without it only Smart fill is unavailable | `NO_NUMPY_INSTALL=1` |
| Hires upscale model `RealESRGAN_x4plus_anime_6B` | ~18 MB | Saved to ComfyUI's `models/upscale_models` | `NO_UPSCALE_FETCH=1` |
| [ComfyUI LoRA Manager](https://github.com/willmiao/ComfyUI-Lora-Manager) (custom node) | small | The LoRA panel takes its list, preview images and Civitai trigger words from it, and the checkpoint panel its names and previews. Optional: the setup panel asks before installing it into `custom_nodes`, installing packages with ComfyUI's own Python, or adding the Details link patch. Choose Allow / Not now / Never ask; restart ComfyUI after installation | `NO_LORA_MANAGER_FETCH=1` |
| Pose reference (OpenPose ControlNet + `comfyui_controlnet_aux`) | ~2.5 GB | Optional. The page asks first (install / not now / never); ComfyUI needs one restart afterwards | `NO_POSE_FETCH=1` or answer *never* |
| Face fix (FaceDetailer: ComfyUI-Impact-Pack + Impact-Subpack, `face_yolov8m.pt`, SAM `sam_vit_b`) | ~425 MB | Optional. The page asks first; ComfyUI needs one restart afterwards. Adds **Face fix** next to Hires under each image; with SAM only the face shape is redrawn, so bangs and hair ornaments stay as they are | `NO_FACE_FETCH=1` or answer *never* |
| Image parsing ([ComfyUI-WD14-Tagger](https://github.com/pysssss/ComfyUI-WD14-Tagger), [`wd-vit-tagger-v3`](https://huggingface.co/SmilingWolf/wd-vit-tagger-v3)) | ~380 MB | Optional. The page asks first; ComfyUI needs one restart if the node was missing. Powers the Parse Pool. If you already have the node, only the model is offered | `NO_TAGGER_FETCH=1` or answer *never* |
| Image parsing without ComfyUI ([PixAI Tagger v1.0](https://huggingface.co/nocturna/pixai-tagger-v1.0-onnx)) | ~940 MB + its own Python environment (about 2 GB on disk) | Optional. Only when you choose PixAI in the Parse Pool settings or press its download button; it starts on the first image | Don't choose it |

**One launch does all of it**, on Windows, macOS and Linux alike. The server does the work in the background and a panel in the lower-left corner of the page shows each step, asks before optional LoRA installation/patching, pose setup, face fix, image parsing and adult card baking, and offers **Restart ComfyUI** after something is installed into it (through ComfyUI-Manager; otherwise restart it yourself). If ComfyUI is not running yet, the steps that need it wait and continue as soon as you start it; there is no need to run `start.bat` again. The page opens straight away with placeholder cards; the panel tells you when to reload. Everything is logged in `data/setup.log`. People who already have everything never see the panel.

Get the newest version from the [latest release](https://github.com/bosen12/danbooru_tag_mochi/releases/latest). See [release notes](CHANGELOG.md) and the [verification record](docs/RELEASE_VERIFICATION.md) for tested environments and limitations.

## Configuration

**No configuration file is needed.** Everything a normal setup changes is in the page:

- **ComfyUI address**: the Comfy indicator in the top bar.
- **LoRA folder / checkpoint folder**: the **Preferred folder** button in the LoRA and checkpoint pickers. Pick one of the folders ComfyUI reports (with model counts), paste a path, or press *Choose folder…* for a folder window on this computer. Only models in that folder are listed; *All* goes back to everything ComfyUI knows.
- **Checkpoint**: the model button in the top bar.

These are saved in `data/settings.json`. `config.json` (from `config.example.json`, git-ignored) is still read for advanced settings such as the port, host and timeouts; anything set in the page takes precedence.

A fresh clone usually needs nothing at all: checkpoints and LoRAs come from ComfyUI, and with ComfyUI LoRA Manager (optional in first-time setup) they have names, preview images and trigger words. Previews are relayed by this server, so they also show on a phone over Tailscale.

Windows also respects `PORT` and `HOST` set before launch. For example, `set PORT=18812` then `start.bat` opens port 18812. Both launchers require Python 3.9+. Choosing **Never ask** for LoRA setup creates `.no-lora-manager-fetch`; delete it to restore the question. `NO_SETUP=1` skips every background setup step.

| `config.json` | Meaning |
|---|---|
| `comfy.api` | ComfyUI address (also editable from the Comfy indicator in the top bar) |
| `comfy.ckpt` | Default checkpoint. Must match ComfyUI's list **exactly**, including subfolders |
| `comfy.checkpointDir` | Enables checkpoint preview images. Generation works without it |
| `paths.loraRoot` | Only without ComfyUI LoRA Manager: scan this folder for LoRA previews and trigger words. Empty = ask ComfyUI for the bare list |
| `server.port` / `server.host` / `server.allowNet` | Default `8796`, `127.0.0.1`, loopback and Tailscale only. `start.bat` / `start.sh` use the port from here, but always listen on every network card so your phone can connect; set the `HOST` environment variable to change that |
| `server.allowHost` | Only if you open Mochi through your own domain (reverse proxy): the names to accept, comma-separated, `*.example.com` works. IP addresses, computer names, `*.ts.net` and `*.local` need nothing |
| `client.streamIdleMs` | How long ComfyUI may stay silent before an image is abandoned. Raise it for slow GPUs (for example AMD ROCm) |
| `output.keep` | Keep only the latest N images Mochi saved in ComfyUI's `output/danbooru_case` (default 200); older ones go to the Recycle Bin (deleted on macOS/Linux). Images saved to the Gallery have their own copy. `0` = never clean up |

Environment variables override the file: `COMFY_API`, `COMFY_CKPT`, `PORT`, `HOST`, `ALLOW_NET`, `ALLOW_HOST`, `LORA_ROOT`.

**Your own ComfyUI workflow.** Drop any PNG that ComfyUI made with it on the Workflow panel (the image carries the workflow), or a JSON from *Export (API)*. The positive prompt node is detected for you. The panel shows what Mochi changes: every sampler's seed (including `noise_seed`, two-pass Hires and linked seed primitives), the size, and optionally the checkpoint. LoRAs picked in the LoRA panel are added after the checkpoint when the workflow has none mapped. The stored workflow is never modified.

ComfyUI LoRA Manager is a separate project (GPLv3). It is installed into your own ComfyUI, not shipped with Mochi. So that **Details** in the LoRA panel opens that LoRA directly (`/loras?open=<folder>/<file>`), with your permission in the setup panel, Mochi adds a few lines to LoRA Manager's `static/js/loras.js` (`scripts/fetch_lora_manager.py --patch`, no ComfyUI restart). An update of LoRA Manager replaces the file; Mochi asks again before re-applying it on the next start, and leaves the file alone if it no longer looks as expected. On a phone (Tailscale) these links point at this computer's ComfyUI, so they only open if ComfyUI was started with `--listen`; Mochi checks first and hides them otherwise (Details then opens Civitai; previews still show, because this server relays them).

**Discord.** The Discord button in the top bar takes a channel webhook URL, and generated images are posted there. The URL is stored in `.secrets/`, never committed and never sent back to the browser. You can also add channels (up to 20), each with its own webhook and conditions — rating, 1–3 characters and/or 1–5 tags, "any" or "all" — and compact or full posts. An image goes to every channel it matches; images that match none go to the main webhook. A result's details also have "New Discord channel from this", which fills in its characters and rating.

**Phones.** `start.bat` binds `0.0.0.0` but accepts only loopback and Tailscale (`100.64.0.0/10`). On a phone, use the `Tailscale http://100.x.x.x:8796/` address printed in the server window.

## Use it from an AI (MCP)

`mcp/mochi-mcp.mjs` is an MCP server that lets Claude (Claude Code, Claude Desktop), Codex or Grok Build use Mochi's vocabulary and draw rules: search cards in English or Chinese, explain a card (what it excludes, what it brings along, which content levels, ratings and eras allow it), check whether a set of cards fits together, and draw a prompt with the source of every card (pinned, implied, random), weights such as `(smile:1.3)`, and the reason for anything removed. These need only Node.js. With Mochi running it can also use your decks, custom cards and favorite characters; with ComfyUI too, it can generate and then fix faces or upscale: images go through Mochi's queue, the top bar shows "AI", and results land in the Gallery's history. Without a content level or rating it draws all-ages prompts. It only searches, draws and generates; it never deletes, changes settings or posts to Discord, and words about minors are refused. Setup for each AI is in [mcp/README.md](mcp/README.md), for example:

```bash
claude mcp add --scope user mochi -- node /path/to/danbooru_tag_mochi/mcp/mochi-mcp.mjs
```

## Your data

Everything you create stays in `data/` (git-ignored): card usage, decks, card groups, custom cards (`data/custom_cards.json`, their art in `data/custom_cards/`), the gallery, the generation history, imported workflows and a webp cache of results. To move to another machine, copy `data/` and `config.json`.

## Layout

```
server.py            API, generation queue, ComfyUI proxy, static files
card_usage.py …      server side of the card book, decks, gallery, history, LoRAs, workflows
web/                 front end (no build step; the browser loads ES modules directly)
  engine.js          draw engine: rules, mutual exclusion, implications, ratings
  lexicon.json       tags, Chinese names, categories, exclusion groups (generated, see below)
  lexicon_parts/     lexicon sources: the tag lists lexicon.json is built from
  index.html …       the five rooms
  i18n.js, locales/  the English edition
  cards/             card art (downloaded or baked; not in git)
  related_tags.json  related cards for the card details and related fill (generated, see below)
  tag_wiki.json      Danbooru wiki text for the card details (generated, see below)
mcp/                 MCP server for AIs (Claude, Codex, Grok Build)
card_tool/           merge-cards.bat: copy card art baked by an older install into a newer one
scripts/             card art download and baking, upscale model, pose reference, face fix nodes,
                     and the lexicon build (merge_lexicon.py, characters.json …)
tests/               node tests/test_i18n.mjs
```

## Editing the lexicon

`web/lexicon.json` is generated; do not edit it by hand. Its sources are `web/lexicon_parts/*.json`, the rules in `scripts/merge_lexicon.py` (with `groups.py`, `subgroups.py` and the tag modules it imports), and `scripts/characters.json`: every character with its series, gender, post count and whether it is banned, and why. Rebuild in this order:

```bash
python scripts/merge_lexicon.py
python scripts/add_zh.py          # always right after merge: attaches the Chinese names
python scripts/tag_dates.py       # Card Book "added" date for new cards; existing dates are kept
<ComfyUI>/python_embeded/python.exe scripts/token_counts.py  # CLIP token count of every tag (web/token_counts.json; needs transformers)
node scripts/card_art.mjs --write # card art prompts (scripts/card_jobs.json)
python scripts/bake_card_art.py   # bake only the cards that are missing
```

The related cards and wiki text are rebuilt separately; both keep every tag, including blocked ones, and only the hard ban lists hide them on screen:

```bash
python scripts/related_from_dataset.py --download  # full Danbooru tag set from Hugging Face (613 MB)
python scripts/related_from_dataset.py --aliases   # Danbooru tag aliases (old → new names)
python scripts/related_from_dataset.py             # writes web/related_tags.json
python scripts/fetch_tag_wiki.py --fetch           # all Danbooru wiki pages, writes web/tag_wiki.json
```

Check new tags against Danbooru first with `node scripts/verify_danbooru_tags.mjs <tags…>`. `tests/test_lexicon_rebuild.py` rebuilds the lexicon from these sources in a temporary folder and fails if it no longer matches `web/lexicon.json`. `python scripts/export_lexicon_xlsx.py` (needs `pip install openpyxl`) writes a lookup sheet, `danbooru_lexicon.xlsx`.

## Troubleshooting

- **The `.bat` window closes at once.** Install Python 3 with *Add python.exe to PATH* ticked, or run `py -3 server.py` in this folder to read the error.
- **"Port 8796 is already in use".** Mochi is probably already running: open <http://127.0.0.1:8796/>. To run a second copy, set `PORT` to another port first.
- **The top bar keeps saying Comfy is offline.** Start ComfyUI; Mochi finds it on 8188 or ComfyUI Desktop's 8000 by itself and connects within seconds. If ComfyUI runs elsewhere (another port, another computer), click the Comfy indicator and enter its URL.
- **A phone on the same Wi-Fi gets “not allowed”.** By default only this computer and Tailscale devices can connect. Use Tailscale (works away from home too), or restart Mochi with `ALLOW_NET` including your home network; the page on the phone shows the exact line to use.
- **Cards show only text, no pictures.** First start is still downloading the card art. Thumbnails arrive first, the larger full-size images follow (sizes are in [Prepared on first start](#prepared-on-first-start)); GitHub release downloads can be slow, and the panel shows how many minutes are left; the panel in the lower-left shows progress and tells you when to reload.
- **The LoRA panel has no previews or trigger words.** Allow the ComfyUI LoRA Manager install in the setup panel, then restart ComfyUI once.
- **"Could not load the card library".** Open Mochi through `start.bat`, `start.sh` or `server.py`, not by opening the HTML file.
- **Generation stops half-way.** Raise `client.streamIdleMs` for slow GPUs.
- **Moving to a new version.** In the new install open **Settings** (the gear in the top bar) → **Move data from an old install**, paste the old Mochi folder and tick what to bring: card art, favorite characters and cards, groups, decks, custom cards, the gallery, history, usage counts, workflows and server settings. Everything is merged: decks, groups and custom cards keep whichever side was edited last, gallery works, history and settings take the old version, things only in the new install stay, things you already moved once and then deleted don't come back, card art only fills in what's missing, and every file that changes is first backed up to an `import-backup-<date-time>` folder next to it. Keys and `config.json` are unticked by default. A progress bar shows the copy; reload the page afterwards (restart Mochi if you moved `config.json`). Ink Pool rules, the Results wall and the discard tray live in the browser: open the new install in the same browser on the same port to keep them. The desktop app has its own storage, so these three do not carry over between it and a browser.
- **A new install is missing cards an older one had baked.** Run `card_tool/merge-cards.bat` (or `python card_tool/merge_cards.py OLD NEW`) and paste the two folders (the `web/cards` folder or the whole install). Cards the new install lacks are copied over with their thumbnails and manifest entries; cards it already has are left alone, never-drawn words and banned characters are skipped, and `manifest.json` is backed up first.
- **No live preview while an image is drawing (ComfyUI Desktop).** Mochi asks ComfyUI for a latent2rgb preview on each image when ComfyUI was not started with its own `--preview-method`. That needs a recent ComfyUI; on an older one, update ComfyUI Desktop or set its preview method in ComfyUI's own server settings. Set `comfy.previewMethod` in `config.json` (`auto`, `latent2rgb`, `taesd`, `none`) to choose yourself.

## Tests

```bash
python tests/run.py
# Optional browser checks, after installing Playwright:
python tests/run.py --browser
```

Core engine, setup decisions, asset handling, server behavior and clean-copy HTTP checks. Node.js 22.15+ is required for development tests. See [CONTRIBUTING.md](CONTRIBUTING.md).

Language detection, English translation, user content left untranslated, and selections kept across a language switch. ComfyUI is not needed.

## Community

The [Mochi Discord server](https://discord.gg/UtDK9w3Hw) is the place to share prints, ask how something works, report bugs and request cards, rules or features. New versions and card art packs are announced there first. Bug reports and pull requests are also welcome on [GitHub](https://github.com/bosen12/danbooru_tag_mochi/issues).

## Contributing

Issues and pull requests are welcome. Run `python tests/run.py` and keep the CI green. See [CONTRIBUTING.md](CONTRIBUTING.md) for browser checks and contribution details. Most of the code here is synced from the [danbooru_tag_random](https://github.com/bosen12/danbooru_tag_random) workspace, so a merged change is carried over there by the maintainer; you do not need to do anything for that. For new interface text, add the English line to `web/locales/en.js`.

## License

Mochi code is distributed under **GNU GPLv3 only (`GPL-3.0-only`)**, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Commercial use is allowed; distributing a modified application requires preserving notices and providing the corresponding source under GPLv3. Code previously published under MIT, including v1.0, retains those existing permissions; the earlier notice is preserved in [LICENSES/MIT-prior-versions.txt](LICENSES/MIT-prior-versions.txt). The card illustrations in the release downloads are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): use and adapt them freely, crediting “card art from danbooru_tag_mochi by bosen12”. The bundled fonts (Chiron Hei HK, Chiron Sung HK for Chinese headings, IBM Plex Sans for the English edition, IBM Plex Mono, and a Noto Serif TC subset for the films) are under the SIL Open Font License 1.1 (`web/fonts/OFL*.txt`); the pages load no fonts from other sites; three.js is MIT (`web/vendor/three/LICENSE`). Tag names come from Danbooru. You are responsible for what you generate.

---

<a id="繁體中文"></a>

# 墨池 Mochi · Danbooru 卡牌生圖工作臺

原作者：[bosen12](https://github.com/bosen12) · 程式授權：GPLv3 · [加入 Discord 伺服器](https://discord.gg/UtDK9w3Hw)

把 Danbooru 標籤做成一張張有插畫的牌：挑幾張放進合成池，引擎依規則抽牌補齊，整組送進本機的 ComfyUI（WAI / Illustrious SDXL）生圖。也支援 Pony、Anima、Krea 2、Z-Image Turbo、MOSS-Image：照 LoRA Manager 的基礎模型判斷是哪一家，提示詞換成那一家的格式，UNET 那幾家走自己的工作流，每家各存一套步數、CFG、採樣器、排程。負面提示詞可以照家族、單一底模或自訂工作流程各改一份：在預設上劃掉、加字，或整串自己寫；分級補的字和防未成年的字一定會加上。選 LoRA 時預設只看跟底模相配的，也能照最新加入、最常用排序。

有問題、想分享作品、許願新牌：**[加入墨池的 Discord](https://discord.gg/UtDK9w3Hw)**。

畫面是中文或英文（依瀏覽器語言自動選，頂欄地球選單可切換）；真正送給 ComfyUI 的永遠是英文 tag。

> **成人向。** 這個工具可以產生成人內容，頂欄的分級預設是「全年齡」。詞庫與負向提示詞會擋 `loli`、`shota`、`teen`、`child` 等字，這些牌永遠不會畫也不會抽。
>
> **禁止生成未成年人的性影像。** 不得用本軟體產生未滿 18 歲者、或是未成年／外觀像未成年的角色（包括虛構角色）的性或性暗示影像。內建的封鎖只是最低限度的防護，不代表沒被擋的就可以；為了產生這類影像而移除或繞過防護，就是濫用。
>
> 伺服器只在你自己的機器上跑，預設只接受本機與 Tailscale 的連線。

墨池是 [danbooru_tag_random](https://github.com/bosen12/danbooru_tag_random)（排字匣）的卡牌介面，獨立出來發布。

截圖見上方英文段落（介面中英文都有，依瀏覽器語言切換）。

示範影片（1 分鐘，接真的 ComfyUI 即時錄的，一般級別）：見上方英文段落的 ▶ 縮圖，或直接開 [mochi-demo.mp4](https://github.com/bosen12/danbooru_tag_mochi/raw/main/.github/mochi-demo.mp4)。

## AI補牌

放一兩張牌，**AI補牌**就會補上搭得起來的牌。例如只給「1個女性、釣魚」（`1girl, fishing`），有一次補出：

> holding fishing rod, boat, watercraft, fish, shorts, scenery, blue sky, wide shot, black hair, water, solo, short hair, shirt, barefoot, day

它是替墨池訓練的小型神經網路，學自約 295 萬張 Danbooru 貼文。模型就放在這個 repo 裡（`web/tag_completer.npz`，20 MB），用 CPU 跑，不用連網、API 金鑰或大型語言模型。能補 11,721 種標籤，在作者的電腦上補 15 張約半秒。

**不用另外設定**　第一次啟動時，墨池會在背景裝好 [NumPy](https://numpy.org/)，裝好就能用。萬一裝不起來，用啟動墨池的那個 Python 執行 `python -m pip install numpy`。

v1.13 起才有：免安裝包和 git 都有；桌面版目前還是 v1.12，還沒有 AI補牌。

**怎麼用**

- **自己補**：先在合成池放牌，打開「AI補牌」，可以一張一張加，也可以整批補入。不喜歡就換一批，你自己選的牌會留著。
- **每次抽牌都補**：在抽牌列打開「AI補牌」。「AI先」是模型先補、規則引擎再補齊；「引擎先」相反。
- **看它怎麼想**：「補牌解析」會一步步說明這一手是怎麼補出來的，也看得到 AI 多常補到某張牌（量大時會自己用 N 卡或 A 卡加速，借的是 ComfyUI 的 PyTorch；沒有就用 CPU）。選用下載 280 MB 的資料後，還能看每張牌在 1,174 萬張 Danbooru 圖裡多常見。（「多常見」和現在這版補牌解析比 v1.13 新：用 git 的現在就有，免安裝包等下一版。）

**補得搭不搭**　我們自己的測試（2026 年 12 月）：29 組全年齡短題目，每組補 3 手，每手 15 張。某個標籤在符合題目的真實 Danbooru 貼文裡，出現比例至少是平常的 1.5 倍，就算搭。

| | 搭的牌 | 突兀的牌 |
|---|---|---|
| 墨池 AI補牌 | 75% | 0.7% |
| [ComfyUI-Generator-Pack](https://github.com/alchemine/comfyui-generator-pack) 的 Tags Generator | 69% | 4% |

Tags Generator 快很多，認得的標籤也比較多。這個測試量的是標籤搭不搭，不是圖好不好看。

**限制**　它只懂 Danbooru 標籤，不懂句子。少見的標籤和特別的組合會補得比較不準，生圖前先看一眼補了什麼。

## 五個房間

| 房間 | 做什麼 |
|---|---|
| **墨池** `/` | 左邊字盒依花色（人數、角色、長相、服裝、姿勢、場景、風格）翻牌，中英文都能搜。點牌或拖進**合成池**＝每張圖都一定有；剩下的格子由引擎抽牌補齊。底下的規則管時代、畫面裡有誰、姿勢參考、尺寸；尺度由姿勢的尺度格決定（見下）。可以一次抽幾張、無限抽、只抽牌不生圖。 |
| **疊印台** `/fuse.html` | 一張牌一層墨：放的牌照花色疊進六列卡池，灰色的影子是引擎補的牌。四張同種子的試印即時重抽，看清楚加了這張之後引擎補了什麼，挑一張再付印。 |
| **卡冊** `/book.html` | 每張牌用過幾次、收藏和撤下的比例、這張牌進過哪些圖。成就牆。做自己的**自製牌**。 |
| **作品冊** `/album.html` | 收藏的成品、每一張出圖的日誌、每個底模和 LoRA 的成績單；「照這張再印」把牌、份量、時代、種子、尺寸、底模、LoRA 一起帶回墨池；點牌名打開卡冊那張牌。 |
| **解析池** `/parse.html` | 把圖拖進來、貼上或選一張，ComfyUI 的 [WD14 Tagger](https://github.com/pysssss/ComfyUI-WD14-Tagger) （或內建的 [PixAI Tagger v1.0](https://huggingface.co/nocturna/pixai-tagger-v1.0-onnx)，不用開 ComfyUI）幾秒內認出畫面裡的字，詞庫有的變成牌，照花色排好、標「確定」或「可能」。點一張就不帶它、可以只要確定的，挑好帶去合成池或疊印台。模型、最低信心、角色門檻、不要的字在「解析設定」裡調。 |

**電腦版卡冊**　牌面可切換緊湊、標準或大圖。按 **/** 搜尋，按 **↓** 進入牌格，用方向鍵移動，按 **Enter** 查看卡片。按 **＋** 可跨搜尋選牌，展開「已選」即可檢查、逐張取消或回到墨池。

**電腦版操作**　開啟「緊湊」後，字盒每列顯示四張牌，瀏覽器會記住這個偏好。按 **/** 搜尋，按 **Enter** 放入第一張，或按 **↓** 進入牌格。「複製已選詞」會保留目前分級可用的已選詞及權重，不含隨機補抽。

**選擇操作方式**：墨池與疊印台共用三十組起手式，每次重新開頁或清空後隨機選三組，也可按「換一組」換掉；一般畫面重畫會保留當前選項。尺寸直接可選。疊印台先比較四組候選提示詞，髮色、服裝、姿勢與場景都有文字摘要，≠ 標出與已選試印不同的內容；按付印才會生成圖片。手機會先顯示候選，再往下看卡牌。兩個工作區的選牌與規則各自獨立，交接按鈕會把牌與權重一起帶去目的地。目的地已有牌時，按鈕標出將替換的張數；若會移除舊牌或改變權重，確認前可查看差異。

**第一次打開**：每段抽幾個都是 0、人物不限，抽的時候只用合成池裡放的牌；把某一段調上去，引擎才會替那一段補牌。**選擇補抽種類**：長相、服裝、姿勢設 1–4，場景設 1–3 時，可指定補抽種類，每種最多一張隨機牌，必要附帶可能增加相關標籤；更高數字沿用自由補抽。「更多種類」可選種族、妝容、裸身、衣服狀態、性愛、走光、天氣、道具與鏡頭效果。姿勢有四個**尺度格**：活動 < 誘惑 < 走光 < 性愛。每張的尺度取它挑到的尺度格（姿勢 5 張以上時，每張從亮著的尺度格挑一個）和合成池姿勢牌裡最高的一級，引擎補的姿勢不會比它高；沒挑到尺度格就只補身體、表情、鏡頭、視線。在「**尺度格的小分類**」（墨池在姿勢的群組面板，疊印台在規則底下）可以勾每格從哪些小分類抽（一個都不勾＝整組；誘惑預設只抽曖昧情境），誘惑、走光、性愛還能設每張圖抽幾張（範圍，例如 1～2）。「自動」照原本的抽法；設了範圍就少了另外補（不佔姿勢張數）、多了不再加；一格抽好幾張時可選不同小分類優先或整池隨機。勾了群組的牌優先。全年齡停用走光、性愛。成品標的尺度照實際送出的姿勢牌。釘選、指定必抽及必要附帶照樣保留，仍須符合相容規則。

**補牌跳過清單**　連到同一台墨池伺服器的裝置共用 `data/ai_fill_skip.json`。每個瀏覽器首次連線會自動合併原有清單，離線時的修改會在恢復連線後同步。「不算／跳過」只影響 AI 補牌。

**避開重複**　AI 補牌面板裡「連鎖推理」旁邊的「避開重複」（預設開），讓連抽時少出現整套幾乎相同的補牌；切換後從下一次補牌生效。它記最近 100 批 AI 補牌的整手牌（每批最多 50 張），只存在這個瀏覽器的 localStorage：同一個瀏覽器的分頁共用，不存到伺服器、不同步到其他裝置，清掉瀏覽器資料就沒了。它只調低跟先前相似的那幾批裡的牌的分數，不會禁掉任何牌，也不動跳過清單。「AI 先」和「引擎先」都一樣會避開；面板和疊印台只有開「連鎖推理」時才用。關掉時 AI 補牌跟原本一模一樣，但仍照常記錄，再打開馬上接得上。

**不限制與分級**　開著「不限制」時所有牌照樣放行，AI 補牌也會參考旁邊選的分級：色情完整參考，全年齡、敏感只參考一半，開放的牌仍有機會出現。

**保存牌**：偏好卡牌是長期常用的單張牌，不限張數（墨池、卡冊同一份，疊印台另一份）；卡冊牌上的「＋」一律把牌送去墨池合成池、人留在卡冊繼續挑，展開偏好卡牌時點牌就收進那一排；牌組保存整組選牌與權重，方便重複套用。**卡片群組**是抽牌的候選池：在卡冊上方的群組書架替長相、服裝、姿勢、場景各建好幾組（按 ＋ 再點牌蓋章加進去），墨池「每段抽幾個」每一段旁邊選要從哪幾組抽。群組只管它有放牌的格子，其他照常抽；同一個面板也能設每組每張抽幾張，以及每一格（飾品、道具、眼睛…）從哪幾個小分類抽、抽幾張（0 張起，也可以是隨機範圍）。勾了好幾組時，每張可以整組一起用，也可以混著抽。作品冊會區分只有配方與圖片讀取失敗，後者可以重試。

**自製牌**：把常用的幾張牌（可以調權重）加上詞庫沒有的字，包成一張自己的牌。卡冊花色最後一格「自製」→「新增自製牌」，或從墨池、疊印台成品、作品冊的「做成自製牌」，牌組面板的「存成自製牌」帶著內容過來。「挑牌」就是完整的字盒（花色、細分類、搜尋、滑鼠停著的放大卡都跟墨池一樣，照這張的分級收牌，Enter 加第一張，字盒沒有的字一鍵加進來），也可以「貼提示詞」：詞庫有的自動變成牌、對不到的放進「詞庫外」（`(tag:1.2)` 的權重會讀進來，拼法很像的會問「是不是…」）。分級不能低於裡面的牌。「填入」是真的送去生圖的，「卡面」只拿來烤這張牌的插畫（自動產生、可以改）。「烤卡面預覽」照你填的種子（或隨機）烤一張，按存檔才換上。墨池、疊印台裡，引擎把它當成裡面那幾張牌（照樣補其他段、照樣檢查互斥），詞庫外的字接在人數後面；引擎隨機抽牌不會抽到它。「複製分享碼」是一行 `mochi-card:` 開頭的文字，貼到 Discord；卡冊的「貼上分享碼」就能匯入。未成年相關的字、禁用角色在貼上、存檔、烤卡面時都會擋。

**角色**：1,200 多個成年的動漫、遊戲角色（約兒、瑪奇瑪、雷電將軍、里維…）自己一個花色，分動漫、遊戲兩串，再照作品分格（航海王、鬼滅之刃…；明日方舟、原神…）。可以釘一個或好幾個，或在墨池的規則打開「抽角色」，只替「人物」選中的性別抽角色（最多三個，作品不挑）；手動釘的角色照留。「只抽同系列」打開時，抽的角色都跟釘的角色同一部作品；沒釘就先挑一部人數、性別湊得齊的。「加入系列名」會在角色後面接作品名。畫面裡有角色時，引擎不再抽髮色、髮型、瞳色、體型這些會改掉角色是誰的特徵。未成年、學生、外觀像兒童、真人或 VTuber、非人形、年齡查不到的角色一律禁用：不是牌、貼上提示詞會被拿掉、送去生圖伺服器也會擋。

**卡片詳情**：字盒、卡冊的牌按右鍵打開詳情，有這張牌在 Danbooru wiki 的說明（第一段英文原文；已經廢棄的字會列出改用哪些）和「**相關的牌**」：Danbooru 上最常跟它一起出現的牌。三個點代表有多相關（滑鼠移到牌上看數值，0～1）。點相關的牌，同一個視窗就換成那張；最上面一排「← 制服 › 水手服 › 百褶裙」可以點回去，按一次關閉就全關。牌角的 ＋ 放進合成池、不關詳情。相關度是用 Danbooru 全站的標籤資料（約一千一百七十萬張圖）算的，不是抽樣。

**補相關牌**：墨池的「更多規則 → 補相關牌」會把合成池那幾張牌的相關牌補進每張圖：選幾個點以上（●○○、●●○、●●●）和最多幾張。最相關的先補；過不了規則的（同一格、時代、尺度、永遠不抽的字）跳過、換下一張。補進來的牌在成品上標「補相關」。合成池的牌按右鍵會跳出小面板，先列出它的相關牌，按了就帶進合成池，不會擠掉你放的牌。預設關著；關著時抽牌跟原本一模一樣。

另外有兩支在頁面裡即時產生的影片：**介紹影片**（`/intro.html`，3 分鐘）和**使用教學**（`/tutorial.html`，4 分半）。頂欄的「導覽」會一步一步帶你操作。**原理**（`/arch.html`）用真的引擎示範抽牌、規則和整個架構；**介紹頁**（`/about.html`）是一頁看完的介紹，附 Discord 和 GitHub 連結。頂欄的「社群」打開 Discord 邀請；第一次來會問一次要不要加入。

**動效與鍵盤操作**。從頂欄的齒輪開啟「設定 → 動效強度」。可選跟隨系統、完整、輕量、極簡或關閉。輕量會限制同時飛行的牌數，極簡只保留短淡化與顏色回饋。系統的減少動態偏好優先。選擇會保存在這個瀏覽器，分頁之間也會同步。

墨池裡選中合成池的牌後，按 Alt 加左右方向鍵可調整順序。份量選單可用方向鍵微調。疊印台按 Z 撤回，按 Ctrl+Shift+Z（Mac 用 ⌘+Shift+Z）或點「重做」恢復剛撤回的操作。

## 你需要先有什麼

Python 3.9 以上（只用標準函式庫；第一次啟動會自動裝 Pillow 做預覽縮圖、NumPy 給 [AI補牌](#ai補牌)用；沒裝成，其他功能照樣能用）、ComfyUI（自動找 `127.0.0.1:8188`，或 ComfyUI Desktop 的 `8000`）、SDXL checkpoint（建議 WAI / Illustrious）、近三年的 Chrome / Edge / Firefox / Safari。

**沒有 ComfyUI？內建生圖引擎（實驗功能）。** 打開「設定 → 實驗功能 → 內建生圖引擎」：ComfyUI 沒開或當掉時，墨池用自己的引擎生圖（ComfyUI 原封不動的推論核心），ComfyUI 回來就換回去。有 ComfyUI 的借用它的 Python 和模型；沒有的，準備面板會問要不要下載引擎（NVIDIA 約 3 GB，Mac、CPU 約 1 GB）和 WAI-Illustrious v17 底模（約 6.9 GB）。支援 Windows x64、Linux x64 的 NVIDIA 顯示卡；實驗中：Windows 11 上的 AMD Radeon RX 9000／7900／7800／7700（AMD 的 ROCm 版，驅動要 Adrenalin 26.2.2 以上）和 Apple 晶片的 Mac。沒有能用的顯示卡也可以用 CPU 跑，但一張圖要好幾分鐘以上。支援 SDXL 底模、LoRA、高清修復、烘卡面；修臉、姿勢參考在內建引擎不開放。左下的準備面板會顯示預熱進度。

## 上手

**Windows 桌面版（最簡單）：** 到 [v1.12 的 Release](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.12) 下載 `Mochi-v1.12-windows-setup.exe` 執行。只裝給你自己（不用系統管理員），墨池開在自己的視窗裡、附了 Python，每次開啟會告訴你有沒有新版。安裝檔沒有程式碼簽章，Windows SmartScreen 可能說「無法辨識的應用程式」：按「其他資訊 → 仍要執行」。你的資料在 `%LOCALAPPDATA%\Mochi\app\data`，更新、解除安裝都會留著。從舊版換過來：「設定 → 從舊版搬資料」。桌面版只讓這台電腦連；要讓手機連，在 `app\config.json` 設 `server.host`。

**Windows、不想安裝：** 到[最新的 Release](https://github.com/bosen12/danbooru_tag_mochi/releases/latest) 下載 `Mochi-…-windows-portable.zip`，解壓到任何地方，雙擊 `start.bat`（裡面附了 Python），接著從下面第 1 步開始。或是用 git 抓程式：

```bash
git clone https://github.com/bosen12/danbooru_tag_mochi.git
cd danbooru_tag_mochi
```

1. **先把 ComfyUI 開起來**（一般版 8188 或 ComfyUI Desktop 的 8000 都會自動找到；在別的位址就點頂欄的 Comfy 燈號填網址）。
2. **開墨池。** Windows 雙擊 `start.bat`（沒裝 Python 會直接打開下載頁）；macOS / Linux 跑 `./start.sh`，或 `python3 server.py` 再開 <http://127.0.0.1:8796>。
3. **先點一兩張牌，再按「抽並生圖」。** 第一次打開時每一段的張數都是 0，池子空著只會抽到人數那兩張（像「1個女性、單人」）。從牌庫點幾張喜歡的，或把張數調高，或打開抽牌列的「AI補牌」，其他的就會自動補上。底模在你用頂欄的模型按鈕選之前，墨池會從 ComfyUI 的清單挑一個 Illustrious／SDXL 的。頂欄的「導覽」會一步一步帶你走每個房間。

**安裝成 App**：Chrome、Edge 的頂欄會出現「安裝成 App」（或按網址列的安裝圖示），裝好後墨池有自己的視窗、桌面和開始選單的圖示，右鍵圖示可以直接開各個房間。手機可以加到主畫面（Safari：分享 → 加入主畫面；走 Tailscale 時用 `tailscale serve` 讓網頁是 HTTPS）。伺服器照樣要開著。

**淺色模式**：還沒選過時跟系統（照作業系統的淺／深）。頂欄語言地球旁邊的半月按鈕可以在深色和「淺色」（米白的紙、墨色的字）之間切換。選了會記住，各房間、各分頁都一樣。手機上這顆在工具列。

### 第一次啟動會準備的東西

| 東西 | 大小 | 怎麼來 | 不想要 |
|---|---|---|---|
| 卡牌插畫（全年齡，九千多張） | 約 110 MB＋355 MB | 從本 repo 的[卡面 Release](https://github.com/bosen12/danbooru_tag_mochi/releases?q=card-art) 分兩包下載：先抓縮圖（兩分鐘左右字盒就有圖，面板說可以就重新整理），大圖背景接著抓。驗 SHA-256、解到 `web/cards/`。斷了會接著抓；自己烘的圖不覆蓋 | `NO_CARD_FETCH=1` |
| 角色卡面（1,200 多個動漫、遊戲角色） | — | 不公開（版權角色）。每次啟動都檢查：缺 20 張以內直接烘；更多（第一次約兩小時）網頁上先問（烘／這次不要／不要再問） | `.no-character-bake` 檔或回答「不要再問」 |
| 敏感／色情分級的卡面 | — | 不公開。卡面下載好之後，網頁上問你要不要用你的底模烘；全年齡卡缺的、過時的直接烘，不問 | `NO_CARD_BAKE=1` 或 `.no-card-bake` 檔 |
| [Pillow](https://python-pillow.org/) | 約 7 MB | 裝進跑 `server.py` 的 Python（裝不進去就裝到使用者資料夾），LoRA、底模的預覽圖會縮成小的 WebP：底模面板一打開從約 20 MB 變成約 1 MB。沒裝也照樣能用，只是預覽圖給原圖 | `NO_PILLOW_INSTALL=1` |
| [NumPy](https://numpy.org/) | 約 15 MB | AI補牌的模型用它計算。跟 Pillow 一樣裝進跑 `server.py` 的 Python，裝好不用重開。沒裝只有 AI補牌不能用 | `NO_NUMPY_INSTALL=1` |
| Hires 放大模型 | 約 18 MB | 放進 ComfyUI 的 `models/upscale_models` | `NO_UPSCALE_FETCH=1` |
| [ComfyUI LoRA Manager](https://github.com/willmiao/ComfyUI-Lora-Manager)（custom node） | 不大 | LoRA 面板的清單、預覽圖、Civitai 觸發詞，底模面板的名稱和預覽圖都從它來。選用：準備面板先問「允許／這次不要／不要再問」，才裝進 `custom_nodes`、用 ComfyUI 自己的 Python 裝套件或補詳情連結；安裝完重開一次 ComfyUI | `NO_LORA_MANAGER_FETCH=1` |
| 姿勢參考（OpenPose ControlNet＋`comfyui_controlnet_aux`） | 約 2.5 GB | 選用。網頁上先問（安裝／這次不要／不要再問），裝完要重開一次 ComfyUI | `NO_POSE_FETCH=1` 或回答「不要再問」 |
| 修臉（FaceDetailer：ComfyUI-Impact-Pack＋Impact-Subpack、`face_yolov8m.pt`、SAM `sam_vit_b`） | 約 425 MB | 選用。網頁上先問，裝完要重開一次 ComfyUI。成品下 Hires 旁邊多一顆「修臉」；有 SAM 只重畫臉的形狀，瀏海、髮飾不跟著變 | `NO_FACE_FETCH=1` 或回答「不要再問」 |
| 圖片解析（[ComfyUI-WD14-Tagger](https://github.com/pysssss/ComfyUI-WD14-Tagger)、[`wd-vit-tagger-v3`](https://huggingface.co/SmilingWolf/wd-vit-tagger-v3)） | 約 380 MB | 選用。網頁上先問；原本沒有節點的話裝完要重開一次 ComfyUI。解析池用的。已經裝了節點的人只問要不要下載模型 | `NO_TAGGER_FETCH=1` 或回答「不要再問」 |
| 不用 ComfyUI 的圖片解析（[PixAI Tagger v1.0](https://huggingface.co/nocturna/pixai-tagger-v1.0-onnx)） | 約 940 MB，另有自己的 Python 環境（裝好約佔 2 GB） | 選用。在解析池的設定選了 PixAI、或按它的下載才抓；第一次解析時會自動開始 | 不選它就不會下載 |

**啟動一次就全部做完**（Windows、macOS、Linux 都一樣）：伺服器在背景做，網頁左下角的面板顯示每一步、詢問 LoRA 安裝／修補、姿勢參考、修臉、圖片解析與成人卡面烘焙，裝進 ComfyUI 的東西需要重開時給一顆「重開 ComfyUI」（透過 ComfyUI-Manager；沒有就自己重開）。ComfyUI 還沒開的話，要用到它的步驟會等，一開就接著做，不用再跑一次 `start.bat`。網頁照常先開（先是字的佔位牌），面板會告訴你什麼時候重新整理。過程記在 `data/setup.log`。東西都已經有的人完全看不到這個面板。

最新版本在 [Latest Release](https://github.com/bosen12/danbooru_tag_mochi/releases/latest)。已測環境和限制見 [發布紀錄](CHANGELOG.md) 與 [驗證紀錄](docs/RELEASE_VERIFICATION.md)。

## 設定

**不需要設定檔。** 一般會改的都在網頁上：ComfyUI 位址點頂欄的 Comfy 燈號；LoRA、底模的資料夾在 LoRA／底模面板的「**偏好路徑**」——點 ComfyUI 回報的資料夾（附模型數）、貼上路徑，或按「選資料夾…」在這台電腦上跳出資料夾視窗；只列那個資料夾底下的，按「全部」改回來。這些存在 `data/settings.json`。`config.json`（從 `config.example.json` 複製，不進版控）只剩埠號、逾時這類進階設定，網頁上設的優先。

Windows 會保留啟動前設定的 `PORT`／`HOST`；例如先 `set PORT=18812` 再跑 `start.bat`。兩種啟動檔都要求 Python 3.9+。LoRA 選「不要再問」會建立 `.no-lora-manager-fetch`，刪除此檔可恢復詢問；`NO_SETUP=1` 可略過所有背景準備。

新 clone 通常什麼都不用改：底模、LoRA 清單直接問 ComfyUI，有 LoRA Manager（準備面板可選擇安裝）就連預覽圖、觸發詞都有，手機走 Tailscale 也看得到。常用的有 `comfy.api`、`comfy.ckpt`（要跟 ComfyUI 清單一字不差）、`comfy.checkpointDir`（底模預覽圖）、`paths.loraRoot`（沒有 LoRA Manager 時才用：自己掃資料夾拿預覽圖與觸發詞）、`server.port`（預設 8796）、`client.streamIdleMs`（慢顯卡調大）、`output.keep`（ComfyUI 的 output/danbooru_case 只留最近幾張，預設 200，舊的移到資源回收筒；收進作品冊的另有一份；0 不清）。環境變數優先於設定檔。

LoRA 面板的「詳情」在 ComfyUI 的 LoRA Manager 直接打開那一個 LoRA：準備面板取得同意後，墨池才在它的 `static/js/loras.js` 補一小段（`scripts/fetch_lora_manager.py --patch`，不用重開 ComfyUI），LoRA Manager 更新蓋掉後下次啟動會先問再補。手機（Tailscale）上這些連結指向這台的 ComfyUI，ComfyUI 要用 `--listen` 開才點得開；連不到時連結會藏起來，「詳情」改開 Civitai（預覽圖照樣看得到）。

自己的 ComfyUI workflow：把 ComfyUI 用它畫的任何一張 PNG 拖進「工作流」面板（或用「匯出工作流 (API)」的 JSON）；種子每個取樣器都會換，LoRA 面板選的會接在底模後面，底模可以選跟著頂欄或保留工作流的。送到 Discord：頂欄的 Discord 按鈕貼上頻道 webhook；也可以另外開分頻道（最多 20 個），每個頻道有自己的 webhook 和條件（分級、角色 1～3 個、tag 1～5 個，「任一個／全部都要」），一張圖符合幾個就送幾個，都沒對到的送原本那條。成品詳情的「用這張開 Discord 頻道」會帶入那張的角色和分級。手機走 Tailscale，用黑窗印出的 `Tailscale http://100.x.x.x:8796/`。

你的資料（使用次數、牌組、卡片群組、作品冊、出圖日誌、匯入的 workflow）都在 `data/`，搬家時連同 `config.json` 一起帶走。

## 讓 AI 來用（MCP）

`mcp/mochi-mcp.mjs` 是一個 MCP 伺服器，讓 Claude（Claude Code、Claude Desktop）、Codex、Grok Build 用墨池的詞庫和抽牌規則：中英文查牌、解釋一張牌（跟誰互斥、帶出什麼、哪些尺度／分級／時代才會出現）、檢查一組牌放不放得在一起、照規則抽提示詞（每張牌標來源：釘選、附帶、隨機，可以帶份量 `(smile:1.3)`，被拿掉的附原因）。這些只要有 Node.js。開著墨池時還能套用你的牌組、自製牌、偏好角色；再開著 ComfyUI 就能生圖、修臉、放大：走墨池的生圖排程，頂欄看得到「AI」，成品記進作品冊的日誌。沒指定尺度、分級時一律抽全年齡。只會查、抽、生圖，不刪東西、不改設定、不送 Discord，未成年的字一律擋。各家 AI 的設定方法見 [mcp/README.md](mcp/README.md)。

## 跑不起來時

- **bat 一閃就關**：要先裝 Python 3，安裝時勾 *Add python.exe to PATH*；或在本資料夾跑 `py -3 server.py` 看錯誤。
- **「8796 已經有程式在用」**：多半是墨池已經開著，直接開 <http://127.0.0.1:8796/>。要同時開第二份，先設 `PORT=別的埠`。
- **一直顯示 Comfy 未連上**：先開 ComfyUI；一般版 8188、ComfyUI Desktop 的 8000 墨池會自己找到，幾秒內接上。ComfyUI 在別的埠或別台電腦，就點頂欄的 Comfy 燈號填網址。
- **同一個 Wi-Fi 的手機打開說「還不能連」**：預設只接受這台電腦和 Tailscale 裡的裝置。用 Tailscale（出門也能用），或設 `ALLOW_NET` 加上家用網段再啟動；手機上的說明頁會寫好要填的那一行。
- **牌只有字、沒有圖**：第一次啟動還在下載卡面：縮圖先到、大圖接著抓（大小見[第一次啟動會準備的東西](#第一次啟動會準備的東西)）；GitHub Release 下載常常很慢，面板會寫還要幾分鐘，左下角的面板有進度，好了會叫你重新整理。
- **LoRA 面板沒有預覽圖和觸發詞**：在準備面板允許安裝 ComfyUI LoRA Manager，裝好重開 ComfyUI 一次。
- **「讀不到詞庫」**：用 `start.bat`／`start.sh`／`server.py` 開，不要直接點 HTML。
- **生圖到一半停掉**：把 `client.streamIdleMs` 調大。
- **換到新版**：在新版打開頂欄齒輪的「**設定**」→「**從舊版搬資料**」，貼上舊版墨池的資料夾，勾要搬的：卡面、偏好角色、偏好卡牌、群組、牌組、自製牌、作品冊、日誌、使用次數、工作流程、伺服器設定。全部用合併的：牌組、群組、自製牌留改得比較晚的那份，作品、日誌、設定用舊版的，新版自己有的留著，搬過又刪掉的不會再回來，卡面只補缺的，動到的檔先備份到旁邊的 `import-backup-日期時間` 資料夾。金鑰和 `config.json` 預設不勾。搬的時候有進度條，搬完重新整理網頁（搬了 `config.json` 要重開墨池）。墨池的規則、成品牆、廢字簍存在瀏覽器裡：新版用同一個瀏覽器、同一個埠開就會沿用。桌面版有自己的一份，跟瀏覽器之間不會互相帶過去。
- **新版少了舊版烤過的卡面**：執行 `card_tool/merge-cards.bat`（或 `python card_tool/merge_cards.py 舊版 新版`），貼上兩邊的資料夾（`web/cards` 或整個墨池資料夾）。新版沒有的卡面連縮圖和 manifest 那一筆一起搬過去；新版有的不動，永遠不抽的字、禁用角色不搬，動手前會先備份 `manifest.json`。
- **生圖中看不到預覽（ComfyUI Desktop）**：ComfyUI 啟動時沒自己設 `--preview-method` 的話，墨池每一張會請它用 latent2rgb 預覽。這要較新的 ComfyUI；舊版請更新 ComfyUI Desktop，或在 ComfyUI 自己的伺服器設定裡開預覽。想自己決定就設 `config.json` 的 `comfy.previewMethod`（`auto`、`latent2rgb`、`taesd`、`none`）。

## 改詞庫

`web/lexicon.json` 是產生出來的，不要手改。原料是 `web/lexicon_parts/*.json`、`scripts/merge_lexicon.py` 裡的規則（加上它 import 的 `groups.py`、`subgroups.py` 和幾支加字模組），以及 `scripts/characters.json`：每個角色的作品、性別、貼文數、有沒有被禁和原因。改完照這個順序重做：

```bash
python scripts/merge_lexicon.py
python scripts/add_zh.py          # merge 完一定要跑：補上中文名
python scripts/tag_dates.py       # 卡冊的加入日：只補新牌的，已有的日期不動
<ComfyUI>/python_embeded/python.exe scripts/token_counts.py  # 每個字的 CLIP token 數（web/token_counts.json；要 transformers）
node scripts/card_art.mjs --write # 卡面提示詞（scripts/card_jobs.json）
python scripts/bake_card_art.py   # 只烘缺的卡面
```

相關的牌和 wiki 說明另外重做；兩份都保留每個字（包括被擋的），只在畫面上用硬封鎖名單擋：

```bash
python scripts/related_from_dataset.py --download  # 從 Hugging Face 下載 Danbooru 全站標籤資料（613 MB）
python scripts/related_from_dataset.py --aliases   # Danbooru 的改名對照（舊名 → 新名）
python scripts/related_from_dataset.py             # 寫 web/related_tags.json
python scripts/fetch_tag_wiki.py --fetch           # 抓全部 wiki，寫 web/tag_wiki.json
```

新字先用 `node scripts/verify_danbooru_tags.mjs <tag…>` 到 Danbooru 驗過。`tests/test_lexicon_rebuild.py` 會在暫存資料夾從這些原料重做一次，跟 `web/lexicon.json` 對不上就失敗。`python scripts/export_lexicon_xlsx.py`（要先 `pip install openpyxl`）會產出一張查找用的 `danbooru_lexicon.xlsx`。

## 社群

[墨池的 Discord 伺服器](https://discord.gg/UtDK9w3Hw)：分享作品、問用法、回報問題、許願想要的牌、規則或功能都在這裡，新版和卡面包也會先在那裡公告。在 [GitHub](https://github.com/bosen12/danbooru_tag_mochi/issues) 回報問題、送 PR 也很歡迎。

## 參與開發

歡迎開 issue、送 PR；跑 `python tests/run.py`、CI 要綠（詳細步驟見 [CONTRIBUTING.md](CONTRIBUTING.md)）。這裡大部分的程式是從 danbooru_tag_random 同步過來的，合併後由維護者搬回去，送 PR 的人不用管。新增介面文字時，英文那一行加在 `web/locales/en.js`。

## 授權

Mochi 程式碼以 **GNU GPLv3（僅第 3 版，`GPL-3.0-only`）**發布，見 [LICENSE](LICENSE) 與 [NOTICE](NOTICE)。允許商用；發布修改版時須保留聲明，並依 GPLv3 提供對應原始碼。先前已用 MIT 公開的程式碼（包括 v1.0）保留原有使用權，原聲明保存在 [LICENSES/MIT-prior-versions.txt](LICENSES/MIT-prior-versions.txt)。Release 下載的卡牌插畫是 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.zh-hant)：可以自由使用、改作，標示「卡牌插畫出自 danbooru_tag_mochi（bosen12）」即可。內附的字型（Chiron Hei HK、中文標題用的 Chiron Sung HK、英文版用的 IBM Plex Sans、IBM Plex Mono、影片用的 Noto Serif TC 子集）為 SIL OFL 1.1，網頁不向其他網站要字型；three.js 為 MIT。tag 名稱來自 Danbooru；生成內容的責任在使用者自己。
