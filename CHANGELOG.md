# Release notes

## v1.14 — 2026-12-28

Changes since [v1.13](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.13).

- **Fill analysis, rebuilt.** One hand, four views: how common each card is in real art, how often AI adds it, one fill step by step, and Avoid repeats on and off. It can start from the cards you drew recently.
  - **In art** counts 11.7 million Danbooru posts. It is an optional download (about 280 MB, 1.06 GB on disk) that you can stop, resume and delete.
  - **How often AI adds it** now scores several hands together, and uses your graphics card by itself when it can: 800 fills went from 18.5 to 7.3 seconds on an RTX 5070 Ti. It borrows the PyTorch from ComfyUI or the built-in engine, and uses the CPU when there is none or the card is busy. AMD cards are supported but have only been tested in simulation; please report how it goes.
- **Skip the image being drawn.** Don't like the preview? Press the X in the middle, or the X key. Only that image stops, and you can undo it.
- **See which cards AI added** in the card list of a finished image.
- **Avoid repeats** now works with **Engine first** too.
- **Card art v15**: 9,165 all-ages cards, 1,011 of them new and 324 redrawn. If you have v14, only about 73 MB is downloaded.
- **No more flashes**: the page, finished images and the card tray no longer flicker when they appear or change.
- **Drawing fixes**: “Swap this card and redraw” always changes the card and keeps the rest, “Print this again” repeats the exact image, 16 species such as elf and vampire are no longer treated as male-only, and eye colour is left out when the eyes can't be seen.
- **Setup** says what went wrong and lets you try again. `start.bat` explains what to do when it is run inside the ZIP.
- Many smaller fixes for phones, the English version, and using many tabs at once.

### 繁體中文

與 [v1.13](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.13) 相比：

- **補牌解析整頁重做。** 同一手牌，四個看法：圖裡多常見、AI 多常補、看它補一次、避開重複。也可以從你最近抽過的牌接著算。
  - **圖裡多常見**：在 1,174 萬張 Danbooru 圖裡真的數。資料可以選擇下載（約 280 MB，裝好約 1.06 GB），能停下來、接著下載、刪除。
  - **AI 多常補**：好幾手一起算，而且會自己用顯示卡加速：RTX 5070 Ti 上補 800 手從 18.5 秒變 7.3 秒。借的是 ComfyUI 或內建引擎的 PyTorch；沒有、或顯示卡在忙，就用 CPU。A 卡也支援，但只用模擬測過，歡迎回報結果。
- **正在畫的圖可以「跳過」**：看預覽不喜歡，按中間的叉或 X 鍵，只停這一張，也可以復原。
- **看得出哪些牌是 AI 補的**：打開成品的「牌」就看得到。
- **「避開重複」**：「引擎先」也有效了。
- **卡面包 v15**：9,165 張全年齡卡，新增 1,011 張、重畫 324 張。已經有 v14 的人只要下載約 73 MB。
- **不再閃爍**：整頁、印好的圖、換房間時的托盤，出現和切換時不會再閃一下。
- **抽牌修正**：「換掉這張重抽」一定換得掉，其他牌不動；「照這張再印」印出來就是原來那張；精靈、吸血鬼等 16 個種族不再當成男性專用；看不到眼睛的圖不再抽瞳色。
- **第一次準備**：有步驟失敗會說明原因，可以再試一次；在壓縮檔裡直接開 `start.bat` 會告訴你該怎麼做。
- 還有很多手機、英文版、同時開很多分頁的小修正。

## v1.13 — 2026-12-25

Changes since [v1.12](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.12).

- **Smart fill (new).** Pick a card or two and a small model on your own computer adds cards that go with them. 20 MB, runs on the CPU, no internet, API key or LLM. See [Smart fill in the README](https://github.com/bosen12/danbooru_tag_mochi#smart-fill).
  - Use it by hand from the pool, or switch it on in the draw bar so every image gets its own fill (**AI first** or **Engine first**).
  - It follows the rating, era, cast and content level you picked. **Avoid repeats** keeps long runs varied, and **Skip** keeps cards you never want out of it.
  - **Fill analysis** walks through a hand step by step, shows how often a card turns up, and compares Avoid repeats on and off.
  - It needs NumPy: the portable package includes it, and a git install gets it in the background on first launch.
- **Choose what each section draws.** Appearance, clothing and scene can now be limited to ticked sub-categories with a card count, the way pose already worked. Card groups can set how many cards each image takes.
- **Image parsing without ComfyUI**: optional built-in PixAI Tagger.
- **VRAM meter** moved beside the Comfy light in the top bar, with GPU load and temperature.
- **More room for results**, smoother card browsing on desktop, and many phone layout fixes.
- **Search** is faster and understands 300+ more Chinese phrasings and 312 more English synonyms.
- **Safer data**: tabs no longer overwrite each other's changes, damaged files fall back to their backup, and finished images are picked up again after a disconnect or restart.
- **Built-in engine** starts faster when ComfyUI is not running.

### 繁體中文

與 [v1.12](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.12) 相比：

- **AI補牌（新）。** 放一兩張牌，你電腦上的小模型就會補上搭得起來的牌。模型 20 MB，用 CPU 跑，不用連網、API 金鑰或大型語言模型。介紹見 [README](https://github.com/bosen12/danbooru_tag_mochi#ai補牌)。
  - 可以在合成池自己補，也可以在抽牌列打開，每張圖各補一手（「AI先」或「引擎先」）。
  - 會照你選的分級、時代、人物和尺度補。「避開重複」讓連抽不容易重複，不想要的牌可以「跳過」。
  - 「補牌解析」一步步看它怎麼補、某張牌多常抽到，也能比較「避開重複」開和關。
  - 它需要 NumPy：免安裝包已經附上；用 git 的人第一次啟動會在背景自動裝好。
- **每一段要抽什麼可以自己選。** 長相、服裝、場景也能像姿勢那樣勾小分類、設張數；卡片群組可以設每張圖抽幾張。
- **不開 ComfyUI 也能解析圖片**：可選裝內建的 PixAI Tagger。
- **顯存用量**移到頂欄 Comfy 燈旁邊，加上顯示卡負載和溫度。
- **成品區更大**，電腦版翻牌更順，修了很多手機版面問題。
- **搜尋**更快，多認得 300 多種中文說法和 312 個英文同義詞。
- **資料更安全**：多個分頁不再互相蓋掉，檔案壞了會用備份，斷線或重開後會接回已經畫好的圖。
- **內建引擎**在 ComfyUI 沒開時啟動更快。

## v1.12 — 2026-12-07

Changes since [v1.11](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.11).

- **Desktop app for Windows.** `Mochi-v1.12-windows-setup.exe` installs Mochi for your user only (no administrator) with Python inside, and opens it in its own window. A second launch brings the open window forward.
  - **Updates itself**: on launch it checks the latest release; when there is a new version a small card offers *Update and restart*. Updates are signed and only install if the signature matches.
  - Your data (`%LOCALAPPDATA%\Mochi\app\data`) is kept through updates and uninstalls. Coming from an older install: *Settings → Move data from an old install*.
  - The installer is not code-signed, so SmartScreen may warn the first time (*More info → Run anyway*).
  - It listens on this computer only, so Windows Firewall does not ask on first launch; to reach it from a phone, set `server.host` in `app\config.json`.
- **Opening animation**: looking down into a clear pool, ink blooms from the centre and curls through the water. In the dark theme it fills the pool and 墨池 rises in white; in the light theme the ink washes out and gathers into black characters. Then the ink pulls back to reveal the page. It plays every time the desktop app opens, and in the browser once each time the server starts (not on reloads or room changes). Click or press any key to skip; it does not play with reduced motion.
- **Character groups**: build groups of characters in the Card Book and draw characters only from the checked groups. Series chips start folded; gender and favourites filters.
- **Favourite card groups**: chips above the tray; suit grouping can be turned off.
- **Image to cards in place**: the Ink Pool and the Fuse Bed turn a dropped image into cards without a trip to the Parse Pool.
- **VRAM meter** above the draw bar (and in the Fuse Bed print bar), with *Free VRAM* for ComfyUI and the built-in engine.
- **Built-in engine**: AMD (experimental), Apple silicon Macs (experimental) and CPU.
- **Dozens of small fixes**, mostly found by going through every page in both languages:
  - English wording made consistent (Fuse Bed, Blocked cards, category, checkpoint, saved images, favorite), singular and plural units ("1 use", "1 saved image"), thousands separators everywhere, half-width symbols in the English UI.
  - Screen readers no longer run words together in flex and grid layouts ("11,897cards", "VRAM1.2 / 15.9 GBFree VRAM").
  - Cards whose names contain brackets are no longer cut in half; cards that share a Chinese name show their own English name.
  - Truncated text in the history log shows in full on hover; light-theme contrast in the top bar; text cut off or wrapping on phones.
  - MCP draws no longer fail now and then when the engine picks a blocked card.
  - Full-width input mode finds English card names; friendly 404 page; long deck names no longer break the phone panel; the page no longer jumps while it loads.

## v1.10 — 2026-12-01

Changes since [v1.9.1](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.9.1).

- **Content-level cells.** The content-level box is replaced by four cells in the pose section: Activity < Suggestive < Exposure < Sexual. Each image takes its level from the cell it picks and from the pose cards in your pool; the engine never adds a pose above it. Each print is labelled with the level of the pose cards actually sent, not the direction chosen before drawing. General rating disables Exposure and Sexual.
  - **Sub-categories** (Ink Pool: the pose group panel; Fuse Bed: bottom of Rules): tick which sub-categories each level draws from. Nothing ticked means the whole level; Suggestive defaults to suggestive situations.
  - **Cards per image** for Suggestive, Exposure and Sexual, as a range such as 1–2. Auto keeps the original behaviour. With a range, each image rolls its target first, missing cards are added on top of the pose count, and cards removed by later clean-up are refilled. With several cards per image you can prefer different sub-categories or draw from all at random.
  - Pick mode and free mode remember each other's cells across count changes, rating changes and pose 0, the same way in the browser, on the phone and through MCP.
  - The changes went through 20 rounds of review (GPT Sol and Grok); each reproduced case is now a regression test. With no range set, draws are identical to before.
  - If a ticked group's only card for that level is removed by the scene (adjusting eyewear without glasses, shoes in a bubble bath), the cell is refilled from the rest of that sub-category instead of ending up with none.
- **First open**: every section count starts at 0 and the cast at Any, so a draw uses only the cards in your pool until you raise a count. The theme follows the system. Short hints explain the counts and ranges the first time.
- **1,097 new cards (10,849 → 11,946)**, mostly common Danbooru tags for clothing, places, poses and features, plus *imminent netorare* and *before netorare* (only when pinned). Cards that are not in the card-art pack v14 show as text cards; the setup panel offers to bake them with your ComfyUI.
- **Card details**: right-click a card in the library or the Card Book for its Danbooru wiki description (in Traditional Chinese in the Chinese UI; hover for the English original), *Images* and *Wiki* links, and **related cards**: the cards most often tagged with it across the whole Danbooru dataset (about 11.7 million images). Click one to open it in the same window, with a breadcrumb back.
- **Related fill** (*More rules → Related fill*): add related cards of your pool cards to each image, by minimum relatedness and a maximum count. Right-click a pool card to preview its related cards and bring them into the pool. Off by default; with it off, draws are unchanged.
- **Implied tags reviewed against Danbooru.** Every "A brings B" pair was measured on the full Danbooru dataset:
  - Wrong ones were removed or retargeted (shirt collars no longer brings collar, dagger brings knife instead of sword; cowgirl positions bring straddling, not sitting).
  - Pairs Danbooru rarely tags together were dropped (fellatio no longer brings sex, side ponytail no longer brings ponytail). Pin the other card yourself and it is written.
  - Places that can be either (onsen, castle, shrine, love hotel, pool, tent…) no longer force indoors or outdoors; the engine picks a side by the Danbooru ratio.
  - 63 clothing actions now carry their garment (skirt lift carries skirt, pantyhose pull carries pantyhose). Over 65 cards × 200 draws, slot clashes went from 3,791 to 37: no more skirt lift with pants.
  - Garment variants coexist with them (beret with hat, any bikini with swimsuit), and colour or pattern cards stay with the garment they describe (suit jacket + black jacket).
- **Everything in your pool is drawn.** Two cards for the same slot both stay and print; end-of-draw rules only remove cards the engine added. Pinning a card never pushes the card itself out, and the **Included** switch now does what it says everywhere (off: pinning adds only the card you picked).
- **Engine fixes from review**: rating-blocked companions stay out, pool cards without a slot no longer block that slot, 5boys and 1other headcounts, exact counts beat "multiple girls", a banned *solo* stays out, and with a character, cards drawn in other sections no longer bring in looks that would change who it is.
- **One hard-ban list**, read by the browser, the server and the scripts. The server's copy had been missing 10 words.
- **Several tabs open**: unticking all groups in one tab no longer comes back from another tab or the server; an open group panel and the Fuse Bed rules dialog follow changes made in another tab.
- **LoRA**: with a single trigger word, it is shown as fixed text (it is always sent).
- **Fuse Bed** follows the exclusivity switch and re-homes kept companions. On wide screens the favourites tray no longer covers the action bar.
- `card_tool/merge-cards.bat` merges card art baked by an older install into a newer one.

### 繁體中文

與 [v1.9.1](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.9.1) 相比：

- **尺度格**：尺度框改成姿勢裡的四個尺度格：活動 < 誘惑 < 走光 < 性愛。每張圖的尺度取它挑到的格子和合成池裡姿勢牌最高的一級，引擎補的姿勢不會比它高。成品標的是實際送出的姿勢牌的尺度，不再是抽之前選的方向。全年齡停用走光、性愛。
  - **小分類**（墨池在姿勢的群組面板，疊印台在規則底下）：勾每格從哪些小分類抽。一個都不勾就是整組；誘惑預設只抽曖昧情境。
  - **每張幾張**：誘惑、走光、性愛可以設範圍，例如 1～2。「自動」照原本的抽法。設了範圍時，每張先擲目標張數：少了另外補（不佔姿勢張數），後面整理拿掉的會補回來。一張抽好幾張時，可選不同小分類優先或整池隨機。
  - 選格和自由補互相記得亮了哪些格，調張數、換分級、姿勢調到 0 都不會亂掉；網頁、手機、MCP 同一套。
  - 經過 20 輪 GPT Sol／Grok 審查，每個重現的案例都補成回歸測試。沒設範圍時，抽出來的牌跟以前一模一樣。
  - 勾的群組在這一格只有一張、又被場景拿掉（沒戴眼鏡的「調整眼鏡」、泡泡浴裡的鞋），改從那個小分類其他的牌補，不會變成一張都沒有。
- **第一次打開**：每段抽幾個都是 0、人物不限，沒調上去之前只用合成池放的牌。顏色跟隨系統。第一次會有簡短說明告訴你張數、範圍怎麼用。
- **詞庫多 1,097 張（10,849 → 11,946）**：多半是服裝、地點、姿勢、特徵常見的 Danbooru 字，另有「NTR 前夕」「NTR 前的日常」（只在釘了才出現）。卡面包 v14 裡沒有的新牌先顯示文字牌；準備面板會問要不要用你的 ComfyUI 烘。
- **卡片詳情**：字盒、卡冊的牌按右鍵，看 Danbooru wiki 說明（中文介面顯示繁中，滑鼠停著看英文原文）、「看圖」「說明」連結，以及「**相關的牌**」：用 Danbooru 全站約一千一百七十萬張圖的標籤算出最常一起出現的牌。點了就在同一個視窗換成那張，上面一排可以點回去。
- **補相關牌**（更多規則 → 補相關牌）：把合成池那幾張牌的相關牌補進每張圖，可設相關度門檻和最多幾張。合成池的牌按右鍵可先看它的相關牌、帶進合成池。預設關著；關著時抽牌不變。
- **必要附帶照 Danbooru 實際資料重審**：每一組「A 帶 B」都用 Danbooru 全站資料量過：
  - 意思錯的拿掉或改對（襯衫領子不再帶項圈、匕首改帶小刀而不是劍；女上位類改帶跨坐，不是坐著）。
  - Danbooru 很少一起標的不再帶（口交不再帶性愛、側馬尾不再帶馬尾）；要的話自己釘那張就會寫上。
  - 室內室外都可能的地點（溫泉、城堡、神社、情趣旅館、泳池、帳篷…）不再強制，引擎照 Danbooru 的比例挑。
  - 63 張作用在衣物上的牌帶上那件衣物（掀裙帶裙子、拉褲襪帶褲襪）。65 張牌各抽 200 次，同格衝突從 3,791 次降到 37 次：不會再掀裙配長褲。
  - 衣物的細分款可以並存（貝雷帽配帽子、各種比基尼配泳裝）；顏色、花紋牌和它形容的衣服留在一起（西裝外套＋黑外套）。
- **合成池的牌一律進圖**：同一格的兩張都留、都寫；收尾規則只拿掉引擎自己加的牌。釘牌不會把那張牌自己擠掉；「附帶」開關各處都照字面運作（關掉＝釘牌只放你挑的那張）。
- **審查後的引擎修正**：分級擋掉的附帶不會跑進來；沒有格子的合成池牌不再佔掉那一格；5boys、1other 人數正確；指定人數優先於 multiple girls；禁用的 solo 不會再出現；有角色時，其他段抽的牌不會再帶進改掉角色長相的字。
- **禁用字只剩一份清單**，網頁、伺服器、腳本共用；伺服器那份原本少了 10 個字。
- **同時開好幾個分頁**：在一個分頁取消所有群組勾選，不會再被另一個分頁或伺服器的舊勾選蓋回來；開著的群組面板、疊印台的規則視窗會跟著別的分頁改的設定換。
- **LoRA**：只有一個觸發詞時顯示成固定文字（一律會帶上）。
- **疊印台**照互斥開關運作，留下的附帶會放回正確的列。寬螢幕的偏好卡牌托盤不再壓到操作列。
- `card_tool/merge-cards.bat`：把舊安裝烘好的卡面併進新安裝。

## v1.9.1 — 2026-11-27

Changes since [v1.9](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.9).

- **Finished images no longer turn back into "Queued" when several Ink Pool tabs are open.** A tab you opened later, even one left in the background and never clicked, read the images another tab had queued but didn't take that tab's later "done". When it saved anything afterwards (removing or saving an image), it wrote its old "queued" copy back, and the tab that sent the images showed finished images as "Queued", "Drawing 8/25" or "Waiting for the previous one" forever (the server had finished them). Every tab now follows the others' results. Reloading the page fixes images already stuck this way; the images themselves were never lost.

### 繁體中文

與 [v1.9](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.9) 相比：

- **同時開好幾個墨池頁，印好的圖不再被改回「排隊中」**：後開的墨池頁（就算在背景、從沒點進去）會把別頁排著的圖讀進來，之後卻不認那頁印好的結果。它只要存一次檔（撤下、收藏一張之類），就會用手上舊的「排隊中」蓋回去，送圖那一頁明明印好的圖就永遠停在「排隊中」、「繪製 8/25」或「等前面的印完」（伺服器其實早就畫好了）。現在每一頁都會跟著別頁的結果更新。已經卡住的重新整理就好，圖本身沒有不見。

## v1.9 — 2026-11-27

Changes since [v1.8](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.8).

- **A much bigger lexicon: 10,849 cards (8,472 in v1.8).** About 1,700 new tags the model recognises, general Danbooru tags, layouts, borders and art media, plus 87 alias cards, and a few new sex positions. **3,165 characters from the model's own character list** were added; 1,241 character cards are now usable. Character tags are kept exactly as the model knows them, and older spellings sit beside the original card. Every character that is not clearly an adult (minors, students, childlike, real people and VTubers, non-human, unsure) is blocked.
- **Card art pack [card-art-v14](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/card-art-v14)**: 8,176 all-ages cards, 1,596 more than v13. If you already have v13, only the small update pack (about 90 MB) is downloaded.
- **Continuous drawing no longer slows down over time.** Drawing hundreds of images in a row used to make the page stutter until it froze, with CPU near 100%. Finished card animations now let go of the elements they were attached to, and the frosted glass on the Results wall is gone: on a full wall it accounted for 425 of about 700 compositing layers. In a 9-minute stress run of 578 images, main-thread load stays flat instead of climbing from 9 s to 14.5 s per 20 s, and Chrome uses 1.49 GB instead of 1.95 GB.
- **Images no longer stay "Queued" forever.** With several Ink Pool tabs open, queued images in a reloaded tab had nobody to print them, and a full wall then trimmed fresh results instead. Each queued image now remembers its tab; if that tab is gone, the current one picks it up.
- **Favorite characters**: filter by series and gender, a pager that always stays on screen, mis-taps go back to their place, and opening is about twice as fast. A **♥ Favorites** filter on the character page of the Ink Pool library, the Card Book and the Fuse Bed card case shows favourites only.
- **Card Book character page**: the series drawer opens smoothly, and Anime / Games / Other filter the whole family.
- **Smoother everywhere**: lists cross-fade instead of blanking, dialogs ease to their new height, the pool and rules slide open instead of jumping, the favourites tray no longer jolts when a card is played, and identical cards are no longer rebuilt (rating changes, placing cards, the Card Book grid).
- **Fuse Bed**: the reroll responds at once, all four proofs draw in the background (first card placement on a throttled phone: 936 ms → 360 ms), and five new sizes with notes on what each suits.
- **ComfyUI off**: images wait quietly and reload when it comes back; the status light says "Server ✕" when Mochi itself is unreachable and recovers after a server restart. Back-to-back images are queued in ComfyUI right away, so the GPU doesn't wait between them.
- **Fixes from a five-part review**:
  - The pool's "N pinned cards" no longer counts cards the current rating can't use, and says how many are off.
  - Gallery history titles and "Similar works" keep character cards; works with the same character come first.
  - Gallery and history search work like the library: Simplified Chinese, underscores and separate words all match, and series names find their characters.
  - The Results wall trims saved works last and says so the first time it trims.
  - After **Stop**, **Resume** puts the cleared images back and prints them.
  - Image details opened mid-print switch to the finished image.
  - Saving a group and saving a deck are now explained differently.
  - English: four card stamps that stayed Chinese, long Fuse Bed rule labels, and the room tabs at 320 px.
  - Bigger touch targets for the × on pool and favourite cards.
  - Hovering a result no longer makes its button labels jump 1 px as they fade in.
- **Round 6 review (24 items)**: safer album storage (per-work image copies, deletes go to a trash folder, a damaged work is set aside), retries after 502/503/504/429 instead of failing the image, and synced favourites merge across devices instead of overwriting.
- The Ink Pool assistant (beta) can add cards to an existing group, swaps words missing from the lexicon for the closest card, and continues the last action on short replies like "more".

### 繁體中文

與 [v1.8](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.8) 相比：

- **詞庫大幅擴充：10,849 張（v1.8 是 8,472 張）**。新增約 1,700 個模型認得的字、Danbooru 一般字、版面外框畫材，以及 87 張別名卡和幾個新體位。**角色從模型自己的角色清單收了 3,165 個**，可用的角色牌現在有 1,241 張。角色 tag 照模型認得的寫法，舊拼法放在原本那張牌旁邊。凡是不能確定是成年人的角色（未成年、學生、幼態、真人與 VTuber、非人類、不確定），一律封鎖。
- **卡面包 [card-art-v14](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/card-art-v14)**：全年齡卡面 8,176 張，比 v13 多 1,596 張。已經有 v13 的人只會抓約 90 MB 的增量包。
- **無限抽不再越印越卡**：以前連印幾百張，網頁會越來越頓到卡死，CPU 接近 100%。現在牌的動畫演完會連同動畫一起拿掉；成品牆也拿掉了毛玻璃，滿牆時約 700 個合成圖層裡有 425 個來自它。連跑 9 分鐘、印 578 張的壓力測試：主執行緒每 20 秒的忙碌時間穩在 9 秒左右，以前會一路爬到 14.5 秒；Chrome 記憶體從 1.95 GB 降到 1.49 GB。
- **成品不再永遠「排隊中」**：以前開好幾個墨池分頁時，重新整理的那頁排著的圖沒人接手印，牆滿時反而裁掉剛印好的。現在每張排著的圖記得是哪個分頁排的，那個分頁不在了，就由現在的分頁接著印。
- **偏好角色**：可以依系列、性別篩選，換頁鈕固定在畫面上，點錯拿掉再點會放回原位，打開快約一倍。墨池字盒、卡冊、疊印台卡盒的角色頁多一顆「♥ 偏好」，只看偏好的角色。
- **卡冊角色頁**：系列抽屜開關變順，動漫／遊戲／其他可以篩整類。
- **全站更順**：清單換內容改成交疊淡入淡出，不再閃一格空白；對話框高度會滑到新的高度；合成池和規則區滑開，不再整排跳；偏好卡牌托盤出牌時其他牌不再抖；相同的牌不再整批重做（換分級、放牌、卡冊牌格）。
- **疊印台**：「換一批」一按就動；四組試印都在背景算，降速手機上第一次放牌從 936 ms 縮到 360 ms；多了五種尺寸，滑鼠移上去會說明各適合什麼。
- **ComfyUI 沒開時**：圖安靜等著，ComfyUI 回來就自己重新載入；墨池伺服器本身連不上時寫「伺服器 ✕」，伺服器重開後會自己恢復。連續生圖時下一張馬上排進 ComfyUI，顯示卡不再兩張之間空等。
- **五份審查後的修正**：
  - 合成池的「N 張會一定進圖」不再把這一級分級用不到的牌算進去，另外寫出幾張不會用。
  - 作品冊日誌的標題和「相似的作品」保留角色牌，同一個角色的排在前面。
  - 作品冊、日誌的搜尋跟字盒同一套：簡體、底線、空白分開的詞都找得到，打作品名會列出它的角色。
  - 成品牆裁圖時收藏過的最後才裁，第一次裁到會提示。
  - 按「停」之後提示上的「接著印」，會把收掉的放回原位並接著印。
  - 印到一半打開的成品詳情，畫好時自動換成成品。
  - 存群組、存牌組的說明分開寫。
  - 英文版：四枚留著中文的小章、疊印台規則表的長標籤、320px 寬的房間導覽都修好了。
  - 合成池和偏好卡牌的 × 加大觸控範圍。
  - 滑鼠移上成品時，按鈕列的字不再在淡入結束時跳 1px。
- **第六輪檢查（24 項）**：作品冊存檔更穩（每件作品各自留一份圖、刪除先移到回收資料夾、壞掉的作品另外放著不影響其他）；遇到 502、503、504、429 會重試，不會直接印壞；兩台裝置同步偏好卡牌改成合併，不再互相蓋掉。
- 墨池助手（實驗功能）可以把牌加進既有群組；詞庫沒有的字會換成同類最接近的牌；回「再來」這類短句會接著做上一件事。

## v1.8 — 2026-11-20

Changes since [v1.7](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.7).

- **Hires with the current model.** The Hires panel has a **Use current model** switch: the upscale redraws with the checkpoint and LoRAs picked in the header now (for example, draw with a fast model, then Hires with a better one). The image's old LoRA trigger words are swapped for the new ones; your own cards stay. The switch is remembered. The panel also has rounded corners now.
- **Stopping Hires is easy to reach.** The Stop on the image could be covered by the caption line on hover; it now stays clickable, and while a Hires or face fix runs, the Results row and the floating bar say "Upscaling" with a **Stop** beside **Draw & generate** (Esc works too).
- **Image details show the checkpoint, every LoRA and its strength** (for example ×0.80), plus the model used for Hires if it differed.
- **Cards kept when coming back from the Card Book.** Adding a card from the Card Book and returning to the Ink Pool no longer empties the pool you were building, and the background-prepared Ink Pool no longer edits your Blocked cards or settings before you actually open it. Hand-offs between rooms now belong to the tab that sent them, so another tab can't pick them up.
- **Card dates**: about 300 recent cards that showed "No date" in the Card Book now have their added date.
- **Slot picker**: turning **Random** off and on again brings back the candidates you had lit.
- **Card weights**: the mouse wheel changes a card's weight only over the weight badge in its corner (it shows `1.0` on hover); elsewhere the wheel scrolls the page, so reading a card and scrolling on no longer changes it.
- **Library search**: Esc closes the card preview; with the search empty, Esc moves focus to **Draw & generate** so P and G work; when the best match is hidden by a rule, the note says which card Enter will add, and the unlock button says it applies to the whole pool.
- **Failed images** show the reason once and a single **Retry this one** (regenerates in the same slot).
- **Gallery**: reprinting reads the recipe once and opens one confirmation even on a double click; closing a work cancels its pending reprint; lowering the rating (here or in another room) hides restricted works at once; removing a work already removed elsewhere just removes it; checkpoints with the same file name in different folders are told apart when reprinting; a temporary error on **★ Saved** no longer creates a duplicate work.
- **Card Book**: "Made with this card" follows the content rating (filtered on the server too) and loads thumbnails into reserved space; adding a result to a pool that already has cards keeps the result's weights; with no groups yet, the group shelf folds into one line.
- **Fuse Bed**: the main button names the set it will print (**Generate A**), a repeated explanation was removed, and the status line no longer flickers on every progress step.
- **Parse Pool**: touch devices say "Choose an image"; a broken image no longer leaves it stuck loading, and a failed new image no longer brings back the previous result after switching rooms.
- **Ink Pool assistant (beta)**: drag a result into the chat to reference it ("keep the character and clothes, change the background"), borrow chosen categories from a gallery work, find works, and ask where a card came from (shown as a chain of cards). The Grok Build sign-in check retries once instead of briefly showing "Not signed in".
- Smaller fixes: the tour returns focus where it started; the Discord invite waits until your first image instead of covering the page on first visit; on phones Esc closes the "⋯" menu before the details; the English seed field no longer clips; two Ink Pool tabs no longer overwrite a restored original with an old Hires job.

### 繁體中文

與 [v1.7](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.7) 相比：

- **Hires 用目前模型**：Hires 視窗多一顆「用目前模型」開關，改用頂欄現在選的底模和 LoRA 重畫（例如先用快的模型抽、滿意了再用好的模型 Hires）。原圖 LoRA 的觸發詞會換成新的，你選的牌照留。開關會記住。視窗也改成圓角。
- **Hires 的「停」按得到了**：以前滑鼠移到圖上，下緣那行會蓋住「停」；現在按得到，而且 Hires、修臉進行中，成品那列和底部浮動列會寫「Hires 中」，抽並生圖旁邊就有「停」（Esc 也能停）。
- **點開成品會寫出底模、每個 LoRA 和強度**（例如 ×0.80），Hires 換過模型的也寫出來。
- **從卡冊回墨池，牌不會不見**：在卡冊加牌再回墨池，原本那池牌照樣在；背景先開好的墨池也不會在你點進去之前改到廢字簍和設定。房間之間交接的牌只給送出的那個分頁，別的分頁拿不走。
- **卡冊的加入日**：近期加的約 300 張原本寫「沒有日期」，現在都有了。
- **選格**：「隨機」關掉再打開，會記得原本點亮的候選格。
- **牌的份量**：滑鼠滾輪只在牌右下角的份量角標上才調份量（滑鼠移上去會出現 `1.0`）；其他地方照常捲頁面，停下來看牌再往下捲不會改到份量。
- **字盒搜尋**：Esc 收起放大卡；搜尋框空了再按 Esc，焦點回到「抽並生圖」，P、G 直接能用；最符合的牌被規則藏起來時，會寫按 Enter 會加入哪一張，解開的按鈕寫明「整池」生效。
- **印壞的成品**：原因只寫一次，只留「重試這張」（在同一格重印）。
- **作品冊**：連點「照這張再印」只讀一次、只開一個確認窗；關掉作品會取消它還沒回來的再印；調低分級（這裡或別的房間）受限作品馬上收起；別處已經拿掉的作品，這邊再拿掉就直接拿掉；再印時同名、不同資料夾的底模分得出來；「★ 已收藏」遇到暫時錯誤不會多收一份。
- **卡冊**：「用它做過的圖」照分級篩（伺服器也篩），先佔位再用縮圖淡入；成品加進已經有牌的合成池時，成品的份量照樣帶上；還沒有群組時，群組區收成一行。
- **疊印台**：主按鈕寫出會印哪一組（「付印 A」），重複的說明拿掉，印製中狀態字不再每一步閃一下。
- **解析池**：觸控裝置寫「選一張圖片」；換到壞掉的圖不會一直停在載入中；新圖失敗後換房間再回來，不會變回上一張的結果。
- **墨池助手（實驗功能）**：可以把成品拖進聊天室當引用（「人物和衣服留著，背景換掉」）、從作品冊借指定段落的牌、找作品、問一張牌是怎麼來的（用卡面畫成一條鏈）。Grok Build 的登入檢查遇到換憑證會再問一次，不再閃一下「沒登入」。
- 其他：導覽結束焦點交回原處；Discord 邀請改成印好第一張圖之後才問，不再一開頁就蓋住畫面；手機詳情的「⋯」選單按 Esc 先收選單；英文版種子框不再裁字；兩個墨池分頁不會再用舊的 Hires 工作蓋掉已還原的原圖。

## v1.7 — 2026-11-19

Changes since [v1.6](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.6).

- **Ink Pool assistant (beta, off by default).** Turn it on under **Experimental features** in the header **Settings** (Ink Pool) and a seal appears in the header (Ctrl+/). Describe the picture you want in one sentence: it writes a prompt and pastes it in as cards, looks up words the lexicon doesn't have, changes weights, per-image and per-category counts, checks groups, saves a group, and draws a round. It connects through a CLI you already have (Claude Code, Codex, Grok Build, run with their own tools switched off) or an API key (OpenAI, Anthropic, xAI, or any compatible endpoint), with a reasoning effort per connection; keys stay on the server and are never sent back to the page. It can't print images, change the rating or the model. With the switch off the page is exactly as before.
  - **Suggestions as cards**: ask "what else would fit?" and it lays out real card faces, each with a one-line reason and an **Add** button (undoable; it asks before replacing a pinned card). You can also say "add the first and third".
  - **Finished steps read as an action log** ("Added sunset", "Batch 1 → 3", "Appearance 2 → 3") with **See changes** and **Undo** beside them.
  - **Topic searches** ("how many bath cards are there?"): like Paste, it writes a batch of Danbooru tags it expects to exist and checks them all at once; wording that matches a lexicon sub-category (for example *Activities · Water & bathing*) pulls in the whole category, and it reports the real total. **Show all N** opens a floating mini library with just those cards, split by category and sub-category; click a card to pin it (it flies into the pool), click again to remove it. Its cards behave like the library's: hover to preview (with tilt), right-click for details, Delete to block, drag to the pool, favourites or trash.
  - The header keeps only the name, settings and close; the connection is shown only when something is wrong. Opening it from the pool or a library search shows that context with two related prompts. Replies are faster (stable prompt for provider caching, older tool results trimmed).
- **Random switch in the slot picker.** Under **Cards per category**, each category's slot picker has a dice switch: turn it on and light several slots as candidates, and each image picks the category's count from them at random (for example Clothing 1 with dress, top and outerwear lit gives each image one of the three). It follows the seed, so a fixed seed reproduces the image. Turning it on keeps the lit slots, changing the count keeps the candidates, turning it off trims back to the count; without it, draws are unchanged. The Fuse Bed's slot picker has it too.
- **Favorite characters, favorite cards and group picks are shared through the server**, so every device and every room sees the same set.
- Groups also steer the content level and cast, like pinned cards, and ignore scene clothing limits (a checked bikini group in a bedroom now draws bikinis).
- **Library search** falls back to shorter pieces when a whole phrase has no match, with a note saying which piece matched: `fur trimmed white coat` shows the fur-trimmed cards with *fur-trimmed coat* first (English phrases of three words or more drop to runs of at least two words, never single words). Chinese and Japanese phrases work the same way.
- **The tour covers more**: card groups (Ink Pool and Card Book), Paste, Decks, Favorite cards, Blocked cards, Rating and the assistant in the Ink Pool; Favorite cards and Decks in the Fuse Bed.
- **Smoother**: dealing cards after **Draw & generate** no longer repaints every card each frame, the waiting hand before ComfyUI starts only fades its glow, typing in the library search no longer redraws the whole library per keystroke, frosted panels go opaque while you scroll, and card peek no longer pops up mid-scroll.
- The floating draw bar hides again when you scroll back to the main button, and stays centred beside the chat panel.
- A header **Settings** gear, and a ComfyUI status mark next to it.
- "Comfy not connected" bursts: when Windows refuses a local port, Mochi reconnects from another one.
- Several deep-review rounds fixed well over 100 smaller issues, including: two tabs no longer print the same round twice, removed images are not saved back, gallery saves are locked, custom cards and decks check versions before saving, failed reads of settings or favorites no longer wipe them, and the MCP server reports read errors.

### 繁體中文

與 [v1.6](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.6) 相比：

- **墨池助手（實驗功能，預設關閉）**：在頂欄齒輪「設定」的〈實驗功能〉打開後，頂欄多一顆朱色印章（Ctrl+/）。用一句話說想要的畫面，它會寫好提示詞貼進來變成牌、去字盒找詞庫沒有的字、調份量、改「一次」和各段張數、勾群組、建立群組、抽一輪。連線可以用你已經裝好的 CLI（Claude Code、Codex、Grok Build，它們自己的工具都關掉）或 API 金鑰（OpenAI、Anthropic、xAI 或相容的服務），每條連線可以設推理強度；金鑰只存在伺服器，不會送回網頁。它不能生圖、改分級或改模型。關著時頁面跟原本一模一樣。
  - **推薦用卡面呈現**：問「還可以加什麼」，它直接排出墨池的卡面，每張一句理由和「加入這張」（可以復原；會擠掉已釘的牌時先問你）。也可以直接說「第一張和第三張加進去」。
  - **做完的步驟排成操作紀錄**：「加入　日落」「一次　1 → 3」「長相　2 → 3」，旁邊就是「看變更」「復原」。
  - **找一類牌**（「溫泉、洗澡系列有幾張」）：像貼上一樣，先寫一串 Danbooru 上有的 tag 一次對詞庫；說法對到詞庫的小分類（例如「活動・玩水洗浴」）就整類算進來，並回報真正的總張數。按「看這 N 張」會浮出一個小字盒，只放這些牌，照花色和小分類分；點牌放進合成池（牌會飛過去），再點一次拿掉。裡面的牌跟字盒一樣：滑鼠停上去放大預覽、跟著游標傾斜，右鍵看詳情，Delete 丟廢字簍，可以拖到合成池、偏好卡牌或廢字簍。
  - 頂端只留名稱、設定和收起，連線有問題才寫出來。從合成池或字盒搜尋按「問助理」打開時，會寫出那一塊現在的樣子並換成兩句相關的例句。回覆更快（系統說明固定，供應商的提示詞快取接得上；舊回合的工具結果精簡後再送）。
- **選格加「隨機」開關**：「每段抽幾個」展開選格時，每段名稱旁邊多一顆骰子開關。打開後可以亮好幾格當候選，每張從裡面隨機挑「數字」那麼多格（例如服裝 1、亮著連身、上衣、外套，每張各隨機一種）。跟著種子走，固定種子會抽出同一張。打開時保留原本亮著的；改數字不熄候選；關掉照數字收回；沒開時抽牌跟以前一模一樣。疊印台的選格也有。
- **偏好角色、偏好卡牌、群組勾選改由伺服器共用**：每台裝置、每個房間看到的都是同一份。
- 群組也會像釘選的牌一樣決定尺度和人物，而且不受場景的服裝限制（臥室裡勾了比基尼群組，現在會抽到比基尼）。
- **字盒搜尋**整句找不到時，改用較短的片段再找，牌格上方寫出是照哪一段找到的：打「脫衣服」會找到「正在脫衣」「半脫衣」。英文也一樣：打 `fur trimmed white coat` 會找到毛邊的衣物，fur-trimmed coat 排第一（三個字以上才拆，最短拆到兩個字，不拆成單字）。
- **導覽補齊**：墨池加上群組、貼上、牌組、偏好卡牌、廢字簍、分級、墨池助手；卡冊加上群組書架；疊印台加上偏好卡牌、牌組。
- **更順**：按「抽並生圖」後發牌時，不再每一格重畫每張牌；送去 ComfyUI、還沒開始畫的那段，呼吸光只動透明度；字盒搜尋連續打字不再每個字都整盒重畫；捲動時毛玻璃暫時換成不透明；捲字盒時放大卡不會中途彈出來。
- 捲回主按鈕時，底部浮動列會收起來；聊天室開著時，浮動列置中在聊天室左邊。
- 頂欄多了「設定」齒輪，旁邊有 ComfyUI 的連線狀態。
- 「Comfy 未連」一陣一陣：Windows 擋掉本機連接埠時，會換一個埠重新連線。
- 幾輪深度檢查修掉了一百多處小問題，例如：兩個分頁不再重複送印同一輪、撤下的成品不會再被存回來、作品存檔加鎖、自製牌和牌組存檔前會先比對版本、讀不到設定或偏好時不會把它們清空、MCP 伺服器會回報讀取錯誤。

## v1.6 — 2026-11-17

Changes since [v1.5](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.5).

- **Card groups.** Build several groups each for appearance, clothing, pose and scene (for example "Blonde twintails" and "Long black hair"), then pick in the Ink Pool which groups each category draws from: next to each count under **Cards per category** a small stack button opens the group panel. A group is a pool to draw from, not a deck: only the slots it has cards in are restricted, everything else draws as usual. With several groups checked, choose **One group per image** (an image never mixes two groups) or **Mix them**; with **Same character** on, images 2 and on keep the first image's appearance group. The panel lists each group's sub-categories and says how many slots the checked groups cover against the per-category count; the slot picker outlines those slots in the group's colour. Groups are stored on the server (`data/card_groups.json`), shared by phone and desktop, and the pool's cards for a category can be saved as a group in one click.
- **Group shelf in the Card Book.** All groups sit at the top as fanned stacks, one row per category (collapsible, collapsed by default on phones). Tap a stack to see only its cards; the header shows the name (edit in place), every sub-category of the category (lit with a count where the group has cards, struck through where it doesn't), **Add cards**, **Use in Mochi**, **Delete** (with undo). In add mode, tapping a card stamps it into the group, with the sub-category chips still available; a card's details also toggle its groups.
- How groups draw: group cards go in before the engine's own slots, a dress and a top + bottom count as one outfit, slots blocked by another card of the same group stay empty, and slots whose group cards are all ruled out by rating, content level, gender, era or bans fill as usual. A drawn character keeps its own hair and eyes; other appearance groups still apply. Safety repairs and the minor guard are never restricted. Without groups, draws are unchanged. Group cards are marked **Group** in an image's details, and rerolling one card reuses that image's groups.
- **The Results wall is a masonry layout**: every image keeps its own aspect ratio and drops into the shortest column, with no blank space under landscape images. On desktop the status, seed, era and **Cards · N** appear over the bottom of the image on hover and the actions over the top; on phones there are two columns, the line is always visible and the actions live in the image details.
- **While generating**, a light runs around the image's frame, with a large percentage, it/s and time left.
- **Editable negative prompts** per model family, per checkpoint or per custom workflow: strike or add words on top of the default, or write your own. The rating words and the minor guard are always added.
- **Model families** come from LoRA Manager's base model. Krea 2, Z-Image Turbo and MOSS-Image (ComfyUI v0.43+) run on their own workflows; each family keeps its own steps, CFG, sampler and scheduler. The LoRA picker shows LoRAs that match the checkpoint first and can sort by newest or most used. Diffusion models get their previews, and video previews play.
- **More sizes**: 1024², 896×1152, 832×1216, 768×1344, 1216×832 and 1344×768, with a small box beside the menu showing the shape.
- **Appearance** is one button that toggles dark and light (the ink spreads from the button as before).
- **Rooms open faster**: the Ink Pool is prepared in the background from the Card Book and the Parse Pool too, and cards carried over always arrive.
- iPhone: landscape keeps clear of the Dynamic Island, the tray keeps clear of the home bar in home-screen mode, and taps give haptic feedback.
- Fixes from a deep review: holding G/P no longer queues a round per key repeat, undo can't overwrite changed weights, failed browser storage is announced, Esc stops generation from search boxes, screen-reader announcements don't clear the Undo button, IME composition no longer submits searches, and more. Smoother first scroll through the Card Book and less layout shift in the Ink Pool.
- Phones: era, cast, size, pose and pin options fold into a one-line summary (tap to expand); top-bar links no longer steal taps from the room tabs. Card spines fit 6–8 character names without shrinking and split longer ones into two lines.

## v1.5 — 2026-11-09

Changes since [v1.4.3](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.4.3).

- **Pony and Anima models.** Pick a Pony or Anima model and Mochi rewrites the prompt into that model's format right before it goes to ComfyUI, so every room, the iPhone app and MCP work unchanged. Pony gets `score_9, score_8_up, score_7_up, score_6_up, source_anime` and `rating_safe` / `rating_questionable` / `rating_explicit` (plus CLIP skip 2); Anima gets `masterpiece, best quality` and `safe` / `sensitive` / `explicit`. Negatives switch too. Illustrious / NoobAI prompts are unchanged. The Gallery log keeps the prompt that was actually sent, and reprinting on another model converts it back. Model names containing "pony" are treated as Pony; set `models.formats` in `config.json` for merges with other names.
- **Anima runs on its own workflow:** `anima*` diffusion models are listed in the model picker (labelled Anima, Pony models labelled Pony) and printed with UNET + `qwen_3_06b_base` text encoder + `qwen_image_vae` (er_sde, 30 steps, CFG 4; see `models.anima` in `config.example.json`). Pose reference, Hires and face fix don't support Anima yet and say so.
- **MCP server for AI assistants** (`mcp/`): Claude, Codex or Grok Build can search cards, explain exclusions, check a set of cards, draw prompts by Mochi's rules and print through Mochi (shown as "AI" in the top bar and the log). Mochi rules apply: rating, implies, mutex, banned characters, LoRA trigger words.
- **iPhone app bridge** (`web/mobile-bridge.js`): the app draws with the same engine and modules as the page; its jobs show as "iPhone".
- **One card search everywhere** (page, iPhone, MCP): run-together Chinese is split (海邊夕陽 finds 海邊 and 夕陽), English plurals fall back to the singular, everyday synonyms were added, and when matches are hidden by gender or era the library says so with a button to show them.
- **First-time setup** while ComfyUI is closed is one line ("waiting for ComfyUI (8 left)") instead of eight identical rows covering the card library; it opens by itself once work starts.
- **Moving cards between rooms** names the destination and how many cards it replaces, and lists removed cards and changed weights before you confirm.
- Lexicon: 260 new tags and 31 characters. Card art v12 / v13 (released separately as `card-art-v13`).

## v1.4.3 — 2026-10-30

Changes since [v1.4.2](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.4.2).

- **Notices no longer stretch down the whole screen.** With a dialog open, v1.4.2 moved notices to the top, but an older rule still pinned their bottom edge, so a notice such as "Pinned 6 cards to the Ink Pool" became a tall empty panel. Notices are their normal size again.
- **The Ink Pool stays still while printing.** **Stop** and "Generating · N remaining" used to appear inside the draw bar: at 1440 px the buttons wrapped to a second row, **Draw & generate** jumped 48 px down right after you pressed it, the whole Results wall was pushed down, and the seed controls were nudged sideways, then everything jumped back when printing finished. They now sit to the right of the **Results** heading, next to **Auto per row**; the draw bar never changes. **Draw only** still works while printing, **Esc** still stops, and when the floating bar is showing its own **Stop**, the one by the heading steps aside so there is only one.
- **Fuse Bed: the preview grows once.** When printing started, the preview's height animation restarted on every progress update, so the trials below bounced up and down. It now grows smoothly in one go (this also fixes the same restart anywhere else a panel grows, such as the Card Book's images).


Changes since [v1.4.1](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.4.1).

- **Dialogs no longer jump sideways.** When a dialog's content was just tall enough to need scrolling, moving the pointer (even into the gap between two buttons) made the scrollbar appear and disappear, and the right-aligned buttons jumped 10 px back and forth. Dialogs now keep the scrollbar's space reserved on both sides, so nothing moves. The same goes for the favorites box, the custom-card picker, the Discord / Telegram panel and the model panel.
- Hovering an image under **Images using this card** zooms the picture inside its frame; the frame itself no longer moves or grows.
- With a dialog open, notices appear at the top of the screen instead of over the dialog's buttons (the "Achievements ready" notice used to cover **Send to Ink Pool**).
- When ComfyUI is not running (or the host can't be reached), the Ink Pool says so in a line above **Draw & generate**, as the Fuse Bed already did; before, there was only a small red dot in the top bar until you pressed the button.
- The **Any** (no rating limit) switch shows its label again from 1401 to 1680 px wide.
- Phone Ink Pool: the card count gets its own line and the four buttons stay on one row (**Clear** used to drop onto a line of its own).
- Deck rows: **Save as custom card** and **Delete** are small text links, no longer larger than **Apply**.


Changes since [v1.4](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.4): no more jittering in the Card Book.

- **Images using this card** (card detail) no longer lists images whose originals ComfyUI has already cleaned up. Before, they were laid out and then removed one by one as each failed to load, so the panel kept shrinking and the buttons at the bottom jumped several times (most used cards had almost all of their logged images deleted: 0–2 of several hundred left). With ComfyUI on this machine the server checks its output folder and leaves them out, and the count matches. With a remote ComfyUI the page checks the first 12 itself before showing them, and any later failures are removed together in one smooth shrink.
- The panel grows into place smoothly when the images arrive, and no longer flashes "No images with this card yet" first.
- Hovering one of those images no longer flickers when the pointer is on its bottom edge (it lifted 2 px, the pointer fell off, it dropped back, eight times a second). It now grows slightly in place.
- Counting numbers (the big count in the card detail, "N / M cards used · N uses" at the top of the Card Book, the stats in How it works) keep their final width while they count, so the words next to them stay still instead of being nudged sideways at each new digit.


Changes since [v1.3.1](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.3.1).

- **Light mode**: the half-moon button next to the language globe switches between **Dark** (default), **Light** (cream paper, ink text) and **System**. It applies before the first paint (no dark flash), is remembered across rooms and tabs, and changes every open tab. Cards keep their cream stock in both. Where the top bar is too full (phones, a few in-between widths), the button moves next to the sound button in the tool row instead of pushing the globe onto a new line. The intro and tutorial films stay dark.
- Switching appearance spreads from the button like ink on paper: the new colours open out in a soft-edged circle (View Transitions in Chrome, Edge and Safari 18; a cross-fade elsewhere; instant with reduced motion).
- Chinese top bar fits on one row again from 1366 px up to 2560 px on every room (it was two rows on the Ink Pool and Fuse Bed at 1366–1440 and everywhere at 1501–1920): icon-only tools are 36 px wide instead of 50, room tabs a little tighter, and the checkpoint shows just its icon below 1680 px (full name on hover).
- Starter buttons in the empty Ink Pool line up with the text above instead of sitting centred.
- Faster on slower machines (measured with the CPU slowed 4×): the first card you open in the Card Book appears in 0.18 s instead of 0.55 s (the lexicon index is built while the page is idle, not on the click); typing in the Ink Pool search and switching the rating take about a third less time (each card's rating check is remembered until the rating changes); the Ink Pool's longest start-up task drops from about 140 ms to 90 ms (one forced full-page layout removed).
- The About page no longer re-lays out the whole page 60 times a second while you just look at it (the floating hand of cards moves with a transform).
- Contrast: small text now reaches 4.5:1 in both themes: **Join Discord**, the ×1 on **Draw & generate**, the favorite-cards count, and red action links in light mode (such as **View achievements** in a notice).

## v1.3.1 — 2026-10-28

Changes since [v1.3](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.3).

- **Install app** in the top bar is now a plain text link like **Community** (a small download arrow in front), not a boxed button.
- The install reminder appears **once**: the first time the browser says Mochi can be installed, a small card in the lower-left corner asks (after the Community prompt and the tour invitation are done). Either answer, it never asks again; the top-bar link stays until you install.
- The tour gains an **Install app** step after **Join the community**, pointing at that link.
- Once installed, or when opened from the app window, the link, the reminder and the tour step no longer appear (the browser stops offering installation).

## v1.3 — 2026-10-28

Changes since [v1.2](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.2) (2026-10-27).

- **Windows portable package**: `Mochi-v1.3-windows-portable.zip` on the release page bundles the official embeddable Python 3.12 and Pillow. Unzip it and double-click `start.bat`; no Python install needed. `start.bat` uses `python\python.exe` when it is next to it. `scripts/build_portable.py` builds the zip and smoke-tests the server with the bundled Python.
- **Install as an app (PWA)**: in Chrome or Edge, **Install app** appears in the top bar; Mochi gets its own window, a desktop / Start menu icon and shortcuts to each room. The manifest no longer locks portrait.
- **Custom cards**: a new **Custom** suit in the Card Book. Bundle cards (with weights) plus words the lexicon doesn't have into one card. Pick from a full card case (suits, sub-categories, search, hover preview, filtered by the card's rating) or paste a prompt that is split into lexicon cards and words not in the lexicon. The rating can't be lower than the cards inside. **Fill** is what gets generated; **Card art** only bakes the picture (built automatically, editable), with a preview baked from your seed that replaces the art only when you save. In the Ink Pool a custom card is one slot that the engine treats as the cards inside (split it into separate cards any time); the Fuse Bed places its cards one by one. Make one from an image, a Gallery work or a deck, and share it with a `mochi-card:` code. Words about minors and banned characters are refused when pasted, saved or baked. Saved in `data/custom_cards.json`.
- **New Discord channel from an image** lists every card in that image to pick from (tags are capped at five).
- Favorite cards stop overlapping past 15 cards and scroll sideways instead.
- A card flying into its detail keeps its proportions (wide group art no longer squashes and springs back).
- Fuse Bed: character cards now show on the Cast row; they were placed but invisible.
- README states that generating sexual imagery of minors is prohibited.

## v1.2 — 2026-10-27

Changes since [v1.1](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.1) (2026-10-10).

- Community: a [Mochi Discord server](https://discord.gg/UtDK9w3Hw). **Community** in the top bar opens the invite; the first visit asks once (then the tour offer appears). Each room's tour and the tutorial film's ending point to it. New **About** page (`/about.html`): a one-page introduction with live cards, the five rooms, three steps to start, and the Discord and GitHub links.
- Favorite cards show a plain count now that there is no limit (it read “0/Infinity”).
- Card Book: the card box became favorite cards (shared with the Ink Pool, unlimited); **+** sends a card straight to the Ink Pool mix while you keep browsing. The card detail no longer jumps when its works load.
- Ink Pool: queued prints that have not been sent can be removed straight away. Card spines drop trailing glosses, and 80 clashing Chinese names were renamed.
- Vocabulary: 8,179 tags / 8,147 cards (from 2,708), including 1,396 clothing tags, environments, pose features, everyday objects, wrestling, audiences and more; dates in the Card Book for every new card. Card art packs v6 through v11 (v11: 3,602 all-ages cards, thumbnails first).
- Characters: 679 adult characters in their own suit, grouped by series, with Draw characters, Same series only, Add series name, gender filters and an unlimited favorite characters list. More minor-related tags (child, child carry and 13 others) are blocked like loli.
- Parse Pool (`/parse.html`): the WD14 Tagger turns an image's tags into cards.
- Face fix (FaceDetailer, SAM when available) next to Hires, with redo and undo, and adjustable details in the workflow panel.
- Discord channel routing by rating, character, series and tag.
- How it works (`/arch.html`): the engine, rules and architecture with live examples.
- Era gains Random; rating gains a No limit switch; Included and Exclusive placement switches; images per row on the result wall; ComfyUI output cleanup keeps the latest 200 images.
- Reliability: no double prints across tabs, generation timeouts, Discord retries, resume after a server restart, a crash-safe generation log capped at 5,000 entries.
- Speed and motion: faster room switching with prerendering, no layout jumps, motion for every interaction, a faster Card Book on phones, draws in a background worker, a smooth image zoom and a screensaver film.
- Characters: 612 adult anime and game characters as a new **Characters** suit, grouped into Anime and Games and then by series (76 series). Pin several at once, or turn on **Draw characters** (one per person by gender, up to three), **Same series only** and **Add series name**. With a character in the image the engine stops drawing hair, eye, body and species traits. 1,874 characters (underage, students, child-looking, real people / VTubers, non-human, unknown age) are banned: not cards, dropped from pasted prompts, and refused by the server.
- 182 of those characters were added on 2026-10-11 (Fate servants, Genshin adults, capital ships, JoJo adults, and others). The other 546 additions stay banned under the same rules.
- Character card art is not published (copyrighted). Each start checks it; up to 20 missing are baked straight away, more than that and the setup panel asks first (Bake / Not now / Never ask).
- 25 new cards for two-person poses that work clothed at every rating: side-by-side, face-to-face, head on another's shoulder, cheek-to-cheek, high five, headpat, shared umbrella and more (2,708 → 2,733). Their all-ages art is not in card-art-v5 yet; the first start bakes them with your ComfyUI.

## v1.1 — 2026-10-10

Changes since [v1.0](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/v1.0) (2026-10-08).

- Card art pack [card-art-v5](https://github.com/bosen12/danbooru_tag_mochi/releases/tag/card-art-v5): 1,963 all-ages cards (+29 for chest interactions, hand motifs and hugs; `group picture` and `sandwiched` redrawn). Existing v4 installs download it once on the next start and only add what is missing; cards you baked yourself are never overwritten.
- Card art that arrives late (slow connection, fast scrolling) no longer pops in or paints half an image: the card face shows a soft sweep while waiting, then the art fades in and settles from a slight zoom. Art already in the cache appears immediately as before.
- Switching pages over a remote connection is faster: `language.js` and `tokens.css` are now versioned and cached like the other files instead of being re-checked on every page. Content shows in about 125 ms instead of 330 ms (simulated 80 ms latency). The LoRA Manager long-poll now waits until the page has loaded, so it no longer takes one of the browser's six connections while cards load.
- Card Book is faster over remote connections such as Tailscale: off-screen cards are no longer laid out or painted, so relayout with all 1,972 cards dropped from about 2.4 s to 14 ms. Card art up to three screens ahead now starts loading early, and search waits until an IME finishes composing a character.
- Changed the current Mochi code distribution from MIT to GPLv3 only (`GPL-3.0-only`) on 2026-10-08; preserved the earlier MIT notice and existing permissions, separate card-art/font/vendor licenses, and identified bosen12 as the original creator. New code contributions use GPLv3.
- Windows launcher preserves explicit PORT/HOST and rejects Python below 3.9.
- Optional LoRA Manager installation and the Details link patch ask first in English or Traditional Chinese. Not now skips this launch; Never ask saves a local preference.
- Waiting for a LoRA restart no longer blocks other setup steps; repeated answers cannot start duplicate installers.
- The Details patch uses Python 3.9-compatible file writing and reports unsupported/missing targets as failures rather than claiming completion.
- The standalone repository includes core engine, setup, asset, server, launcher and isolated HTTP tests. New CI covers Linux, Windows, macOS and bilingual browser fixtures; manual dispatch adds the full historical engine suite.
- Resolve aliased LoRA roots so preferred subfolders retain ComfyUI model names and previews on macOS and Windows.
- The intro and tutorial films use text-card placeholders before card-art downloads finish; an empty manifest no longer prevents playback. Image-only collections omit missing sources.
- Windows test diagnostics use UTF-8, and launcher fixtures isolate both ProgramFiles and ProgramW6432.
- Added contribution instructions, issue forms, this changelog and verification evidence.
- Community post drafts are kept locally and excluded from the public repository.
- A device that is not allowed (often a phone on the same Wi-Fi) sees a page explaining why and how to allow it, instead of a bare JSON error; the server window notes the refused address once.
- `start.sh` listens on all interfaces like `start.bat` (still only this computer and Tailscale are allowed), so phones on Tailscale can connect on macOS and Linux too.
- Long setup steps can be stopped from the setup panel (baking hundreds of cards, the 2.5 GB pose download). Finished cards and partial downloads are kept; you are asked again next launch.
- The launchers no longer open the browser before the server is up (fast machines showed “can't reach this page” first); the server opens it once it accepts connections, and also when Mochi was already running.
- The server window says whether ComfyUI was found, instead of always printing an address.
- A ComfyUI with no checkpoints at all gets “download an SDXL checkpoint into models/checkpoints”, not a file name you never picked.
- The adult card-art question gives the real count and time (it said “about 600, over an hour”; with the current lexicon it is about 730 cards).
- README: Getting started is three steps ending with Draw & generate; advanced notes moved to Configuration; troubleshooting covers ComfyUI Desktop, text-only cards and LoRA previews.
- ComfyUI is found automatically: the regular version on port 8188 or ComfyUI Desktop on 8000. A URL you set in the page, `COMFY_API` or `comfy.api` still wins.
- When ComfyUI rejects a workflow, the failed image says which node and value instead of “HTTP Error 400: Bad Request” (a model ComfyUI does not have, a custom node that is not installed). Running out of GPU memory says what to try.
- The generation history survives a crash mid-write: the next entry no longer joins the broken line and gets lost with it.
- Your own workflow: drop any PNG ComfyUI made with it (the image carries the workflow), not only an Export (API) JSON.
- Every sampler's seed is controlled: KSamplerAdvanced's `noise_seed`, two-pass Hires and seeds wired from a primitive used to stay fixed, so every image reused the workflow's seed and the gallery recorded the wrong one. Workflows imported earlier are fixed automatically.
- LoRAs picked in the LoRA panel are added after the checkpoint when the workflow has no LoRA node mapped, instead of being silently dropped.
- The Workflow panel shows what Mochi changes (seed, size, checkpoint) and lets you choose whether the checkpoint follows the top bar; the top-bar checkpoint is struck through when the workflow keeps its own.
- When a search finds nothing, the library says why and offers one button to fix it: switch rating (“breast pile only appears at Explicit”), set Cast to Any, show all eras, or show all suits. Fuse Bed's card search does the same, and names cards that are in Blocked cards.
- Phone: Draw & generate sits right under the count, so the first screen shows it whole and no longer shows two sets of draw buttons.
- Normal scenes no longer add hand motifs (giant hand, shadow hands, too many hands, floating hands) on their own; pin them or use Diverse/Weird.
- 156 new cards for breast and chest interactions, hand motifs and hugs (2,552 → 2,708), each checked against Danbooru. 29 of them can appear at General (hugs, hands on chest, extra arms, floating hands); the rest are Sensitive or Explicit. Cards that need several girls (bust chart, surrounded by breasts) are no longer padded into two girls and two boys.
- Free Appearance slots (the ones past the five fixed slots) favor details like eyelashes, bangs, blush, makeup and build over premise-changing traits (wings, tails, blood, family relations, pregnancy). Normal scenes: about 0.7 such traits per image → 0.2. Diverse loosens non-human traits; Weird keeps the old uniform draw; Flash and Sex restore intimate details.
- Breast size is weighted by how common each size is instead of uniform across six options. At General with Activity, huge or gigantic fell from about 35% to under 20% of images. Every other card for the same seed is unchanged unless a rule depends on breast size.
- The card-art manifest is served without bake-only fields (prompts, seeds): about 1.07 MB → 0.46 MB parsed on every page.
- The Comfy indicator in the top bar opens the ComfyUI URL setting (Ink Pool, Fuse Bed), as the README describes. When ComfyUI is unreachable, the failed image says what to do next, in English too.
- English layout fixes: headings and buttons spaced for Chinese (“S t a r t  y o u r”) use normal letter spacing; Card Book sort arrows no longer touch their labels; the Fuse Bed touch hint is its own line.
- Windows launcher test reads cmd output in any console code page.
- No Google Fonts requests (privacy, offline use, about a second per page). Body text uses the bundled Chiron Hei HK (same file as the headings, full weight range); seeds use bundled IBM Plex Mono; the films' serif titles use a bundled Noto Serif TC subset. Characters outside the subsets use system fonts.
- The English edition no longer sends LoRA trigger words to Google Translate on hover (the Chinese tooltip is not useful there).

### Tested scope and limitations

See [the verification record](docs/RELEASE_VERIFICATION.md). The public card-art archive was actually downloaded and verified, and one General-level image was generated and saved using local ComfyUI on an RTX 5070 Ti. Optional first-time LoRA/pip installation and the roughly 2.5 GB pose download were tested with fixtures, not by changing that ComfyUI installation. Cross-platform CI evidence is recorded separately from the local checks in the verification record.

ComfyUI and an SDXL checkpoint are required to generate. Hardware and model choice affect memory use and latency; this record does not establish a universal minimum. The content-level switch constrains tags and prompts; it is not an image-content guarantee. Card-art-v4 is an asset release, separate from the application version.

## v1.0 — 2026-10-08

Standalone card workbench from danbooru_tag_random: Ink Pool, Fuse Bed, Card Book and Gallery, English/Traditional Chinese UI, tours and tutorial films. Pin illustrated Danbooru cards, let the rules engine complete a composition, and generate with local ComfyUI.
