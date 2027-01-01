/* English UI copy. Chinese source phrases are stable presentation keys.
 * Keep canonical Danbooru tags and user-provided names out of this catalog. */
const copy = String.raw`
生圖進度已恢復更新|Generation progress is updating again
動效強度|Motion level
輕量會減少同時飛行的牌。開啟系統的減少動態時，會優先遵守系統設定。|Light limits simultaneous card flights. Your device’s reduced motion setting takes precedence.
設定：聲音、動效、螢幕保護、實驗功能|Settings: sound, motion, screensaver, experimental features
跟隨系統|System
輕量|Light
極簡|Minimal
回到最新訊息|Jump to latest message
快速指令（跨房間跳轉與常用動作）|Command palette (jump between rooms & quick actions)
還原縮放|Reset zoom
還原|Reset
點一下複製種子|Click to copy seed
已複製種子|Seed copied
四張試印與微調|Four proofs & fine tuning
翻牌、分組與自製牌|Browse, group & custom cards
收藏、出圖日誌與模型|Saved works, generation log & models
從圖片認出提示詞|Extract prompt cards from an image
目前頁面|Current room
目前|Current
跳到搜尋框|Focus search box
停止生圖|Stop generation
打開牌組|Open decks
從圖片解析成牌|Parse cards from image
開關 AI 助手|Toggle AI assistant
切換深淺外觀|Toggle light/dark appearance
外觀|Appearance
動作|Action
動效|Motion
打開設定|Open settings
快捷鍵說明|Keyboard shortcuts
回到頂端|Scroll to top
找不到符合的指令|No matching command
前往房間或執行動作…|Jump to a room or run an action…
指令面板搜尋|Search commands
快速指令|Command palette
選擇|Select
執行|Run
確認操作|Confirm action
體型|Body type
膚質／標記|Skin / markings
種族|Species
其他長相|Other appearance
成人特徵|Adult features
裸身／衣著程度|Nudity / coverage
材質／衣服狀態|Fabric / garment state
主題／裝飾|Theme / decoration
道具|Props
鏡頭效果|Lens effects
更多種類|More kinds
種族需使用「多元／奇葩」場景。|Species require Diverse or Weird scene mode.
種類仍受分級、尺度與場景限制；沒有相容牌時留空。|Rating, content level and scene still apply; kinds with no compatible card stay empty.
種類仍受分級與場景限制；沒有相容牌時留空。|Rating and scene rules apply. Slots with no compatible card stay empty.
每張從亮著的尺度挑一個。|Each draw picks one enabled content level.
隨機：AI補牌每張（每換一批）從亮著的挑一個當尺度，一定會補到。挑到活動就是日常，不補其他三種。|Random: each Smart Fill picks one lit level and always adds a card from it. Activity means an everyday picture without the other three.
隨機：AI補牌每張（每換一批）從亮著的挑一個當尺度，一定會補到。活動還沒指定，仍可能補到；不要的話，點亮再關掉。|Random: each Smart Fill picks one lit level and always adds a card from it. Activity is not set, so it may still appear; to rule it out, turn it on and off again.
活動＝日常。只亮這格，AI補牌就不補其他三種尺度|Activity means everyday. With only this lit, Smart Fill adds none of the other three levels
活動還沒指定：AI補牌仍可能補到。不要的話，點亮再關掉|Activity is not set, so Smart Fill may still add it. To rule it out, turn it on and off again
尺度隨機|Random content level
姿勢是 0：引擎不抽尺度姿勢，這裡只決定AI補牌可以補到哪些尺度。活動還沒指定，仍可能補到；不要的話，點亮再關掉。只亮一格，每張都會補到那一格。|Pose is 0: the engine adds no content-level poses. These only decide which levels Smart Fill may add. Activity is not set, so it may still appear; to rule it out, turn it on and off again. With one lit, every image gets that level.
姿勢是 0：引擎不抽尺度姿勢，這裡只決定AI補牌可以補到哪些尺度。只亮一格，每張都會補到那一格。|Pose is 0: the engine adds no content-level poses. These only decide which levels Smart Fill may add. With one lit, every image gets that level.
沒亮任何尺度：只補身體、表情、鏡頭、視線。|No content levels are enabled. Only body pose, expression, camera and gaze are added.
全年齡時，AI補牌不看尺度，所以不能選。打開分級左邊的「不限」，或把分級調高就能選。|In General, Smart Fill ignores content levels, so these are off. Turn on No limit next to the rating, or raise the rating, to choose.
全年齡不會有走光／性愛。開啟「不限制」即可選用。|General excludes exposure and sex. Turn on No limit to enable these slots.
誘惑預設只抽曖昧情境。要別的小分類，到「尺度格的小分類」勾（墨池在姿勢的群組面板，疊印台在規則底下）。|Suggestive draws only suggestive situations by default. Tick other sub-categories under Sub-categories per content level (Ink Pool: pose group panel; Fuse Bed: bottom of Rules).
尺度格的小分類|Sub-categories per content level
每張從勾的小分類裡隨機抽；一個都不勾＝整組。勾了群組時，群組的牌優先。|Each draw picks from the ticked sub-categories. Nothing ticked means the whole level. Cards in selected groups always take priority.
改回整組|Use whole group
分級擋掉|Blocked by rating
這格沒亮|Level off
群組有牌的格子：標「群組」的小分類從群組抽，預設只勾這些；也可以多勾詞庫的小分類一起抽。其他格子照常從詞庫抽。|Levels your groups have cards for: sub-categories marked Groups are drawn from your groups and are the only ones ticked by default; you can tick lexicon sub-categories too. Other levels draw from the lexicon as usual.
照群組|From groups
改回照群組|Back to groups
群組沒放這格：照常從詞庫抽|No group cards here: drawn from the lexicon as usual
日常|Everyday
娛樂表演|Entertainment
運動|Sports
玩水洗浴|Water & bathing
姿態|Stance
手的位置|Hand placement
比手勢|Hand signs
兩人互動|Two-person
小動作|Gestures
手持物|Holding
曖昧情境|Suggestive situations
掀拉脫|Lifting & pulling
露出|Exposed
走光姿勢|Exposing poses
體位與情境|Positions
口手足與磨擦|Oral, hands, feet & grinding
自慰愛撫|Masturbation & fondling
多人|Group
射精|Ejaculation
體液事後|Fluids & afterglow
拘束支配|Bondage & domination
內部視圖|Internal view
觸手異種|Tentacles & monsters
插入擴張|Insertion & stretching
特殊癖好|Fetishes
每張圖|Per image
最少少一張|One fewer at least
最少多一張|One more at least
最多少一張|One fewer at most
最多多一張|One more at most
最少幾張|Minimum cards
最多幾張|Maximum cards
不同小分類優先|Mix sub-categories
整池隨機|Random from all
一張抽好幾張時，先挑還沒出現的小分類（口交＋射精），挑不到才同一種。|When a level draws several cards, it picks sub-categories not yet used first (oral + ejaculation), and repeats one only when nothing else fits.
勾的小分類全部一起隨機抽：牌多的小分類比較常中，可能兩張同一種。|All ticked sub-categories are drawn together at random: larger ones come up more often, and two cards may share one.
一格抽好幾張時|When a level draws several cards
一格抽好幾張時怎麼挑|How to pick several cards in one level
每一格的小分類和張數|Sub-categories and counts per slot
點開一格，勾要從哪幾類抽、每張抽幾張；沒動的照原本抽。合成池的牌也算進張數，牌互相衝突時會少抽。|Open a slot to tick which sub-categories to draw from and how many cards per image. Untouched slots draw as before. Pinned cards count too, and conflicting cards mean fewer are drawn.
每一格從哪幾類抽、抽幾張：點每段張數旁邊的疊牌圖示。|To choose sub-categories and counts per slot, click the stacked-cards icon next to each section count.
從哪幾類抽|Draw from
整格|Whole slot
改回整格|Use whole slot
這格不抽|This slot is not drawn
這組不抽|This group is not drawn
自動：照原本的抽法，不指定|Auto: draws as before
自動：這格亮著時 1 張|Auto: 1 card when this slot is lit
自動：不指定，照原本的抽法|Auto: draws as before
場景設「正常」時不抽|Not drawn in Normal scenes
現在的設定下抽不到（分級、人物、時代）|Not available with the current rating, cast or era
勾的群組在這格有牌，可是它的小分類沒勾：這格不會用到群組的牌。|Your groups have cards for this slot, but their sub-categories are not ticked, so none of them will be used here.
一格抽好幾張時，先挑還沒出現的小分類，挑不到才同一種。|When a slot draws several cards, it picks sub-categories not yet used first and repeats one only when nothing else fits.
這組的小分類也一起勾上了|Also ticked this group’s sub-categories
自動：姿勢設 0，這一格不抽|Auto: pose count is 0, so this level is not drawn
姿勢設 0，這一格不抽|Pose count is 0, so this level is not drawn
現在的設定下抽不到（分級、人物、時代）|Not available with the current rating, cast or era
勾的小分類在現在的設定下都抽不到（分級、人物或時代擋掉）：這格會空著。|None of the ticked sub-categories are available with the current rating, cast or era, so this level stays empty.
自由補抽時由引擎補基本姿勢格。|The engine fills the basic pose slots in free draw mode.
正在調整姿勢尺度格|Updating a pose content level
姿勢尺度格已是指定狀態|The pose content level is already set as requested.
姿勢補牌數為 0，尺度格尚未啟用。|The pose count is set to 0. Pose content levels are unavailable.
在更多規則的姿勢選格中調整尺度|Set content level in the pose slots under More rules
更多規則：每段張數、姿勢選格與尺度、場景等|More rules: counts, pose slots and content levels, scenes and more
▸ 更多規則：每段張數、姿勢選格與尺度、場景等|▸ More rules: counts, pose slots and content levels, scenes and more
只補 1 種、每種一件，點一顆換過去；釘選只佔同類格|Add 1 type, one item. Click a slot to change it. Pins occupy their own slot.
性愛與走光也受選格限制；仍須符合尺度與情境，無可用牌時會留空。|Sex and exposure follow the selected kinds too. Content level and context still apply; unavailable kinds are left empty.
選格時職業依這裡的選擇；自由補抽時依「抽職業」開關。體型依人物性別補。|In slot mode, the job choice here applies; in free mode, Draw jobs applies. Body types follow character gender.
長相、服裝、姿勢設 1–4，場景設 1–3，可選擇補抽種類；更高的數字為自由補抽。釘選、指定必抽與必要附帶照樣保留。|Choose kinds at 1–4 for appearance, clothing and pose, or 1–3 for scene. Higher counts use free drawing. Pinned cards, required draws and their dependencies stay.
點字盒的牌放進來，也可以拖曳|Click a library card to add it, or drag it here
選牌後直接生成。疊印台可先比較四組提示詞；兩邊的選牌與規則各自獨立。|Choose cards and generate directly. Fuse Bed lets you compare four prompts first; each room has its own cards and settings.
比較四組候選提示詞，選好再付印生圖。選牌與規則和墨池各自獨立。|Compare four candidate prompts, then print to generate an image. Cards and settings are independent from Ink Pool.
正在挑偏好卡牌|Choosing favorite cards
點牌面加入或移除偏好，按 ＋ 送到墨池。|Click a card to toggle a favorite. Use + to send it to Ink Pool.
加入合成池|Add to Ink Pool
加入疊印台|Add to Fuse Bed
替換合成池的選牌|Replace the Ink Pool selection
替換疊印台的選牌|Replace the Fuse Bed selection
會拿下的牌|Cards to remove
份量變更|Weight changes
確認替換|Replace selection
確認加入|Add to pool
加入合成池時會換牌|Adding these cards will remove existing cards
帶牌去疊印台|Take cards to Fuse Bed
帶牌去墨池|Take cards to Ink Pool
牌沒帶過去：瀏覽器存不了資料。要留的牌先存成牌組。|Cards weren't sent: your browser can't save. Save them as a deck first.
牌沒帶過去：瀏覽器存不了資料。要留的牌先加進偏好卡牌，再存成牌組。|Cards weren't sent: your browser can't save. Add them to Favorite cards, then save those as a deck.
牌沒帶過去：瀏覽器存不了資料。改成複製提示詞，到墨池貼上。|Cards weren't sent: your browser can't save. Copy the prompt instead and paste it in Ink Pool.
牌沒帶過去：瀏覽器存不了資料。到墨池或疊印台按「從圖」，一樣能解析這張圖。|Cards weren't sent: your browser can't save. Press From image in Ink Pool or Fuse Bed to read this image there.
更多規則：每段張數與選格、場景、職業、角色|More rules: counts and slots, scene, jobs, characters
更多規則：每段張數與選格、場景、職業、角色、補相關牌|More rules: counts and slots, scene, jobs, characters, related cards
這是候選提示詞，尚未生成圖片。按「付印」才會生圖。|This is a candidate prompt, with no image yet. Press Generate to make it.
四組候選提示詞，還不是圖片。≠ 表示與已選試印不同。|Four candidate prompts, with no images yet. ≠ marks differences from the selected proof.
與已選試印不同|Different from the selected proof
髮色|Hair color
特色|Highlight
看提示詞|View prompt
複製提示詞|Copy prompt
只有配方，尚無圖片|Recipe only, no image yet
圖片讀取失敗|Image could not load
圖片讀取失敗。可以重試，或把牌帶回墨池重新生成。|Image could not load. Retry, or take the cards to Ink Pool to generate it again.
重試讀取圖片|Retry image
正在重新讀取圖片…|Reloading image…
這件作品只存了配方。把牌帶回墨池，就能重新生成圖片。|This work contains a recipe only. Take its cards to Ink Pool to generate an image.
牌組保存整組選牌與權重，之後可以重新套用；偏好卡牌則是每個工作區常用的單張牌。|Decks save a full selection and its weights for reuse. Favorites hold individual cards for each workspace.
送到 Discord|Share to Discord
尚未設定。貼上 webhook 網址再按存設定。|Not configured. Paste a webhook URL and save.
連接方式|Connection
Webhook 不必建機器人，在頻道設定裡建一個就好；萬一外洩，它也只能往那一個頻道貼文。|Create a webhook in your channel settings. It can only post to that channel.
Webhook 網址|Webhook URL
頻道設定 → 整合 → 建立 Webhook → 複製 Webhook 網址。|Channel Settings → Integrations → Create Webhook → Copy Webhook URL.
不必建 bot、不必邀請、不必抓頻道 ID|No bot, invitation or channel ID needed
—— 網址本身就含頻道和憑證。也因為如此它就是密碼：存在伺服器的|The URL contains the channel and credentials. Treat it as a password. It is saved on the server in
，不進 git、不會回傳瀏覽器。留空＝沿用已存的。|, excluded from Git and never returned to the browser. Leave blank to keep the saved URL.
每張成圖自動送|Share each generated image
一般抽、無限抽都送。送失敗不會中斷抽圖|Applies to single and continuous generation. Sharing failures do not interrupt generation.
精簡|Compact posts
只送圖和底下一行小字（seed、尺寸、模型、LoRA），不送分類標籤和英文提示詞。無限抽時頻道比較不會被洗版|Post the image with seed, dimensions, model and LoRA. Omit tags and prompts to keep continuous generation posts compact.
存設定|Save settings
送一則測試|Send test post
也收整個系列|Whole series too
這張圖的角色|Characters in this image
這張圖的牌|Cards in this image
整個系列|Whole series
找角色或系列：約兒、yor、間諜家家酒…|Find a character or series: Yor, Spy x Family…
角色或系列（合起來最多 3 個）|Characters or series (up to 3 in total)
開著|On
關著|Off
分頻道|Channels
＋ 新增頻道|+ Add channel
照分級、角色、tag 把圖分到不同頻道，一張圖符合幾個就送幾個。一個都沒對到的，送下面「其他」那條（可以不設）。|Route images to different channels by rating, character and tag. An image goes to every channel it matches; images that match none go to “Other” below (optional).
還沒有頻道。|No channels yet.
其他：沒對到任何頻道的圖|Other: images that match no channel
確定刪除？|Delete?
開著：照條件送|On: sends matching images
關著：這個頻道先不送|Off: this channel is paused
暫停：連續送不出去|Paused: kept failing
恢復|Resume
編輯|Edit
不限分級|Any rating
完整|Full
名稱|Name
例如：芙莉蓮、全年齡收藏|e.g. Frieren, General archive
Discord 頻道設定 → 整合 → 建立 Webhook → 複製網址。存在伺服器、不進 git、不會回傳瀏覽器。|Discord channel settings → Integrations → Create Webhook → Copy URL. Stored on the server, never in git, never sent back to the browser.
留空＝沿用已存的。| Leave blank to keep the saved one.
送到了。去那個頻道看一下。|Sent. Check that channel.
分級（不勾＝不限）|Rating (none = any)
只送圖和一行小字；關掉會多送中文標籤分欄和英文提示詞（方便重現）|Only the image and one line of details. Turn off to also post tag groups and the English prompt (handy for reproducing).
存頻道|Save channel
新增頻道|Add channel
編輯頻道|Edit channel
要取個名字|Give it a name
要貼上 webhook 網址|Paste the webhook URL
至少設一種條件（分級、角色或 tag）|Set at least one condition (rating, character or tag)
tag|Tags
找 tag：泳裝、swimsuit…|Find a tag: swimsuit…
任一個|Any
全部都要|All
拿掉|Remove
找不到|No match
tag（最多 5 個）|Tags (up to 5)
用這張開 Discord 頻道|New Discord channel from this
（全部）| (all)
（任一）| (any)
送出|Sent
失敗|Failed
還沒有牌|No cards yet
空白的版|Start your composition
從字盒挑牌，或用下方起手式；留白的層由引擎補上。|Choose cards from the library or try a starter below. The engine fills empty layers.
符合張數|Matches
按 ↓ 瀏覽牌面，Enter 開啟第一張|Press ↓ to browse cards or Enter to open the first match
牌面大小|Card size
標準|Standard
大圖|Large
查看已送往墨池的牌|Review cards sent to Ink Pool
回到墨池|Go to Ink Pool
取消送出|Remove from selection
緊湊|Compact
切換每列三張或四張牌|Switch between three and four cards per row
選牌，組成你的提示詞|Build your prompt
已選詞|Pinned tags
複製已選詞|Copy tags
只複製目前分級可用的已選詞，不含隨機補抽|Copy only pinned tags allowed by the current rating, without random draws
請手動複製已選取的文字|Copy the selected text manually
選好的牌會用在每張圖。想隨機補牌，可到「更多規則」調整張數。|Pinned cards appear in every image. Set counts in More rules to add random cards.
選好的牌會用在每張圖，其餘依規則補抽。|Pinned cards appear in every image. Your rules fill the remaining slots.
起手組|Starter sets
更多規則|More rules
或者從這裡起手|Try a starter
換一組|More starters
雨後公園|Park after the rain
櫻花校園|Cherry blossom campus
霓虹街頭|Neon streets
春日和服|Spring kimono
電車窗邊|Train window
海邊黃昏|Seaside sunset
選試印後付印|Choose a proof to generate
從下方選一張試印，再付印成圖。|Choose a proof below, then generate the image.
更多設定與操作|More options
看 POS|View prompt
把這一版放進墨池的合成池|Send these cards to Ink Pool
不罩色|No overlay
好了|Ready
次|uses
種|cards
個|items
張|images
件|images
天|days
沒說原因|No reason provided
（還有更早的）| (older entries available)
這張用到的牌|Cards used
女生|female characters
男生|male characters
下一輪…|Next round…
無限抽開著|Continuous generation on
換成|Replaced with
加進|Added
張數還太少，不排名|Not enough images to rank
（收藏過）|(saved)
（撤下過）|(discarded)
字|C
開著|on
關著|off
雨夜街角|Rainy street corner
書房午後|Afternoon study
咖啡店|Coffee shop
放學教室|After school
屋頂星空|Rooftop stars
白底立繪|White backdrop portrait
閃亮舞台|Bright stage
夏日泳池|Summer pool
單車兜風|Bicycle ride
早晨廚房|Morning kitchen
賴床|Slow morning
樹影散步|Walk in the shade
秋日落葉|Autumn leaves
街頭帽T|Streetwear hoodie
溫泉|Hot spring
像素小品|Pixel art
九〇年代|The nineties
魔法光點|Magic lights
夏祭浴衣|Summer festival yukata
道場|Dojo
古風庭園|Traditional garden
城堡騎士|Castle knight
維多利亞茶會|Victorian tea party
希臘神殿|Greek temple
跟那一張的時代對不上|Different era from this proof
目前勾的尺度不收它|Excluded by the selected content levels
被同一格或相剋的字擠掉|Replaced by a slot or tag conflict
時代不合拿下|Removed: different era
拿下（沒有人物）|Removed: no characters
被換下|Replaced
起手|Starter
清版了。按撤回可以拿回來|Layers cleared. Undo to restore them.
換了一批試印|New proofs ready
連不到主機（網路斷了？），網路回來就接著印|Server disconnected. Generation resumes when the connection returns.
這一張已經在印了|This proof is already generating.
連不到主機（網路斷了？），接上再送|Server disconnected. Reconnect before generating.
印刷機（ComfyUI）沒開，先不送|ComfyUI is offline. Start it before generating.
回到舊版之前|Before restoring composition
尺寸也換回當時的|Dimensions restored
。規則（時代、尺度、人物…）改過，試印跟當時不一樣|. Rules have changed, so the proofs may differ from the original.
回到這一版了|Composition restored
排隊等印…|Queued…
預覽：選試印後付印|Preview: choose a proof to generate
晾紙繩上還有一張在印；這一版也可以先付印。|Another image is still generating. You can queue this composition too.
ComfyUI 的輸出資料夾裡找不到這張，可能被刪掉了。按「再印一次」照原樣重印。|The original image is missing from ComfyUI output. Choose Generate again to recreate it.
固定 seed|Lock seed
收起|Collapse
改設定|Edit
空著|Empty
疊上|Layer
補牌：AI補牌|Smart fill
貼上：貼上的提示詞|Pasted prompt
從圖：從圖認出的牌|Cards from an image
退回：退回自選牌|Back to your picks
在廢字簍，會跳過|Blocked; will be skipped
你的牌組|Your decks
長按一張牌放開，可以看它的說明。|Long press a card and release to view details.
沒有可以撤回的|Nothing to undo
上墨|Included
四張試印都有它|Included in all four proofs
沒上墨|Excluded
引擎|Engine
收下這張|Pin this card
Hires 排隊中…|Upscale queued…
付印（G）|Generate (G)
連不到主機（網路斷了？）。可以繼續疊版、挑試印，接上了再付印。|Server disconnected. You can keep arranging cards and proofs. Reconnect to generate.
印刷機（ComfyUI）沒開。可以繼續疊版、挑試印，開了再付印。|ComfyUI is offline. You can keep arranging cards and proofs. Start ComfyUI to generate.
複製好了|Copied
複製不了，請手動選取|Could not copy. Select and copy the text manually.
放好了：回墨池工作臺就看得到|Cards ready in Ink Pool
這一版的牌放進墨池的合成池了|Composition sent to Ink Pool
排隊|Queued
停了|Stopped
原檔已刪|Original missing
回到這一版|Restore composition
撤下了這一張|Image discarded
從繩上撤下了一張|Image removed from results
放回繩上了|Image restored to results
從繩上撤下|Discard image
放一張牌上版，這裡會列出跟它呼應的牌，和引擎常常補進來的牌。|Add a card to see related cards and frequent engine additions here.
重畫中|Upscaling
選底模|Choose checkpoint
自己擺的|Edited pose
照這張|Reference image
種、每種一件|types, one item each
格|slots
做做看，做到了會自動到下一步。|Try it. The tour advances when you complete the action.
沒填頻道 ID|No channel ID
尚未設定。填好下面兩格再按存設定。|Not configured. Complete both fields below and save.
Bot 要自己建 application、邀進伺服器、再抓頻道 ID，但日後可以擴充成互動功能。|Create a Discord application, invite the bot to your server and enter a channel ID. Bots can support interactive features.
存設定 · 尚未套用|Save settings · Pending changes
最後錯誤|Last error
存檔中…|Saving…
存不進去|Could not save
送出中…|Sending…
送到了。去頻道看一下。|Sent. Check your Discord channel.
Discord 沒收|Discord rejected the post
已排進 Discord 佇列|Queued for Discord
節點|Node
附帶：牌會把上一層帶上來|Dependencies bring another layer with the card
張牌可抽|cards available
這條線以上的字，一個都抽不到 · 負面詞自動補上|Cards beyond this level are excluded · Negative prompts are added automatically
重畫細節|Refine details
張會一定進圖|pinned cards in every image
拖牌進來收藏，一鍵送進池子|Drag cards here to save favorites, then pin with one click
張牌 · CARDS|CARDS
花色 · SUITS|CATEGORIES
互相打架 · CONFLICTS|CONFLICTS
時代不對|Different era
好了 · done|Done
原圖留著 · 隨時還原|Original preserved · Restore anytime
不罩色 · no overlay|No overlay
空著：引擎會補 · the engine fills it|Empty · Filled by the engine
一次幾張、無限抽，每張都用同一顆 · 抽牌照樣隨機|Reuse the same seed in batches and continuous generation · Cards stay random
觸發詞拼進 POS|Trigger words added to the prompt
Positive ← 排字匣|Positive ← Danbooru Case
→ 墨池|→ Ink Pool
連線中斷… 伺服器先把這一張留著|Disconnected… The server keeps the current image.
接回來了 · 同一張、同一個進度|Reconnected · Same image, same progress
# 成品|# results
文件 · README|Docs · README
印好了 · 墨池|Done · Ink Pool
Python 3 · 標準函式庫，不用裝任何套件|Python 3 · Standard library, no extra packages
墨池    http://127.0.0.1:8796|Ink Pool    http://127.0.0.1:8796
只收本機與 Tailscale 的連線|Local and Tailscale connections only
排字匣　·　墨池　·　疊印台|Danbooru Case · Ink Pool · Fuse Bed
排星河 · Building the galaxy|Building the galaxy…
還沒有卡面插畫：牌會是字的佔位牌 · No card art yet — cards show placeholders|No card art yet · Cards show text placeholders
認識畫面|Meet the workbench
放牌的三種方法|Three ways to pin
牌跟牌的關係|Card relationships
抽牌與生圖|Draw and generate
成品牆|Results
偏好卡牌與廢字簍|Favorites and blocked cards
一張牌，一層墨|One card, one layer
放牌|Place cards
互斥|Exclusive
帶上|Include
不帶|Leave out
開：釘一張牌，它附帶的牌一起放進合成池、抽的時候也帶上（夏日洋裝帶洋裝）。關：只放你點的那一張，附帶的牌不帶進池子、抽的時候也不帶|On: pinning a card also puts its companion cards in the pool and draws them (sundress brings dress). Off: only the card you pinned goes in; its companions are not added to the pool or drawn
開：放一張牌時，池子裡跟它互斥的牌拿下來（放黑髮，紅髮下來）。關：互斥的牌都留著，兩張都寫進提示詞|On: adding a card takes conflicting cards out of the pool (black hair replaces red hair). Off: conflicting cards both stay and both go into the prompt.
影子與關係|Engine additions and links
四張試印|Four proofs
付印與晾紙|Generate and collect
撤回、清版、起手式|Undo, clear and starters
六列＝六層墨|Six rows, six layers
四張，選一張付印|Choose one of four proofs
影子：引擎替你補的牌|Ghost cards: engine additions
四張試印：同一批種子|Four proofs, shared seeds
停一下：先預覽 B 補的|Hover to preview proof B
牌角四個點：四張試印有幾張用到|Four dots show which proofs include the card
每個字是一張牌|Each tag is a card
放進來的，每張圖都有|Pinned cards appear in every image
印好的圖收在這裡|Your generated images appear here
放進池|Pin card
附帶：牌自己帶上來的|Dependencies: included with this card
尺度：抽牌會出現到哪一種程度|Content level: how explicit a draw can be
時代：字盒只留江戶的牌|Era: the library shows Edo cards
人物：女、男、不限|Characters: female, male or any
這是規則在幫你擋掉會壞掉的組合|Rules prevent incompatible combinations
抽牌中…|Drawing cards…
無限抽中…|Continuous generation…
已停|Stopped
換場景，人不變|Change the scene, keep the character
拖到畫面邊緣，頁面自己捲|Drag to the edge to scroll
撤下了一張成品|Image discarded
再來，換疊印台|Next: Fuse Bed
取消／停|Cancel / Stop
抽並生圖／付印|Draw & generate / Generate
付印的快捷鍵改成 G 了（跟墨池一樣：G 會生圖，P 不會）|Generate is now G, as in Ink Pool: G generates, P does not
撤回／復原|Undo / Restore
選試印|Choose proof
鍵盤，比滑鼠快|Keyboard shortcuts
現在，換你了|Your turn
墨池 · 疊印台　放一張牌試試|Ink Pool · Fuse Bed · Try your first card
＋ 更多設定與操作|＋ More options
/ 找牌　Z 撤回　1–4 試印　R 換一批　G 付印|/ Search · Z Undo · 1–4 Proofs · R Reroll · G Generate
墨池|Ink Pool
疊印台|Fuse Bed
卡冊|Card Book
作品冊|Gallery
排字匣|Danbooru Case
墨池 · 抽牌生圖|Mochi · Ink Pool
墨池 · 疊印台|Mochi · Fuse Bed
墨池 · 卡冊|Mochi · Card Book
墨池 · 作品冊|Mochi · Gallery
墨池頁面|Workbench navigation
介紹影片|Intro film
教學|Tutorial
學習|Learn
補牌解析|Fill analysis
影片|Film
解析|Analysis
三分鐘看完墨池能做什麼|What Mochi can do, in three minutes
看影片學放牌、抽牌、付印|Watch how to pin, draw and print
跟著畫面，一步一步動手做|Try it here, one step at a time
一張圖是怎麼抽出來的|How cards become a picture
看 AI 怎麼選牌、多常抽到|How AI picks cards, and how often
分享作品、問用法，也有 GitHub|Share prints, get help, or see GitHub
Discord 設定|Discord settings
印好的圖自動傳到頻道|Send finished prints to a channel
補牌解析：一步步看 AI 怎麼選牌，也能比較「避開重複」關和開|Fill analysis: see how Smart Fill picks each card, and compare Avoid repeats off and on
貼上圖片|Paste image
最近搜尋|Recent searches
清除紀錄|Clear history
清除搜尋|Clear search
找牌：紅髮、red hair…|Find cards: red hair, kimono…
已復原卡牌順序|Restored the previous card order
文字模式|Text view
標籤模式|Tag view
調整份量|Adjust weight
拖曳改變已選詞順序|Drag to reorder selected tags
試試其他關鍵字|Try another search term
在目前篩選條件下找不到這張牌|This card is hidden by your filters
Enter 開啟首張，↓ 移到牌面|Enter opens first · ↓ moves to cards
導覽|Tour
字盒|Card library
合成池|Pinned cards
卡池|Card layers
成品|Results
作品|Saved
日誌|History
模型|Models
全部|All
找牌|Search cards
找作品|Search gallery
搜尋字盒|Search card library
搜尋：紅髮、red hair…（按 / 跳到這裡）|Search red hair, smile… (press /)
搜尋：紅髮、red hair…|Search red hair, smile…
搜尋：紅髮、kimono…（按 / 跳到這裡）|Search red hair, kimono… (press /)
找牌：紅髮、kimono…（按 /）|Search red hair, kimono… (press /)
找牌：紅髮、kimono…|Red hair, kimono…
找作品：牌名、提示詞…|Search cards or prompts…
找印過的：牌名、提示詞、底模、LoRA…|Search cards, prompts, models, LoRA…
找模型：底模、LoRA 的名字…|Search models or LoRA…
花色|Category
小分類|Subcategory
尺度分級|Content rating
分級|Rating
尺度|Content level
全年齡|General
敏感|Sensitive
情色|NSFW
色情|Explicit
時代|Era
不限時代|Any era
現代|Modern
古中國|Ancient China
古希臘|Ancient Greece
中世紀|Medieval
江戶|Edo
維多利亞|Victorian
沒標時代|Unspecified era
不分|None
髮色|Hair color
人數|Cast
人物|Cast
長相|Appearance
服裝|Clothing
姿勢|Pose
場景|Scene
風格|Style
畫質|Quality
罩色|Style
底色|Scene
活動|Activity
誘惑|Suggestive
走光|Exposure
性愛|Sexual
情境|Context
規則|Rules
尺寸|Size
種子|Seed
生圖種子|Generation seed
底模|Checkpoint
取樣|Sampling
時間|Time
從|Source
結果|Result
耗時|Duration
預設|Default
沒有|None
提示詞|Prompt
正向|Positive
負向|Negative
強度|Strength
份量|Weight
快速|Fast
深度|Detailed
倍率|Scale
隨機|Random
固定|Fixed
方|Square
直|Portrait
橫|Landscape
方 1024²|Square 1024²
直 832×1216|Portrait 832×1216
橫 1216×832|Landscape 1216×832
直 896×1152|Portrait 896×1152
直 768×1344|Portrait 768×1344
橫 1344×768|Landscape 1344×768
直 1024×1344|Portrait 1024×1344
直 960×1280|Portrait 960×1280
直 896×1344|Portrait 896×1344
直 1024×1536|Portrait 1024×1536
橫 1152×896|Landscape 1152×896
1:1・頭像、方形插畫|1:1 · Avatars, square illustrations
7:9・接近方的直圖：胸像、半身|7:9 · Near-square portrait: bust, half-body
⭐ 推薦・16:21・通用人物、半身、全身|⭐ Recommended · 16:21 · General characters, half-body, full-body
3:4・人物插畫、半身|3:4 · Character illustrations, half-body
13:19・單人角色、節省 VRAM|13:19 · Single character, saves VRAM
⭐ 推薦・2:3・全身立繪、角色設計|⭐ Recommended · 2:3 · Full-body standing art, character design
2:3・修長構圖、全身人物|2:3 · Tall compositions, full-body figures
4:7・細長直圖：全身站姿、手機桌布|4:7 · Very tall portrait: full-body standing poses, phone wallpapers
9:7・橫向人物、雙人|9:7 · Landscape figures, two characters
19:13・場景、多人構圖|19:13 · Scenes, multi-character compositions
7:4・寬幅場景、風景|7:4 · Wide scenes, landscapes
聲音：開|Sound on
聲音：開（點一下關掉）|Sound on · Click to mute
聲音：關（點一下打開）|Sound off · Click to enable
Comfy 已連|Comfy connected
Comfy 未連|Comfy offline
連不到主機|Server offline
主機|Server
讀取中…|Loading…
載入中…|Loading…
翻譯中…|Translating…
關閉|Close
完成|Done
取消|Cancel
停|Stop
知道了|Got it
復原|Undo
重做|Redo
重做（Ctrl Shift Z）|Redo (Ctrl Shift Z)
撤回|Undo
換回|Restore
這張牌不能用|This card can't be used
抽出來的結果含禁用的字，已停止|The draw contained a blocked word, so it was stopped
刪除|Delete
清空|Clear
清版|Clear layers
貼上|Paste
牌組|Decks
讀不到作品冊：伺服器沒開，或連不到主機。作品都還在伺服器上。|Can’t load the gallery: the server isn’t running or can’t be reached. Your works are still on the server.
重試|Retry
讀不到伺服器上的使用次數：伺服器沒開，或連不到主機|Can’t load usage counts from the server: it isn’t running or can’t be reached
讀不到使用紀錄|Can’t load usage history
伺服器沒開，或連不到主機。紀錄都還在伺服器上，連上之後就會出來。|The server isn’t running or can’t be reached. The history is still on the server and will show once connected.
連不到主機，網路回來就接著印|Can’t reach the host; printing resumes when the network is back
連線沒有回應，重新接上…|The connection stopped responding; reconnecting…
連不到主機，停下來了|Can’t reach the host; stopped
伺服器的存檔壞了|A save file on the server is corrupted
這一頁開不起來|This page could not open
網路斷了，或伺服器沒開。網路回來（或開好伺服器）之後按重試。|The network dropped or the server is not running. Retry once it is back.
多半是這台瀏覽器裡墨池的本機存檔讀不懂（舊版留下的、或被別的程式改過）。先按重試；還是不行就重設本機存檔。|Mochi’s saved data in this browser is probably unreadable (left by an old version or changed by another program). Retry first; if it still fails, reset the saved data.
重設本機存檔|Reset saved data
清掉這台瀏覽器裡墨池的本機存檔（成品牆、規則、篩選、偏好卡牌）？伺服器上的牌組、作品冊、使用次數不會動。|Clear Mochi’s saved data in this browser (results, rules, filters, favorite cards)? Decks, gallery and usage on the server stay.
詳細|Details
牌的使用次數|card usage counts
牌|Cards
牌友|Card collector
偏好卡牌|Favorite cards
偏好卡牌的群組|Favorite card groups
廢字簍|Blocked cards
卡盒|Card box
狀態|Status
池中|Pinned
封鎖|Blocked
在廢字簍|Blocked
盒中|In box
你選的|Pinned
你放的|Pinned
你放的牌|Your pinned cards
你選的牌|Your pinned cards
你親手放|Manually pinned
引擎補的|Engine additions
引擎抽的|Drawn by the engine
抽到的|Drawn
附帶|Included
補位|Fallback
必抽|Required
組合|Preset
沒進圖|Not used
相剋|Conflict
相配|Related
呼應|Related
同一格|Shared slot
一張圖只留一個|One per image
只在有女性時|Requires a woman
只在有男性時|Requires a man
分級擋掉|Hidden by rating
在合成池裡：每張圖都會有|Pinned · Included in every image
在廢字簍裡：不會抽到|Blocked · Never drawn
放了人物的牌：「沒有人物」拿下來了|Character cards added; no humans was removed.
合成池還是空的|No pinned cards yet
卡池還是空的|No pinned cards yet
版還是空的|No cards in the layers yet
按上面的「挑牌」選牌放進來|Open Browse cards to choose your first card.
點字盒的牌放進來|Click a library card to pin it here.
把字拖進來|Drop a card here
放進來的字，每一張圖都一定有；其他格子引擎補。|Pinned cards appear in every image. The engine fills the other slots.
放進來的字，每一張圖都一定有。現在每段抽幾個都是 0：引擎不另外補牌，要它補就到「更多規則」把那一段調上去。|Pinned cards appear in every image. Every section count is 0, so the engine adds nothing else. To let it fill a section, raise that count under More rules.
長按一張牌放開，可以看它的詳情。|Press and hold a card to see its details.
點開看詳情；滾輪或 +／− 調份量|Click for details. Scroll or use + / − to change weight.
沒有符合的牌|No matching cards
沒有符合的牌。|No matching cards.
沒有符合的|No matches
這一格沒有字。|No cards in this category.
。其餘被花色、分類或搜尋篩掉|. Other cards are filtered by category or search.
挑牌|Browse cards
展開全部|Show all
收起字盒|Collapse library
Enter 放進第一張，↓ 走進字盒|Enter pins the first result; ↓ moves into the library.
Enter 放上第一張，↓ 走進字盒|Enter adds the first result; ↓ moves into the library.
畫面裡有誰|Characters
女|Women
男|Men
性別|Gender
系列|Series
規則的「人物」沒開男生，男角色都收起來了。|Men are off under People in the rules, so male characters are hidden.
規則的「人物」沒開女生，女角色都收起來了。|Women are off under People in the rules, so female characters are hidden.
不限|Any
隨機（每張一個時代）|Random · one era per image
不限制開著：所有牌都不受全年齡／敏感／情色／色情限制，右邊選的分級是圖本身標的分級，AI 補牌也會參考|No limit is on: every card is allowed regardless of rating; the rating picked on the right is how each image is labeled, and Smart fill follows it too
不限制：打開後所有牌都不受全年齡／敏感／情色／色情限制|No limit: allow every card regardless of General / Sensitive / NSFW / Explicit
不限制開著：所有牌都不受全年齡／敏感／色情限制，右邊選的分級是圖本身標的分級，AI 補牌也會參考|No limit is on: every card is allowed regardless of rating; the rating picked on the right is how each image is labeled, and Smart fill follows it too
不限制：打開後所有牌都不受全年齡／敏感／色情限制|No limit: allow every card regardless of General / Sensitive / Explicit
混合|Mixed
混合（不同時代一起出現）|Mixed · eras can combine
每張隨機|Random
篩選與排序|Filters and sorting
每段抽幾個|Cards per category
每段補幾張|Cards per category
引擎每段補幾張|Cards added per category
場景合理度|Scene consistency
抽職業|Include occupations
字盒只看這個時代|Filter library by era
更多規則：每段張數與選格、尺寸、場景、職業|More rules: categories, size, scene, occupations
更多規則：每段張數與選格、尺寸、場景、職業、角色|More rules: categories, size, scene, occupations, characters
抽角色|Draw characters
加入系列名|Add series name
只抽同系列|Same series only
抽的角色都跟釘的角色同一部作品；沒釘就先挑一部人數、性別湊得齊的|Drawn characters all come from the pinned character's series; with none pinned, one series that fits the cast is picked first
只替「人物」選中的性別抽角色，一張最多三個；手動釘的角色照留|Draw characters only for the selected gender, up to three per image; pinned characters stay
角色後面接作品名（例：yor briar, spy x family）；釘的角色也一樣|Add the series after each character (e.g. yor briar, spy x family); pinned characters too
角色|Characters
▸ 更多規則：每段張數與選格、尺寸、場景、職業|More rules: categories, size, scene, occupations
疊印台自己的規則，跟墨池分開。改了之後四張試印會立刻重抽。|Fuse Bed has its own rules. Changes redraw all four proofs immediately.
一次|Batch
無限抽|Continuous
同一個人|Same character
同一個人：一次 2 張以上才有作用|Same character requires a batch of at least 2 images.
ComfyUI 沒開：可以先只抽牌、挑牌，開了再生圖。|ComfyUI is not running: you can still draw and pick cards, and generate once it is up.
連不到主機（網路斷了？）：接上了再生圖。|Cannot reach the host (network down?): generate once it is back.
一次抽好幾張時，第 2 張起沿用第 1 張的長相：同一個角色換姿勢、換衣服|Reuse the first image's appearance throughout a batch, with new poses and outfits.
抽完一輪自動接著抽下一輪，一直到按「停」，或印到右邊設定的張數|Keep drawing new batches until you press Stop, or until the count set on the right is reached.
無限抽印到幾張停|Stop continuous generation after
無限抽印到這麼多張就停（一輪印完才停，不會切掉一半）|Continuous generation stops after this many images (the current batch always finishes)
不限張數|No limit
只抽牌|Draw only
抽並生圖|Draw & generate
只抽牌，不送 Comfy（P）|Draw cards without generating an image (P)
只抽牌（P）|Draw only (P)
抽並生圖（G）|Draw & generate (G)
無限抽・下一輪…|Continuous · Next batch…
池子是空的，全靠抽|No pinned cards · All cards are random
這一輪抽牌失敗，請再試一次|This draw failed. Try again.
這一輪抽牌失敗，無限抽先停下了。請再試一次|This draw failed, so Continuous stopped. Try again.
這一輪抽不出東西：合成池的字可能互相卡住，換一兩張試試|No combination found. Try replacing one or two pinned cards.
這一輪抽不出東西，無限抽先停下：合成池的字可能互相卡住，換一兩張試試|No combination found, so Continuous stopped. Try replacing one or two pinned cards.
固定種子下抽不出新的組合，無限抽先停下：換幾張牌，或把種子改回隨機|Continuous stopped: with a fixed seed, no new combination came up. Swap a few cards or switch the seed back to random.
這幾張跟印過的一模一樣（固定種子），沒有再送：換幾張牌，或把種子改回隨機|Not sent: identical to images already printed with this fixed seed. Swap a few cards or switch the seed back to random.
全部展開|Expand all
全部收起|Collapse all
每排自動|Auto per row
每排幾張|Images per row
每排幾張：圖小一點一次看得多，大一點看得清楚|Images per row: smaller shows more at once, larger shows more detail
展開／收起這張用到的牌|Expand or collapse the cards used in this image
每張圖用了哪些牌收在「牌 · N」裡：你放進池子的，和引擎抽到的。|Open Cards to see your pins and the engine's additions for each image.
還沒有成品|Your first image starts here
放幾個字進合成池，就能抽牌並生圖。|Pin a few cards, then draw and generate an image.
這張沒有放字，全部是抽的|All cards in this image were drawn randomly.
只抽了牌，還沒送去印|Cards drawn · Ready to generate
排隊等印|Queued
排隊等 ComfyUI|Waiting for ComfyUI
印製中|Generating
印製中…|Generating…
印好|Generated
印好了|Generated
抽好了|Drawn
印好了，後來撤下|Generated, then discarded
印壞|Failed
印壞了|Generation failed
有一張印壞了|One image failed to generate
取消了|Canceled
上次中斷了|Previous generation interrupted
送去印這張|Generate this image
再印一次|Generate again
重試這張|Retry this one
再印這張|Generate this one again
照這手牌送去印|Send this hand to generate
在這一格重印，不會另外多一張|Regenerates in this slot; no extra image is added
同種子重印|Regenerate with same seed
同樣的 POS、同一顆種子再送一次|Generate again with the same prompt and seed
照原樣再印|Regenerate original
這張還沒有圖。|No image generated yet.
原圖|Original
原圖不在了|Original missing
原檔不在了|Original file missing
ComfyUI 的輸出資料夾裡找不到這張，可能被刪掉了。|This file is missing from the ComfyUI output folder. It may have been deleted.
全部撤下|Discard all
撤下|Discard
撤下的|Discarded
撤下了一張|Image discarded
停下了|Stopped
停下了，無限抽也關了|Stopped; continuous generation is off too
瀏覽器存不了資料（滿了或被擋），剛才的變更重新整理就會不見。要留的牌先存成牌組。別清網站資料，廢字簍和規則會一起不見。|Your browser can't save (storage is full or blocked), so recent changes will be lost on refresh. Save cards you want to keep as a deck. Don't clear site data: that also erases blocked cards and rules.
連不到伺服器：可以先存檔（用拼貼卡面），或等一下再按「重烤」|Can't reach the server: save now (with the collage face), or press Bake again in a moment
連不到伺服器，等一下再問…|Can't reach the server, retrying shortly…
收掉了一張取消的|Cleared a cancelled image
跳過這張|Skip this image
跳過正在畫的那張，後面的照印|Skip the image being drawn; the rest keep going
跳過了一張|Image skipped
另一個墨池分頁在印這張，到那邊跳過|Another Mochi tab is generating this image. Skip it there.
另一個墨池分頁在印這張，到那邊撤下|Another Mochi tab is printing this one. Remove it from that tab.
這張正在 Hires，先在圖上按「停」|This image is being upscaled. Press Stop on the image first.
這張正在 Hires：按「停」或 Esc 可以停|Upscaling · Press Stop or Esc to cancel.
換回原圖了|Original restored
複製 POS|Copy prompt
POS 複製好了|Prompt copied
複製不了，請點圖打開後手動選取|Copy failed. Open the image and select the prompt manually.
已複製|Copied
已複製 ✓|Copied ✓
複製了|Copied
複製|Copy
開原圖|Open original
收藏|Save
★ 收藏|★ Saved
★ 收藏的|★ Saved
★ 已收藏|★ Saved
☆ 收藏|☆ Save
★ 收藏過|★ Previously saved
★ 收進作品冊了|★ Saved to gallery
收藏中…|Saving…
這張已經在作品冊裡|This image is already saved.
這張已經在作品冊裡了|This image is already saved.
已經在作品冊裡（點一下打開）|Saved · Click to open
收進作品冊：存一份圖，ComfyUI 那邊的原圖刪了也還在|Save a copy in Gallery, independent of the original ComfyUI file
收進作品冊了|Saved to gallery
打開作品冊|Open gallery
去墨池|Open Ink Pool
去墨池抽幾張|Draw in Ink Pool
看合成池|View pinned cards
帶去墨池合成池|Send to Ink Pool
牌帶回墨池|Send cards to Ink Pool
你選的牌帶回墨池|Send pinned cards to Ink Pool
全部的牌帶回墨池|Send all cards to Ink Pool
帶過去了…|Opening Ink Pool…
從偏好卡牌拿掉|Remove from favorites
加入偏好卡牌|Add to favorites
加進偏好卡牌|Add to favorites
從廢字簍撿回來|Unblock card
丟進廢字簍（不再抽到）|Block card · Never draw it
拿出合成池|Unpin card
放進合成池|Pin card
點一下放進卡池|Add to layers
貼上的提示詞|Pasted prompt
多到少|Most used
少到多|Least used
出好圖|Most saved
常撤下|Most discarded
新到舊|Newest
舊到新|Oldest
含禁用|Include blocked
加入|Added
沒有日期|No date
禁用|Blocked
未滿 18 歲|Under 18
學生|Student
外觀像兒童|Looks underage
真人／VTuber|Real person / VTuber
非人形|Not a person
年齡查不到或沒把握|Age unknown
打開「含禁用」才看得到。|Turn on Include blocked to see them.
排序|Sort
只看用過的|Used only
日誌裡印好|Generated in history
共|Total
未使用|Unused
還沒用過|Never used
用過|Used
剛剛|Just now
名次|Rank
還沒上榜|Unranked
最近一次|Last used
最近|Recent
戰績|Performance
張圖用過它|images used this card
還沒進過任何一張圖|Not used in any image yet
讀取使用次數…|Loading usage…
伺服器還沒回，讀到就會自己出現。|The server hasn't answered yet. This fills in on its own.
讀不到出圖日誌|Generation history unavailable
這一區還排不出來|Not enough history to rank cards
出圖日誌還是空的|No generation history yet
還沒有使用紀錄|No usage history yet
還沒有使用紀錄。|No usage history yet.
去墨池抽幾張、或在疊印台付印一張，用到的牌就會記在這裡。|Draw in Ink Pool or generate in Fuse Bed to start tracking cards.
換個花色、清掉搜尋，或關掉「只看用過的」。|Try another category, clear search, or turn off Used only.
從現在起，墨池、疊印台印好的每一張都會記下來；收藏喜歡的、撤下不要的，這裡就排得出哪些牌常出好圖。|New generations are tracked here. Save images you like and discard others to rank your cards.
從現在起，墨池、疊印台每印好（或印壞）一張都會記在這裡，沒收藏的也查得到。|All new generations, including failures and unsaved images, appear here.
讀不到日誌：伺服器沒開、或還是舊版（重開一次伺服器）。|History unavailable. Start or restart the server.
讀不到統計：伺服器沒開、或還是舊版（重開一次伺服器）。|Statistics unavailable. Start or restart the server.
伺服器沒開、或還是舊版（重開一次伺服器）。|Start or restart the server.
日誌還是空的。|No generation history yet.
讀取日誌…|Loading history…
讀取統計…|Loading statistics…
還沒有成績。|No model statistics yet.
從現在起印的每一張都會記下用了哪個底模、哪些 LoRA；收藏喜歡的、撤下不要的，這裡就看得出哪個模型最合你。|New images track their checkpoint and LoRA. Save or discard results to compare model performance.
讀不到作品冊：伺服器沒開，或連不到主機|Gallery unavailable. Check that the server is running and reachable.
讀不到作品冊。|Gallery unavailable.
代表作在這一級分級看不到|Hidden at this rating
還沒有印好的|No generated images yet
平均畫|Avg. time
常配的牌|Frequently used cards
分輯|Group by
這一級分級看不到任何作品|No saved images visible at this rating
沒有圖|No image
這件作品不在作品冊裡了|This image was removed from the gallery.
收藏於|Saved on
從作品冊拿掉|Remove from gallery
再按一次：圖也刪掉|Press again: deletes image
日誌裡還沒有用它印好的圖|No generated images with this card in history yet.
還沒有用到它的成品。從現在起印的每一張都會記下來，這裡就看得到。|No images with this card yet. New generations will appear here.
用它做過的圖|Images using this card
再多看一些|Load more
撤下過|Previously discarded
按牌右下角的「＋」，把想用的牌放進來，再一起放進墨池。|Use + on a card to add it here, then send the whole box to Ink Pool.
全部放進墨池合成池|Send all to Ink Pool
重新排序|Re-sort
原圖 ↔ Hires|Original ↔ Hires
分隔線：左邊原圖、右邊 Hires|Comparison divider · Original on left, Hires on right
在「符合視窗」和「1:1 實際像素」之間切換（雙擊圖也可以）|Switch between fit and actual pixels · Double-click the image
拖分隔線比較・雙指縮放・拖曳移動・點兩下 1:1|Drag to compare · Pinch to zoom · Drag to pan · Double-tap for 1:1
拖分隔線比較・滾輪放大・拖曳移動・雙擊 1:1|Drag to compare · Scroll to zoom · Drag to pan · Double-click for 1:1
關閉對比（Esc）|Close comparison (Esc)
讀取牌組…|Loading decks…
幫這組牌取個名字|Name this deck
牌組名字|Deck name
更新同名牌組|Update existing deck
存成牌組|Save deck
貼上提示詞變成牌…|Paste prompt as cards…
套用|Apply
更新了 ✓|Updated ✓
存好了 ✓|Saved ✓
讀不到牌組：伺服器沒開，或連不到主機。|Decks unavailable. Check that the server is running and reachable.
還沒有牌組。把常用的一組牌存起來，下次在墨池、疊印台一點就放回來。|Save your favorite combination as a deck to reuse it in Ink Pool or Fuse Bed.
試印|Proofs
試印 A～D|Proofs A–D
付印|Generate
付 印|Generate
預覽|Preview
還沒付印|Ready to generate
換一批|Redraw
同一批種子，每疊一張就重抽一次。|Same seeds. A fresh combination with every card.
同一批種子，每疊一張牌就重跑|Same seeds. Updated with each card.
晾紙繩|Recent images
晾紙|Recent images
付印的作品會夾在這條繩上。點一張可以回到它的版。|Generated images appear here. Click one to restore its layers.
引擎在選中的試印補的，點一下可以收下|Engine additions in this proof · Click to pin
牌角四點：四張試印有沒有收到它|Four corner dots show which proofs use this card.
換一批種子（R）|Redraw with new seeds (R)
回到卡池|Back to layers
往下到字盒挑牌|Scroll to card library
規則（尺寸、人物、時代、尺度、每段補幾張）|Rules: size, cast, era, content level and card counts
字盒裡的牌：點一下放進卡池，再點一下拿下來|Library cards · Click to add or remove
字盒裡的牌：點一下放進合成池，拖進廢字簍封鎖|Library cards · Click to pin, drag to blocked cards to exclude
偏好卡牌：常用的牌收在視窗底部，點一下就放上版|Favorite cards wait in the tray. Click one to add it to layers.
偏好卡牌：常用的牌收在視窗底部，點一下就放進合成池|Favorite cards wait in the tray. Click one to pin it.
把卡池存成牌組，或套用存過的牌組|Save or load a deck of cards
把合成池存成牌組，或套用存過的牌組|Save or load a deck of pinned cards
合成池：放進來的字每張圖都一定有|Pinned cards · Included in every image
抽牌（浮動）|Draw controls
一張牌一層墨：照花色疊進卡池，看引擎補了什麼再付印|Layer cards by category, inspect engine additions, then generate an image
放幾張牌進合成池：引擎補齊其餘的牌，抽一張就生圖|Pin a few cards in the Ink Pool; the engine fills in the rest and generates an image
每張牌用過幾次：多到少、少到多，點開看它的來歷|Explore card usage and performance
收藏的成品：大圖、用了哪些牌、帶回墨池再印|Saved images, their cards and reusable recipes
三分鐘的介紹影片（畫面、配樂即時產生）· Intro film|Three-minute intro film with live visuals and music
墨池與疊印台的使用教學影片 · How-to film|Learn Ink Pool and Fuse Bed
作品冊分頁|Gallery tabs
篩選日誌|Filter history
分輯：依什麼把作品分段|Group saved images
還沒有收藏的作品。|No saved images yet.
在墨池的成品、疊印台的作品上按「☆ 收藏」，就會收進這裡；圖另存一份，ComfyUI 那邊的原圖刪了也還在。|Press ☆ Save on any generated image. Gallery keeps its own copy, even if you delete the original ComfyUI file.
作品冊：點一張看大圖和用了哪些牌|Gallery · Click an image to see its cards
出圖日誌：印過的每一張，點一張看配方|Generation history · Click a row to see the recipe
模型成績單：每個底模、LoRA 印了幾張、收藏幾成|Model statistics · Image counts and save rates
在墨池抽牌、或在疊印台付印，用到的牌會記在這裡，越用越往前排。|Draw in Ink Pool or generate in Fuse Bed to track which cards you use most.
卡冊：點一張牌看它用過幾次|Card Book · Click a card for usage details
排字匣的卡牌版：把字拖進合成池，引擎抽牌補齊，每張圖底下攤開用了哪些牌。|Compose prompts with illustrated cards. Pin your choices, let the engine fill the rest, and see every card used in your images.
墨池的疊印台：牌照花色疊進六列卡池，引擎補的牌以影子排在旁邊；挑好一張試印再付印。|Layer illustrated cards across six categories, explore four proofs, and generate your favorite combination.
墨池的卡冊：每張牌進過幾張圖，多到少、少到多排開，點一張看它的來歷。|Explore the usage and performance of every card in your library.
墨池的作品冊：收藏的成品一張張攤開，點一張看大圖、用了哪些牌，把那組牌帶回墨池再印。|Browse saved images, inspect their cards, and reuse recipes in Ink Pool.
貼上一段提示詞，詞庫有的變成牌（電腦上也可以在空白處直接按 Ctrl+V）|Paste a prompt to find matching cards · Ctrl+V on the workbench also works
讀不到詞庫。請用 start.bat 開，而不是直接點 HTML。|Could not load the card library. Launch start.bat to start the server.
連不到主機，網路回來就接回這張|Can’t reach the host; this image reconnects when the network is back
連不到主機，網路回來就接著印…|Disconnected. Generation will resume when the connection returns…
網路回來了，接著印|Reconnected · Resuming generation
連線中途斷了|Connection interrupted
連線斷了，重新接上…|Disconnected · Reconnecting…
連線斷了，重試幾次都接不回去|Could not reconnect after several attempts.
連續失敗三張，停下來了|Stopped after three consecutive failures.
連續失敗三張，停下來了：|Stopped after three consecutive failures:
等前面的印完|Waiting for earlier images
連不到主機：網路斷了，或伺服器沒開|Server unreachable. Check your connection and the server.
接回剛才那張…|Resuming the previous image…
伺服器重開過：ComfyUI 還在畫這張，等它畫完…|Server restarted · ComfyUI is still drawing this one, waiting…
伺服器重開過，問 ComfyUI 這張怎麼了…|Server restarted · Checking with ComfyUI…
伺服器重開過，連不上它，等一下再問…|Server restarted but unreachable · Retrying shortly…
新的網址還沒存：先按「存頻道」再測試|New webhook not saved yet · Save the channel before testing
排隊中|Queued
預覽中|Previewing
Comfy 報錯|ComfyUI error
Hires 中|Upscaling
修臉中|Fixing faces
去看|View
收起偏好卡牌|Collapse favorites
打開偏好卡牌|Open favorites
＋ 挑牌|+ Browse cards
挑好了（Esc）|Done (Esc)
點字盒裡的牌加進來，再點一次拿掉|Click a library card to add it; click again to remove.
偏好卡牌都在卡池裡了，從卡池拿下來就回到這裡。|All favorites are pinned. Remove a card from the layers to return it here.
把字盒的牌拖到這裡，或按「＋ 挑牌」。|Drag cards here or press + Browse cards.
放大並重畫細節（快速／深度）|Upscale and refine details · Fast or Detailed
在原圖上放大，再重畫一次細節。快，構圖不動。|Upscale the original and refine details. Fast, with the composition preserved.
在 latent 裡放大，再重畫一次細節。快，構圖不動。|Upscale in latent space and refine details while preserving the composition.
先用放大模型補細節，再輕輕重畫。慢一些，線條最乾淨。|Use an upscaling model, then gently refine. Slower, with cleaner lines.
先用放大模型補細節，再輕輕重畫。線條最乾淨。|Upscale with a model, then gently refine for cleaner lines.
倍率少一格|Decrease scale
倍率多一格|Increase scale
開始 Hires|Start upscale
Hires 方式|Upscale method
Hires：放大並重畫細節|Hires · Upscale and refine
修臉|Face fix
修臉：只重畫臉|Face fix · Redraw faces only
開始修臉|Fix faces
再修一次|Fix again
拿掉修臉|Remove face fix
拿掉修臉了|Face fix removed
偏好角色|Favorite characters
只抽偏好角色|Only favorite characters
我的偏好|My favorites
加角色|Add characters
找角色或作品（例：芙莉蓮、one piece）|Find a character or series (e.g. frieren, one piece)
找角色或作品|Find a character or series
上一頁|Previous page
下一頁|Next page
還沒有偏好角色。|No favorite characters yet.
去挑角色|Pick characters
字盒裡沒有角色牌。|There are no character cards in the library.
子分類|Subcategories
到加角色找|Look in Add characters
這一格還沒有偏好角色。|No favorites in this category yet.
這一格沒有角色。|No characters in this category.
先挑幾個偏好角色|Pick a few favorite characters first
「抽角色」也一起打開了|Draw characters was turned on too
改成每張抽 1 個|Draw 1 per image
抽角色時只從你的偏好角色裡抽；名單裡沒有那個性別的角色，那個人就照舊是一般人物|Draw characters only from your favorites. If the list has no character of that gender, that person stays an ordinary character
偏好角色：挑幾個常用的角色，打開「只抽偏好角色」就只從這裡面抽|Favorite characters: pick the ones you use often, then turn on Only favorite characters to draw from them alone
加入偏好角色|Add to favorite characters
從偏好角色拿掉|Remove from favorite characters
從原圖重修|Redo from original
在這張上再修|Fix this one again
退回上一層|Undo last fix
疊越多層，臉越容易糊、越不像原本的人。|The more fixes you stack, the softer the face gets and the less it looks like the original.
從原圖重修：換一個版本；在這張上再修：這次的方向對、只是不夠。|Redo from original for a different version; fix this one again when the result is right but not strong enough.
修過臉|Faces fixed
正在問 ComfyUI 有沒有 FaceDetailer…|Checking ComfyUI for FaceDetailer…
找到臉，只把臉放大重畫再貼回去，其他地方不動。全身、多人、臉小的圖最有感。|Finds each face, redraws it larger and pastes it back. Nothing else changes. Works best on full-body shots, groups and small faces.
會在 Hires 之後的大圖上修。|Runs on the upscaled image.
這張已經修過臉。|Faces in this image are already fixed.
ComfyUI 現在做不了修臉|ComfyUI cannot fix faces right now
修臉做不了|Face fix is unavailable
原圖已經不在 ComfyUI 的 output 了：收不進作品冊|The original is no longer in ComfyUI's output folder, so it cannot be saved to the Gallery
這張的原圖已經不在 ComfyUI 的 output 了（只留最近的圖）：沒辦法從它做 Hires、修臉|The original of this image is no longer in ComfyUI's output folder (only recent images are kept), so it cannot be upscaled or face-fixed
沒找到臉（背對鏡頭、側臉太偏或臉太小）：這張沒有修|No face found (facing away, too far in profile or too small). Nothing was changed.
這張圖在 ComfyUI 的輸出資料夾裡已經換成別張了（檔名被重用）|This image has been replaced in ComfyUI's output folder (the file name was reused).
找到臉、只重畫臉（FaceDetailer）|Find faces and redraw only them (FaceDetailer)
修好臉了：不滿意可以再修一次，或拿掉修臉|Faces fixed. Not happy? Fix again or remove the face fix.
這張正在修臉，先在圖上按「停」|Faces are being fixed. Press Stop on the image first.
這張正在修臉：按「停」或 Esc 可以停|Fixing faces · Press Stop or Esc to cancel.
修臉 排隊中…|Face fix queued…
連不到 ComfyUI|Cannot reach ComfyUI
Impact Pack 的 FaceDetailer 節點|the FaceDetailer node (Impact Pack)
Impact Subpack 的臉部偵測節點|the face detector node (Impact Subpack)
臉部偵測模型 face_yolov8m.pt|the face detection model face_yolov8m.pt
修臉（FaceDetailer）|Face fix (FaceDetailer)
選用：成品下多一顆「修臉」，只重畫臉。要裝 Impact Pack 節點、臉部偵測模型和 SAM（約 425 MB），裝完要重開 ComfyUI|Optional: adds a Face fix button under each image that redraws only faces. Installs the Impact Pack nodes, a face detection model and SAM (about 425 MB). Restart ComfyUI afterwards.
選用：修臉加上 SAM，只重畫臉的形狀，瀏海、髮飾、耳環不會跟著變（約 375 MB）|Optional: add SAM to Face fix so only the face shape is redrawn and bangs, hair ornaments and earrings stay as they are (about 375 MB).
安裝節點、下載臉部偵測模型和 SAM（約 425 MB）|Installing the nodes and downloading the face detection model and SAM (about 425 MB)
停了：下次啟動會再問|Stopped. You will be asked again next launch.
不再問（刪掉 .no-face-fetch 就會再問）|Will not ask again (delete .no-face-fetch to be asked)
節點在資料夾裡，ComfyUI 卻沒載入：重開 ComfyUI；還是不行，看 ComfyUI 啟動時 Impact Pack 的錯誤訊息|The nodes are installed but ComfyUI has not loaded them. Restart ComfyUI; if that does not help, check Impact Pack's errors in the ComfyUI startup log.
圖片解析（WD14 Tagger）|Image parsing (WD14 Tagger)
選用：解析池（丟一張圖、認出畫面裡的字變成牌）。要裝 WD14 Tagger 節點和 wd-vit-tagger-v3 模型（約 380 MB），裝完要重開 ComfyUI|Optional: the Parse room (drop in an image, turn the tags it recognizes into cards). Installs the WD14 Tagger node and the wd-vit-tagger-v3 model (about 380 MB). Restart ComfyUI afterwards.
選用：解析池要的 WD14 模型 wd-vit-tagger-v3（約 380 MB）。不先下載的話，第一次解析時 ComfyUI 會自己抓，要等好幾分鐘|Optional: the WD14 model wd-vit-tagger-v3 for the Parse room (about 380 MB). Without it, ComfyUI downloads it during your first parse, which takes several minutes.
安裝節點、下載 WD14 模型（約 380 MB）|Installing the node and downloading the WD14 model (about 380 MB)
不再問（刪掉 .no-tagger-fetch 就會再問）|Will not ask again (delete .no-tagger-fetch to be asked)
節點在資料夾裡，ComfyUI 卻沒載入：重開 ComfyUI；還是不行，看 ComfyUI 啟動時 WD14 Tagger 的錯誤訊息|The node is installed but ComfyUI has not loaded it. Restart ComfyUI; if that does not help, check WD14 Tagger's errors in the ComfyUI startup log.
這張已經太大，不能再放大。|This image is already at the maximum size.
還原原圖|Restore original
原圖不在了（ComfyUI 那邊刪掉了）|Original missing from ComfyUI
這張沒印成|This generation failed
今天|Today
昨天|Yesterday
印壞的|Failed
再往前翻|Load earlier
收集進度|Collection progress
成就|Achievements
成就牆|Achievements
看成就|View achievements
銅|Bronze
銀|Silver
金|Gold
白金|Platinum
一門到底|Category master
花色大全|Full spectrum
老朋友|Old favorite
親手挑|Hand picked
印刷工|Printmaker
收藏家|Collector
好眼光|Good eye
印好 40 張以上，收藏率到兩成五|Generate 40+ images with a save rate of at least 25%.
天天印|Daily practice
一日百張|Century day
夜貓|Night owl
達成|Complete
要出圖日誌（重開一次伺服器）|Requires generation history · Restart the server
全部撿回來|Unblock all
點左邊字盒的牌就丟進來，再點一次撿回去。這裡的字不會被抽到。|Click library cards to block them. Click again to unblock. Blocked cards are never drawn.
還是空的。點字盒裡不想看到的牌，或把牌拖進來。|No blocked cards. Click or drag library cards here to exclude them.
點一下撿回去|Click to unblock
會變成牌|Matching cards
詞庫沒有（略過）|Unknown tags · Skipped
畫質、評分詞（引擎自己會加）|Quality and score tags · Added by the engine
LoRA（不是牌，請到「選 LoRA」選）|LoRA · Choose these in the LoRA panel
不是牌（引擎自己處理）|Other tags · Managed by the engine
不收（禁用的字）|Blocked tags
一張牌都對不上。|No matching cards found.
貼上提示詞變成牌|Paste prompt as cards
換成這些牌|Replace with these cards
貼上一段提示詞：1girl, (black_hair:1.2), school uniform, classroom…|Paste a prompt: 1girl, (black_hair:1.2), school uniform, classroom…
工作流|Workflow
工作流：內建|Workflow: Built-in
匯入 API JSON…|Import API JSON…
拖進來或點這裡選檔|Drop a file here or click to browse
ComfyUI 網址|ComfyUI URL
存位址|Save URL
內建|Built-in
內建的 Illustrious 流程|Built-in Illustrious workflow
匯入的 API workflow|Imported API workflow
取樣參數|Sampling parameters
全部恢復預設|Reset all defaults
生圖參數|Generation settings
配合底模|Match checkpoint
其他|Other
沒標示|Unlabeled
資料夾|Folder
最新加入|Newest
最常用|Most used
最近用過|Recently used
看全部 LoRA|Show all LoRA
依底模篩選|Filter by base model
LoRA 排序|Sort LoRA
採樣器|Sampler
排程|Scheduler
生圖的 Steps、CFG、採樣器在「底模」視窗裡，每種底模各一套。改過的會描一道底線；清空欄位或改回預設值就回到預設。|Generation steps, CFG and sampler live in the Model window, one set per model family. Changed values are underlined. Clear a field or enter its default to reset it.
目前用的是自己的工作流：生圖照它圖裡的 steps／CFG。Hires、修臉一律用這裡的。|Your imported workflow controls generation steps and CFG. Hires and face fix always use these settings.
目前用的是自己的工作流：生圖照它圖裡的 steps／CFG。Hires 一律用這裡的。|Your imported workflow controls generation steps and CFG. Hires always uses these settings.
取樣參數都回到預設了。|Sampling parameters reset to defaults.
改過的會描一道底線；清空欄位或改回預設值就回到預設。|Changed values are underlined. Clear a field or enter its default to reset it.
修臉細節（偵測框、臉形遮罩）|Face fix details (detection box, face mask)
成品上按「修臉」時用。沒把握就用預設；有臉沒被修到，先試著調低偵測門檻；臉修得糊，試著調低裁切倍數。|Used when you press “Fix faces” on an image. When in doubt, keep the defaults. If a face was missed, try a lower detection threshold; if fixed faces look soft, try a lower crop factor.
偵測門檻|Detection threshold
偵測框外擴|Box dilation
裁切倍數|Crop factor
忽略小臉|Skip tiny faces
臉形遮罩外擴|Mask dilation
臉形遮罩門檻|Mask threshold
臉部偵測的信心分數要超過多少才算臉。調低：小臉、側臉、半遮的臉比較抓得到，但也比較容易把不是臉的地方當成臉；調高相反。|How confident the face detector must be before something counts as a face. Lower it to catch small, side-on or partly hidden faces, at the risk of treating other things as faces; raise it for the opposite.
偵測到的臉框往外擴幾個像素再處理。太小可能切到下巴、髮際；太大會連周圍一起算進去。|How many pixels to grow each detected face box. Too small can cut off the chin or hairline; too large pulls in the surroundings.
拿臉框幾倍大的範圍去重畫。倍數越小，臉放得越大、細節越多（裁切最大 1024 像素：3 倍時臉只放到約 340 像素，1.6 倍約 640）；太小則周圍參考少，膚色、光線可能接不上。|How large an area around the face box to redraw. A smaller factor enlarges the face more and adds detail (the crop is capped at 1024 px, so at 3× the face only reaches about 340 px and at 1.6× about 640); too small leaves little context, so skin tone and lighting may not blend.
比這個還小（像素）的臉不修，多半是背景人物或圖案。|Faces smaller than this (in pixels) are skipped; they are usually background figures or patterns.
SAM 切出臉的形狀之後再往外擴幾個像素。太小眼角、臉的邊緣可能漏修；太大會連瀏海、髮飾一起重畫。ComfyUI 沒有 SAM 模型時用不到。|How many pixels to grow the face shape cut out by SAM. Too small can miss the corners of the eyes and the edge of the face; too large redraws bangs and hair accessories too. Unused when ComfyUI has no SAM model.
SAM 判斷「這塊算臉」的信心門檻。調低遮罩比較大、比較寬鬆；調高只留最確定的部分。ComfyUI 沒有 SAM 模型時用不到。|How confident SAM must be that a region is the face. Lower it for a larger, looser mask; raise it to keep only the surest part. Unused when ComfyUI has no SAM model.
正向、負向、LoRA 都照這裡選的組裝。|The positive prompt, negative prompt and LoRAs are built from your choices here.
至少選一個正向節點才能生圖。|Select a positive prompt node to generate images.
建議|Suggested
不改，保留 workflow 原值|Keep workflow value
這張圖沒有 LoRA 節點。|This workflow has no LoRA nodes.
不改，保留 workflow 裡的 LoRA|Keep workflow LoRA
最多對兩個 LoRA 節點（LoRA 面板只有兩格）。|Map up to two LoRA nodes (the LoRA panel has two slots).
刪掉這套|Delete workflow
存不起來|Could not save
已存。|Saved.
還要選正向節點。|Select a positive prompt node.
正向／負向不能是同一個節點，另一邊改成不改。|Positive and negative prompts need different nodes. The other selection was reset.
讀不到，已改回內建。|Workflow unavailable. Switched to built-in.
選右邊一個 CLIP 節點。|Select a CLIP node on the right.
讀不到 ComfyUI 設定|ComfyUI settings unavailable
ComfyUI 網址存不起來|Could not save the ComfyUI URL
ComfyUI 網址已儲存。|ComfyUI URL saved.
匯入中…|Importing…
匯入失敗|Import failed
已匯入。選 tags 要寫進哪個節點。|Imported. Select the node to receive your tags.
JSON 太大（上限 5 MB）。|JSON file too large · Maximum 5 MB.
不是有效的 JSON。|Invalid JSON.
刪掉這套自己匯入的 workflow？內建還在。|Delete this imported workflow? The built-in workflow will remain available.
刪除失敗|Delete failed
已刪除，改回內建。|Deleted. Switched to built-in.
請拖入 .json 檔。|Drop a .json file.
沒選就是內建。要自己的圖，匯入 ComfyUI「匯出工作流 (API)」的 JSON。|Use the built-in workflow, or import a JSON file from ComfyUI's Export (API).
目前用的是自己的工作流：生圖照它圖裡的 steps／CFG，這裡的「生圖」那一行不套用。Hires、修臉一律用這裡的。|Your imported workflow controls generation steps and CFG. The Hires and Face fix settings below still apply.
目前用的是自己的工作流：生圖照它圖裡的 steps／CFG，這裡的「生圖」那一行不套用。Hires 一律用這裡的。|Your imported workflow controls generation steps and CFG. The Hires settings below still apply.
每張都用這顆種子生圖；抽牌照樣每張隨機|Use this generation seed for every image; card draws remain random.
每張隨機。填一個數字就固定下來|Random seed per image. Enter a number to use a fixed seed.
種子模式|Seed mode
固定的生圖種子|Fixed generation seed
換一顆新的固定種子|Choose a new fixed seed
用這顆種子固定生圖|Use this seed for generation
選 LoRA|LoRA
選 LoRA（L）|Choose LoRA (L)
設定：底模|Checkpoint settings
設定底模|Choose checkpoint
設定|Settings
快捷鍵|Keyboard shortcuts
快捷鍵介紹|Keyboard shortcuts
關閉 (Esc)|Close (Esc)
LoRA 清單載入失敗：|Could not load LoRA:
(根目錄)|Root folder
找不到 LoRA|No LoRA found
‹ 上一頁|‹ Previous
下一頁 ›|Next ›
未選擇|Not selected
詳情|Details
基礎模型（來自 metadata.json）|Base model · From metadata
觸發詞|Trigger words
LoRA 強度|LoRA strength
LoRA 清單還沒載入或是空的|LoRA list is empty or still loading.
隨機瀏覽 LoRA（點一張直接選中）|Browse random LoRA · Click to select
隨機瀏覽|Random browse
搜尋 LoRA…|Search LoRA…
用 LoRA Manager 管理（新分頁）|Open LoRA Manager in a new tab
目前選擇|Current selection
搜尋底模…|Search checkpoints…
隨機瀏覽 LoRA|Browse random LoRA
點任一張直接選中並返回；Esc 關閉|Click to select and return · Esc to close
焦點在輸入框時不會觸發。Esc 只關最上面那層。|Shortcuts are disabled while typing. Esc closes the topmost panel.
LoRA／底模|LoRA / Checkpoint
還沒選底模——從左邊清單點一個|Select a checkpoint from the list on the left.
這個資料夾沒有 checkpoint|No checkpoints in this folder
生圖會用這顆底模。|Generation uses this checkpoint.
在 LoRA Manager 開（新分頁）|Open in LoRA Manager · New tab
在 LoRA Manager 開這個 LoRA 的完整詳情（新分頁）|View LoRA details in LoRA Manager · New tab
在 Civitai 開這個 LoRA 的頁面（新分頁）|Open this LoRA on Civitai · New tab
Discord Developer Portal → 你的 application → Bot → Reset Token。存在伺服器的|Discord Developer Portal → your application → Bot → Reset Token. Saved on the server in
，不進 git、不會回傳瀏覽器。留空＝沿用已存的 token。|, excluded from Git and never returned to the browser. Leave blank to keep the saved token.
頻道 ID|Channel ID
在 Discord 開「開發者模式」後右鍵頻道 →「複製頻道 ID」。bot 要先邀進該伺服器，並且在那個頻道有|In Discord, turn on Developer Mode, then right-click the channel → Copy Channel ID. Invite the bot to the server and give it
發送訊息|Send Messages
和|and
附加檔案|Attach Files
權限。|permissions in that channel.
時代對不上|Era does not match
偏好路徑|Preferred folder
沒設定：列出 ComfyUI 的全部 LoRA|Not set: every LoRA ComfyUI knows
沒設定：列出 ComfyUI 的全部底模|Not set: every checkpoint ComfyUI knows
只看這個資料夾底下的 LoRA。點下面的資料夾，或貼上路徑。|Show only the LoRAs in this folder. Pick a folder below or paste a path.
只看這個資料夾底下的底模。點下面的資料夾，或貼上路徑。|Show only the checkpoints in this folder. Pick a folder below or paste a path.
LoRA 資料夾路徑|LoRA folder path
底模資料夾路徑|Checkpoint folder path
選資料夾…|Choose folder…
指定資料夾|Choose a folder
這裡還沒有 LoRA。|No LoRA here yet.
ComfyUI 沒開，也還沒指定 LoRA 放在哪個資料夾。|ComfyUI isn’t running, and no LoRA folder is set.
套用中…|Applying…
改回 ComfyUI 的全部|Showing everything ComfyUI knows
電腦上跳出了資料夾視窗，選好再按確定…|A folder window opened on this computer. Pick a folder and confirm…
沒有選資料夾|No folder chosen
開不了資料夾視窗|Could not open a folder window
只有在這台電腦上開的網頁能選資料夾；手機上請直接填路徑|Only a page opened on this computer can open a folder window. On a phone, type the path.
個 Danbooru tag · 每個都有中文|Danbooru tags, each with a Chinese name
種花色 ＝ 六條旋臂|suits = six spiral arms
同一格只留一張|One card per slot
伺服器|Server
你的電腦|Your computer
秒內斷線都接得回來|seconds: a dropped connection picks up again
開源 · 自由改|Open source · Change anything
看中文、送英文，規則替你把關|Pick cards by name. ComfyUI gets checked Danbooru tags.
每個字都是一張牌，放進去的一定有|Every tag is a card. Pinned cards always make it in.
一張牌一層墨，看得見引擎補了什麼|One card per ink layer. See what the engine adds.
張牌面，每一張都是 ComfyUI 畫的|card faces, every one painted by ComfyUI
墨池 與 疊印台|Ink Pool and Fuse Bed
墨池　放牌 · 規則 · 抽圖 · 成品牆|Ink Pool · Pin · Rules · Draw · Results
疊印台　疊層 · 影子 · 試印 · 付印|Fuse Bed · Layers · Shadows · Proofs · Generate
從字盒挑牌，或用下面的起手式；留白的層由引擎補上。|Choose cards from the library or try a starter below. The engine fills empty layers.
卡面插畫|Card art
預覽縮圖（Pillow）|Preview thumbnails (Pillow)
安裝 Pillow（約 7 MB）：LoRA、底模的預覽圖會縮成小檔，開面板快很多|Installing Pillow (about 7 MB) so LoRA and checkpoint previews load as small files
裝好了：預覽圖從現在起縮成小檔|Installed. Previews now load as small files
裝不起來（照樣能用，預覽圖給原圖），詳情在 data/setup.log|Could not install it (everything still works; previews load at full size). Details are in data/setup.log
NO_PILLOW_INSTALL：預覽圖照舊給原圖|NO_PILLOW_INSTALL: previews load at full size
AI補牌（NumPy）|Smart fill (NumPy)
安裝 NumPy（約 15 MB）：裝好就能用 AI補牌|Installing NumPy (about 15 MB). Smart fill works as soon as it is done
裝好了：AI補牌可以用了|Installed. Smart fill is ready
NumPy 裝不起來，AI補牌先不能用（其他功能照常），詳情在 data/setup.log|Could not install NumPy, so Smart fill is unavailable (everything else works). Details are in data/setup.log
NO_NUMPY_INSTALL：AI補牌先不能用|NO_NUMPY_INSTALL: Smart fill is unavailable
AI補牌還在準備|Smart fill is getting ready
正在背景安裝 NumPy，裝好後按「換一批」就能用。|NumPy is installing in the background. Press Redraw once it is done.
AI補牌缺少 NumPy|Smart fill needs NumPy
沒辦法自動安裝。請用啟動墨池的 Python 執行 python -m pip install numpy，再按「換一批」。|It could not be installed automatically. Run python -m pip install numpy with the Python that starts Mochi, then press Redraw.
AI補牌缺少 NumPy，先照常抽牌|Smart fill needs NumPy; drawing with the rule engine for now
AI補牌還在準備，這次先照常抽牌|Smart fill is still getting ready; drawing with the rule engine this time
烘焙卡面|Bake card art
敏感、色情卡面|Sensitive and explicit card art
角色卡面|Character card art
Hires 放大模型|Hires upscale model
安裝|Install
允許|Allow
這次不要|Not now
不要再問|Never ask
烘|Bake
重開 ComfyUI|Restart ComfyUI
重新整理看新圖|Reload for new art
第一次使用的準備|First-time setup
第一次使用：準備中…|First-time setup…
ComfyUI 重開中，大約半分鐘|ComfyUI is restarting. This takes about half a minute.
已載入|Loaded
下載失敗|Download failed
安裝失敗|Installation failed
烘焙失敗|Baking failed
下載失敗，詳情在 data/setup.log|Download failed. Details are in data/setup.log
安裝失敗，詳情在 data/setup.log|Installation failed. Details are in data/setup.log
烘焙失敗，詳情在 data/setup.log|Baking failed. Details are in data/setup.log
再試一次…|Trying again…
這一項現在不用再試|This item doesn’t need a retry now
先看網路和磁碟空間，再按「再試一次」，已經下載好的不會重抓。先關掉也可以，下次啟動墨池會再試。|Check your connection and disk space, then press Try again. Finished downloads are kept. You can also close this; Mochi tries again on the next launch.
先關掉也可以，下次啟動墨池會再檢查。|You can close this. Mochi checks again on the next launch.
還沒下載到的牌先沒有插畫；抽牌、生圖照常|Cards not downloaded yet have no art. Drawing cards and generating images still work
還沒烘到的牌先沒有插畫；抽牌、生圖照常|Cards not baked yet have no art. Drawing cards and generating images still work
沒有開 ComfyUI 的話先不能生圖；抽牌照常|Without ComfyUI running, you cannot generate images yet. Drawing cards still works
內建引擎先不能生圖；抽牌照常|The built-in engine cannot generate images yet. Drawing cards still works
LoRA 先沒有介紹和預覽圖，照樣能用|LoRAs have no descriptions or previews yet, but still work
LoRA 的詳情連結先不會直接開到那一個，其他照常|LoRA Details links do not open that LoRA directly yet. Everything else works
深度 Hires 先不能用，其他功能照常|Detailed Hires is unavailable for now. Everything else works
姿勢參考先不能用，其他功能照常|Pose reference is unavailable for now. Everything else works
修臉可能先不能用，其他功能照常|Face fix may be unavailable for now. Everything else works
圖片解析可能先不能用，其他功能照常|Image parsing may be unavailable for now. Everything else works
卡面下載好了；還缺的下次啟動再烘|Card art downloaded. Anything still missing is baked on the next launch
檢查檔案…|Checking the file…
連線中斷，接著下載…|Connection dropped. Resuming…
從 GitHub 下載全年齡卡面：先抓縮圖（約 109 MB），再抓大圖（約 354 MB）|Downloading the all-ages card art from GitHub: thumbnails first (about 109 MB), then full size (about 354 MB)
下載好了：重新整理網頁就有圖|Downloaded. Reload the page to see the art.
烘好了：重新整理網頁就有圖|Baked. Reload the page to see the art.
等 ComfyUI 開起來|Waiting for ComfyUI to start
內建生圖引擎|Built-in image engine
請更新 NVIDIA 顯示卡驅動程式，再重新開啟墨池|Update your NVIDIA graphics driver, then restart Mochi.
內建引擎只支援 Apple 晶片（M1 以後）的 Mac；Intel Mac 請用 ComfyUI|The built-in engine supports Apple silicon Macs (M1 or later) only. On an Intel Mac, use ComfyUI.
內建引擎需要 Windows x64、Linux x64 或 Apple 晶片的 Mac|The built-in engine needs Windows x64, Linux x64 or an Apple silicon Mac.
正在準備內建引擎的環境…|Preparing the built-in engine runtime…
正在安裝引擎的 Python…|Installing Python for the engine…
正在安裝引擎套件…|Installing engine packages…
正在確認 CUDA 與引擎能運作…|Checking CUDA and engine imports…
正在下載預設底模…|Downloading the default checkpoint…
磁碟空間不足，請騰出空間後重開墨池，詳情在 data/setup.log|Free up disk space and restart Mochi. Details are in data/setup.log.
安裝內建引擎失敗，重開墨池後可以續傳，詳情在 data/setup.log|Built-in engine setup failed. Restart Mochi to resume. Details are in data/setup.log.
無法儲存內建引擎設定，請從設定開啟內建引擎，詳情在 data/setup.log|Could not save the engine setting. Turn on the built-in engine in Settings. Details are in data/setup.log.
內建引擎與底模已準備好，可以生圖了|The built-in engine and checkpoint are ready. You can now generate images.
已停止安裝內建引擎。重開墨池後可以續傳|Built-in engine setup stopped. Restart Mochi to resume.
不再問（刪掉 .no-engine-fetch 就會再問）|Will not ask again (delete .no-engine-fetch to be asked)
ComfyUI 在別台電腦：請在那台裝 LoRA Manager|ComfyUI runs on another computer. Install LoRA Manager there.
ComfyUI 在別台電腦：這台不動它|ComfyUI runs on another computer. Nothing is installed from here.
安裝到 ComfyUI 的 custom_nodes|Installing into ComfyUI's custom_nodes
裝好了，重開 ComfyUI 才會生效|Installed. Restart ComfyUI to load it.
找不到 ComfyUI 的資料夾|ComfyUI folder not found
下載到 ComfyUI 的 upscale_models（約 18 MB）|Downloading into ComfyUI's upscale_models (about 18 MB)
選用：ComfyUI 節點＋OpenPose 模型，約 2.5 GB，裝完要重開 ComfyUI|Optional: a ComfyUI node and an OpenPose model, about 2.5 GB. Restart ComfyUI afterwards.
安裝節點、下載模型（約 2.5 GB）|Installing the node and downloading the model (about 2.5 GB)
另一個視窗正在烘|Already baking in another window
另一個視窗正在烘；那邊烘完、重開一次就會接著檢查|Already baking in another window. Restart once it finishes and the check runs again
等前一批卡面烘完|Waiting for the other card batch to finish
另一個視窗正在烘：烘完後下次啟動會接著烘|Already baking in another window. The next launch continues baking
ComfyUI 沒開：下次啟動再檢查|ComfyUI is not running. It will be checked on the next launch
檢查失敗，詳情在 data/setup.log（下次啟動再檢查）|Check failed, details in data/setup.log (checked again on the next launch)
用你的 ComfyUI 烘還沒有的全年齡卡面|Baking missing all-ages cards with your ComfyUI
用你的 ComfyUI 烘敏感、色情卡面|Baking sensitive and explicit cards with your ComfyUI
用你的 ComfyUI 烘角色卡面|Baking character cards with your ComfyUI
版權角色不在公開下載包；用你的底模烘，要一段時間|Characters are copyrighted and not in the public download. Baking them with your checkpoint takes a while.
不再問（刪掉 .no-character-bake 就會再問）|Will not ask again (delete .no-character-bake to be asked)
不在公開下載包裡；用你的底模烘，要一段時間|Not in the public download. Baking them with your checkpoint takes a while.
不再問（刪掉 .no-pose-fetch 就會再問）|Will not ask again (delete .no-pose-fetch to be asked)
不再問（刪掉 .no-lora-manager-fetch 就會再問）|Will not ask again (delete .no-lora-manager-fetch to be asked)
選用：修改 LoRA Manager 的 loras.js，讓詳情連結直接開啟指定 LoRA；不用重開 ComfyUI|Optional: modify LoRA Manager's loras.js so Details opens the selected LoRA directly. No ComfyUI restart is needed.
選用：安裝 LoRA Manager 到 ComfyUI，安裝 Python 套件並加入詳情連結補丁；裝完要重開 ComfyUI|Optional: install LoRA Manager into ComfyUI, install its Python packages and add the Details link patch. Restart ComfyUI afterwards.
這次先不要：無法儲存略過設定|Skipped for now. Could not save this preference.
無法儲存略過設定，下次啟動會再問|Could not save this preference. You will be asked again next launch.
這次先不要|Skipped for now
現在不用回答這一項|Nothing to answer for this item now
ComfyUI 還有圖在畫，畫完再重開|ComfyUI is still generating. Restart it when it finishes.
ComfyUI-Manager 不讓重開（或沒裝）：請自己重開 ComfyUI|ComfyUI-Manager cannot restart ComfyUI here. Restart ComfyUI yourself.
連不到 ComfyUI，重開的請求沒送到：請自己開（或重開）ComfyUI|Could not reach ComfyUI, so the restart request was not sent. Start or restart ComfyUI yourself.
裝好了，ComfyUI 卻一直沒載入：重開 ComfyUI；還是不行，看 ComfyUI 啟動時這個節點的錯誤訊息|Installed, but ComfyUI has not loaded it. Restart ComfyUI; if it still fails, check this node’s errors in the ComfyUI startup log.
這張用的姿勢參考圖已經被清掉了（ComfyUI 那邊只留最近 200 張）：在「姿勢參考」重選一張，或拿掉姿勢再印|This image’s pose reference was cleaned up (ComfyUI keeps the latest 200). Pick a pose again, or remove the pose and generate.
這個工作流找不到底模節點，LoRA 接不上：在工作流程面板指定 LoRA 節點，或拿掉 LoRA 再印|This workflow has no model loader to attach LoRA to. Map a LoRA node in the Workflow panel, or remove the LoRA.
LoRA：ComfyUI 沒有回報任何 LoRA|LoRA: ComfyUI reported no LoRAs.
底模清單載入失敗：|Could not load checkpoints:
找不到底模|No checkpoints found
ComfyUI 沒有回報 checkpoint|ComfyUI returned no checkpoints.
清單來自 ComfyUI。點左邊換一顆，生圖用目前這顆。|Models come from ComfyUI. Select one on the left; new images use the current model.
這個資料夾沒有 checkpoint。連上 ComfyUI 後會改問它要清單。|No checkpoints in this folder. Connect to ComfyUI to load its model list.
生圖|Generate
快速 Hires|Fast Hires
深度 Hires|Detailed Hires
連線逾時，請確認伺服器或 ComfyUI 是否仍有回應。|Connection timed out. Check that the server and ComfyUI are responding.
（空）|(Empty)
正常|Consistent
多元|Varied
奇葩|Experimental
髮長|Hair length
眼睛|Eyes
髮型|Hairstyle
身材（女）|Body · Female
身體姿勢|Body pose
表情|Expression
鏡頭|Camera
視線|Gaze
地點|Location
室內外|Indoor / Outdoor
晝夜|Time of day
光線|Lighting
連身／套裝|One-piece / Outfit
腿襪|Legwear
飾品|Accessories
鞋履|Footwear
上衣|Tops
下身|Bottoms
外套|Outerwear
內衣|Underwear
姿勢參考|Pose reference
不用|Off
輕|Light
中|Medium
強|Strong
自己擺|Edit skeleton
上傳|Upload
參考圖|Reference image
底圖|Background image
起手式|Starter presets
自訂工作流不套用|Unavailable with custom workflows
姿勢參考：人物照這張圖的姿勢擺（點一下換或拿掉）|Pose reference enabled · Click to replace or remove
姿勢參考：挑一張圖，人物照它的姿勢擺|Choose a reference image for your character's pose
人物會照參考圖的姿勢擺；臉、衣服、場景還是照牌。只套在內建工作流。|Use a reference for the pose; cards still control appearance, clothing and scene. Built-in workflow only.
照著擺的強度|Pose strength
你擺的姿勢|Your skeleton pose
抓到的骨架|Detected skeleton
骨架沒抓到|No skeleton detected
抓骨架中…|Detecting skeleton…
還沒選。從下面挑一張，或上傳一張照片。|Choose an image below, or upload a photo.
改這個姿勢|Edit this pose
打開姿勢編輯器|Open pose editor
處理參考圖…|Processing reference…
好了：之後印的都照這個姿勢。|Pose enabled for future generations.
存姿勢…|Saving pose…
好了：之後印的都照你擺的姿勢。|Your skeleton pose is enabled for future generations.
把這張參考圖抓到的骨架放進編輯器，自己再調|Open the detected skeleton in the editor
拿這張的骨架來改|Edit detected skeleton
抓骨架中…（第一次會久一點）|Detecting skeleton… First use may take longer.
沒抓到人：從站姿開始，對著底圖擺。|No person detected. Start with a standing pose and use the image as a guide.
上傳一張圖當姿勢參考|Upload a pose reference
上傳一張|Upload image
拿掉了：之後印的不照姿勢。|Pose reference removed.
不用姿勢|Disable reference
照這張的姿勢|Use this pose
讀取作品冊…|Loading gallery…
作品冊裡還沒有（這一級分級看得到的）作品。|No gallery images visible at this rating.
照片、截圖都可以；網頁會先縮小再傳|Use a photo or screenshot. Images are resized before upload.
最近印的|Recent generations
這裡還沒有印好的。|No generated images here yet.
拖骨架擺姿勢，有起手式可以套；可以擺 2～3 個人。選了參考圖，可以拿它的骨架來改|Drag joints or use a preset for up to 3 people. You can also edit a skeleton detected from your reference.
姿勢：拖骨架上的點來擺|Pose · Drag joints to adjust
拖骨架上的點來擺（繞著上一節轉，長度不變；按住 Shift 可以拉長縮短）；拖空白處移動整個人。紅橘那側是人物的右手（畫面左邊）。|Drag joints to rotate limbs. Hold Shift to change length. Drag empty space to move the person. Orange marks their right side.
顯示這一點|Show joint
藏起這一點|Hide joint
側身、背面看不到的點（耳朵、眼睛、被擋住的手）藏起來，畫出來就沒有它|Hide joints that are occluded in a side or back view.
回到上一步（Ctrl Z）|Undo (Ctrl+Z)
＋加一個人|+ Add person
刪掉這個人|Delete person
刪掉選到的人|Delete selected person
長度不變|Lock limb length
開：拖的點繞著上一節轉，手腳不會被拉長縮短。關（或拖的時候按住 Shift）：整段平移，可以拉長縮短|On: rotate joints with fixed limb lengths. Off, or hold Shift: move joints freely.
開：拖手肘時前臂和手跟著動。關：只動那一點|On: connected limbs follow the joint. Off: move only the selected joint.
連動|Move connected joints
參考圖淡淡墊在底下對照（送出去的骨架不會有它）|Show a faint reference behind the skeleton. It is excluded from the exported pose.
鏡像|Mirror
左右翻過來|Flip horizontally
往左轉|Rotate left
往右轉|Rotate right
縮小|Zoom out
整個人縮小|Scale person down
放大|Zoom in
整個人放大|Scale person up
拉回中間|Center
選到的人放回畫面中間（太大就縮到放得下）|Center the selected person and fit them inside the canvas
調整|Transform
用這個姿勢|Use this pose
鼻子|Nose
脖子|Neck
右肩|Right shoulder
右手肘|Right elbow
右手腕|Right wrist
左肩|Left shoulder
左手肘|Left elbow
左手腕|Left wrist
右髖|Right hip
右膝|Right knee
右腳踝|Right ankle
左髖|Left hip
左膝|Left knee
左腳踝|Left ankle
右眼|Right eye
左眼|Left eye
右耳|Right ear
左耳|Left ear
站|Standing
叉腰|Hands on hips
舉雙手|Arms raised
揮手|Waving
抱胸|Arms crossed
手托臉|Hand on cheek
雙手背後|Hands behind back
走|Walking
跑|Running
坐|Sitting
跪坐|Kneeling
蹲|Crouching
躺|Lying
每一頁|Every page
在輸入框裡打字時不會觸發。|Shortcuts are disabled while typing.
快捷鍵（?）|Keyboard shortcuts (?)
游標跳到找牌（找作品）的框|Focus search
關掉最上面那一層（彈窗、選單）|Close the topmost dialog or menu
打開這份說明|Open keyboard shortcuts
滾輪|Scroll
滑鼠指著牌右下角的份量再滾：調份量（一格一檔）|Point at a card’s weight (bottom corner) and scroll to adjust it
焦點在牌上：加重、減輕|Focused card: increase or decrease weight
焦點在牌上：份量回到 1.0|Focused card: reset weight to 1.0
抽牌|Draw
抽牌、生圖進行中：停下來|Stop drawing or generating
提示上有「復原」時：復原（清空合成池、撤下成品…）|Undo the action shown in the toast
復原（Ctrl Z 也可以）：提示上的「復原」；沒有的話撿回剛才封鎖、拿出的那一張|Undo (Ctrl Z works too): the action in the toast, or else the card you just blocked or removed
字盒的牌：丟進廢字簍（按 Z 撿回來）|Library card: block it (Z takes it back)
在頁面空白處：把剪貼簿的提示詞貼成牌|Paste a prompt as cards on the workbench
在找牌的框：把第一張放進合成池|In search: pin the first matching card
在找牌的框：走進字盒|In search: move focus into the library
在字盒裡移動；最上面一排按 ↑ 回到找牌的框|Navigate the library; ↑ from the top row returns to search
合成池的牌|Pinned cards
試印與付印|Proofs and generation
選試印 A～D|Choose proof A–D
換一批試印|Redraw proofs
撤回（Ctrl Z 也可以）|Undo · Ctrl+Z also works
卡池的牌|Layer cards
拿下來|Remove
在找牌的框：打開第一張|In search: open the first matching card
在找牌的框：清空|In search: clear query
在找作品的框：清空|In gallery search: clear query
開選 LoRA 大面板|Open LoRA panel
開設定（底模）|Open checkpoint settings
面板開著時切 LoRA 1／LoRA 2|Switch LoRA slot while the panel is open
面板開著搜 LoRA，否則搜詞庫|Search LoRA in the panel, otherwise search cards
詞庫|Card library
焦點在字牌上時開權重（再按一次關）|Toggle weight control for the focused card
權重開著時加減 0.1|Change weight by 0.1
無限抽：開始／停下|Start or stop continuous generation
生圖／大圖|Generation / Image viewer
沒開疊層時曝光生圖；疊層開著時關閉|Generate when no panel is open; otherwise close the panel
關閉最上層（說明／大圖／LoRA）|Close the topmost panel
大圖切上一張／下一張|Previous or next image in the viewer
新手導覽|Quick tour
一步一步帶你走一遍，邊看邊操作，大約一分鐘。|Learn by doing. This guided tour takes about a minute.
開始導覽|Start tour
不用了|Maybe later
上一步|Back
下一步|Next
跳過這步|Skip step
結束導覽|End tour
結束導覽（Esc）|End tour (Esc)
✓ 做到了！|✓ Done!
歡迎來到墨池|Welcome to Ink Pool
字盒：所有的牌|Your card library
放一張牌進合成池|Pin your first card
點字盒裡的牌，它就會飛進右邊的合成池。|Click a library card to pin it in the pool.
點任何一張牌（例如「長髮」）。|Click any card, such as long hair.
打開字盒|Open the library
按「挑牌」。|Press Browse cards.
挑一張牌|Choose a card
挑好了|Finish choosing
可以一次挑好幾張。挑完按「完成」收起字盒。|Choose as many cards as you like, then press Done.
按「完成」。|Press Done.
底模與 LoRA|Checkpoint and LoRA
其他房間|Explore the workbench
準備好了|Ready to create
準備完成|Setup complete
歡迎來到疊印台|Welcome to Fuse Bed
疊一張牌上去|Add your first layer
點字盒裡的牌，它就疊上中間的卡池。|Click a library card to add it to the layers.
點任何一張牌。|Click any card.
手機上字盒收在「挑牌」裡。|On your phone, press Browse cards to open the library.
點一張牌，它就疊上卡池。|Click a card to add it to the layers.
挑完按「完成」收起字盒。|Press Done to close the library.
點另一個試印（例如 B）。|Choose another proof, such as B.
尺寸、畫面裡有誰、時代、尺度、姿勢參考都在這顆鈕裡。|Set size, characters, era, content level and pose reference here.
歡迎來到卡冊|Welcome to Card Book
看一張牌|Inspect a card
點一張牌，打開它的詳情。|Click a card to open its details.
牌的詳情|Card details
看完按右上的 ✕ 關掉。|Press ✕ in the corner to close.
每個花色的收集進度和成就。只看不擋：沒解鎖的牌照樣能用。|Track collection progress and achievements. All cards remain available regardless of achievements.
就是這樣|You're ready
之後想再看一次，按頂欄的「導覽」。|Press Tour in the header to see this again.
歡迎來到作品冊|Welcome to Gallery
收藏的作品、印過的每一張、每個模型的成績都在這裡。|Your saved images, generation history and model performance live here.
三個分頁|Three views
找|Search
打牌名、提示詞、底模都找得到。|Search by card name, prompt or checkpoint.
看日誌|Explore history
點「日誌」。|Press History.
篩選|Filters
墨池是「抽牌生圖」的地方：你挑幾張想要的牌，其他的交給引擎補，按一下就送去 ComfyUI 畫。跟著做一次就會了。|Pin the cards you want, let the engine fill the rest, then generate with ComfyUI. Let's try it.
每張牌是一個元素：髮色、服裝、姿勢、場景…。上面可以打字找（中文、英文都可以），或按花色篩選。|Each card is an element: hair, outfit, pose or scene. Search in English or Chinese, or filter by category.
手機上字盒收在這顆「挑牌」裡：所有的牌（髮色、服裝、姿勢、場景…）都在裡面。|Browse cards opens your library of hair, outfits, poses and scenes.
點一張牌，它就收進下面的合成池。上面可以打字找，或按花色篩選。|Click a card to pin it. Search or filter by category to find more.
放進來的牌，每一張圖都一定會有。點牌看詳情；在牌右下角的份量上滾滾輪（或按 ＋／−）調份量。不要了再點一次字盒裡那張。|Pinned cards appear in every image. Click for details; scroll on the corner weight or use + / − to adjust it. Click the library card again to remove it.
時代、人物、尺寸、姿勢參考；「更多規則」裡是每段抽幾張、姿勢的尺度格、角色。一開始每段都是 0，只抽合成池的牌；想讓引擎補長相、服裝、姿勢、場景，就把那一段調上去。灰掉的尺度格要先在頂欄把分級換成敏感或色情。|Set era, cast, size and pose reference; More rules has card counts, the pose content levels and characters. Every section count starts at 0, so only your pool cards are drawn; raise a section's count to let the engine fill it. Greyed-out content levels need Sensitive or Explicit in the top bar first.
頂欄右邊可以換底模（畫風的基礎）、加 LoRA。不確定就先用預設的。|Choose your checkpoint and LoRA in the header. Start with the defaults if you're unsure.
群組：指定從哪幾組抽|Groups: choose which sets to draw from
貼上提示詞|Paste a prompt
合成池上的「貼上」：貼一段別處看到的提示詞（Civitai 的範例、別人的 POS），詞庫有的直接變成牌放進來；沒有的會列出來，可以複製。|Paste above Pinned cards: drop in a prompt you found elsewhere (a Civitai example, someone's positive prompt). Words in the lexicon become cards right away; the rest are listed so you can copy them.
「牌組」把現在的合成池取名存起來，下次一鍵套用；手機、電腦共用同一份。只存牌，不存規則。|Decks saves your pinned cards under a name so you can apply them again in one click, on phone or desktop alike. It stores cards only, not rules.
視窗底部的偏好卡牌：常用的牌收在這裡，點一下就放進合成池。把字盒的牌拖到托盤，或按「＋ 挑牌」再點牌就加進來；墨池、疊印台、卡冊和每台裝置共用同一份。|Favorite cards sit in the tray at the bottom: click one to pin it. Drag a card from the library onto the tray, or press + Browse cards and click cards to add them. Ink Pool, Fuse Bed, Card Book and every device share the same set.
右下角的廢字簍：丟進去的牌不會被抽到（例如永遠不想要的服裝）。把牌拖進去；或點開它，再點字盒的牌丟進來，點第二次撿回去。|Blocked cards, bottom right: cards you drop here are never drawn (say, an outfit you never want). Drag a card in, or open it and click library cards to block them; click again to bring one back.
頂欄的分級：全年齡、敏感、情色、色情，決定哪些牌抽得到、哪些尺度能用。旁邊的「不限」打開後，所有牌都不受分級限制。|Rating in the header (General, Sensitive, NSFW, Explicit) decides which cards can be drawn and which content levels are available. Turn on Any next to it to lift the rating limit for every card.
頂欄的分級：全年齡、敏感、色情，決定哪些牌抽得到、哪些尺度能用。旁邊的「不限」打開後，所有牌都不受分級限制。|Rating in the header (General, Sensitive, Explicit) decides which cards can be drawn and which content levels are available. Turn on Any next to it to lift the rating limit for every card.
頂欄的印章是墨池助手（實驗功能）：用一句話說想要的畫面，它幫你配牌、改規則、勾群組、抽一輪；每一步都看得到，寫入的可以復原。Ctrl+/ 開關。|The seal in the header is the Ink Pool assistant (beta): describe the picture you want and it pins cards, adjusts rules, picks groups and draws a round. Every step is shown and changes can be undone. Ctrl+/ opens and closes it.
視窗底部的偏好卡牌：常用的牌收在這裡，點一下就放上卡池。跟墨池、卡冊和每台裝置共用同一份。|Favorite cards sit in the tray at the bottom: click one to add it to the layers. Ink Pool, Card Book and every device share the same set.
「牌組」把卡池取名存起來，或套用存過的牌組；跟墨池共用。只存牌，不存規則。|Decks saves your layers under a name, or applies a saved deck; shared with Ink Pool. It stores cards only, not rules.
「更多規則」裡，每段張數旁邊那顆疊牌圖示是群組。長相、服裝、姿勢、場景各自可以建好幾組牌（在卡冊上方的書架建）；勾了哪幾組，那一段就只從那幾組抽，可以選整組一起或混著抽。沒勾就照常隨機。姿勢的群組面板裡還能勾每個尺度格抽哪些小分類、每張抽幾張。|In More rules, the stacked-cards icon next to each section's count is Groups. Features, outfits, poses and scenes can each have several card groups (build them on the shelf at the top of Card Book). Tick some and that section draws only from them, either one group per image or mixed. Tick none and it stays random. The pose group panel also sets which sub-categories each content level draws from and how many cards per image.
上方的書架是卡片群組：長相、服裝、姿勢、場景各自可以建好幾組牌。按「＋」建一組，再點牌加進去；點一疊只看那組的牌，標頭有「在墨池用這組」。墨池抽牌時就能指定從哪幾組抽。|The shelf at the top holds your card groups: features, outfits, poses and scenes can each have several. Press + to start one, then click cards to add them. Click a stack to see only that group; its header has Use in Mochi, so Ink Pool can draw from the groups you pick.
按下去：合成池的牌加上引擎照「每段抽幾個」補的牌，送 ComfyUI 畫。「一次」可以一次印好幾張；「只抽牌」只看抽到什麼、不畫。|Draw & generate sends your pool cards, plus whatever the engine adds for each section count, to ComfyUI. Set Batch for multiple images, or Draw only to inspect cards first.
畫好的會出現在這下面：點開看大圖、☆ 收藏進作品冊、Hires 放大、不要的撤下。印的時候頂欄也看得到進度。|Results appear below. Open an image, save it to Gallery, upscale with Hires, or discard it. Progress also appears in the header.
疊印台：一層層疊牌，先看四張試印再付印。卡冊：每張牌用過幾次、成就。作品冊：收藏的、印過的每一張。每個房間都有自己的導覽。|Fuse Bed lets you layer cards and choose from four proofs. Card Book tracks usage. Gallery stores images and history. Each page has its own tour.
挑幾張牌、按「抽並生圖」試試看吧！之後想再看一次，按頂欄的「導覽」。|Pin a few cards and press Draw & generate. You can restart this tour from the header.
疊印台是「先看再印」：你一張張把牌疊上卡池，引擎同時補出四種組合（試印 A～D），挑你喜歡的那個再付印。|Layer your cards, inspect four combinations in proofs A–D, then generate your favorite.
所有的牌都在這。點一下放上卡池，再點一下拿下來；上面可以打字找。|Search your library here. Click a card to add it to the layers; click again to remove.
你疊上的牌照花色排好，每一張都會進付印的圖。還空著時，可以點起手式或你的牌組直接套用；右上有撤回、清版。|Your cards are grouped by category and included in every image. Start with a preset or deck, or use Undo and Clear layers.
引擎用你的牌補出四種組合，圓圈是它補進來的牌。點一格看它的組合；「換一批」整批重抽。|The engine creates four combinations. Dots show its additions. Choose a proof to inspect it, or Redraw for a new set.
選好了按「付印」，送 ComfyUI 畫。畫的時候可以接著疊下一版。|Press Generate to send your proof to ComfyUI. You can keep composing while it runs.
印好的作品夾在這條繩上；點一張看大圖、收藏、Hires、修臉，或回到它當時的版。|Recent images appear here. Click one to view it, save it, upscale with Hires, fix faces or restore its layers.
疊幾張牌、挑一個試印、按「付印」試試看吧！之後想再看一次，按頂欄的「導覽」。|Add a few cards, choose a proof and press Generate. Restart this tour from the header any time.
卡冊是你的牌的紀錄：每張牌用過幾次、印出來好不好、收集了多少。|Explore how often you use each card, how it performs and your collection progress.
按花色篩選。花色圖章外圈那一圈，是這個花色點亮（用過）了幾成。|Filter by category. Each ring shows the proportion of cards you've used.
多到少、少到多、新到舊、舊到新；「出好圖」「常撤下」看哪些牌常出好圖、哪些常被你撤下（要先印一陣子才排得出來）。「含禁用」把不能用的角色也列出來。|Sort by usage, by the date a card was added, or by save and discard rates. Generate some images first to build a useful ranking. Include blocked lists characters that cannot be drawn.
作品＝你收藏的；日誌＝印過的每一張（沒收藏的也查得到）；模型＝每個底模、LoRA 的成績。|Saved contains your favorites. History tracks every generation. Models compares checkpoints and LoRA.
依時代、髮色、服裝、場景把作品分段。點一件作品看大圖、用了哪些牌、相似的作品，也能把牌帶回墨池。|Group images by era, hair, outfit or scene. Open an image to inspect its cards, find similar images or reuse its recipe.
日誌記著印過的每一張：時間、從哪一頁送的、花多久、有沒有收藏。|History records every generation: time, source page, duration and whether you saved it.
只看收藏的、撤下的、印壞的、Hires。點一列看配方，可以補收藏、把牌帶回墨池。|Filter saved, discarded, failed or upscaled images. Open a row to inspect its recipe, save it or reuse the cards.
使用教學|Tutorial
墨池 · 介紹影片|Mochi · Intro film
墨池 · 疊印台 · 使用教學|Mochi · Ink Pool & Fuse Bed Tutorial
排字匣 · Danbooru case|Danbooru Case
排字匣 · 墨池 · 疊印台|Danbooru Case · Ink Pool · Fuse Bed
墨池 & 疊印台 · How to|Ink Pool & Fuse Bed
墨池 · 疊印台 · How to|Ink Pool · Fuse Bed · How to
選版本 · Version|Choose film
選影片 · Film|Choose film
完整版 3:00|Intro film 3:00
介紹影片 3:00|Intro film 3:00
使用教學 4:30|Tutorial 4:30
準備中 · Loading…|Loading…
好了 · Ready|Ready
播放 Play|Play
暫停 Pause|Pause
再播一次 Replay|Replay
畫面、配樂都是這一頁即時產生的 · Picture and score are generated live in this page|Visuals and music are generated live in your browser.
看完就會用：放牌、規則、抽牌、生圖，到疊印台的試印、付印、晾紙 · Every feature, step by step|Learn to pin cards, set rules, draw and generate, then explore proofs and layers in Fuse Bed.
建議開聲音、全螢幕 · 空白鍵 暫停 · ← → 快轉 · F 全螢幕 · M 靜音  /  Sound on · Space pause · ← → seek · F fullscreen · M mute|Sound on · Space to pause · ← → to seek · F for fullscreen · M to mute
排字匣、墨池、疊印台的三分鐘介紹影片：畫面與配樂都是這一頁即時產生的。|A three-minute introduction to Danbooru Case, Ink Pool and Fuse Bed, with live visuals and music.
墨池與疊印台的使用教學影片：從放第一張牌到付印晾紙，畫面與配樂都是這一頁即時產生的。|Learn Ink Pool and Fuse Bed, from your first card to a finished image.
螢幕保護|Screensaver
用了哪些牌|Cards used
上一張（←）|Previous (←)
下一張（→）|Next (→)
同樣的提示詞、同一顆種子再送一次|Send the same prompt with the same seed again
固定：每張都用這顆種子（一次多張、無限抽也一樣）。抽牌照樣每張隨機|Fixed: every image uses this seed, including several at once and Continuous. Card draws stay random.
全部加入合成池|Add all to pool
這張用到的牌（你選的＋抽到的）全部放進合成池；可以復原|Put every card this image used (yours and drawn) into the pool; you can undo
這張的牌都已經在合成池裡了|All of these cards are already in the pool
第一幕|Act I
第二幕|Act II
第三幕|Act III
第四幕|Act IV
牌河|The River
星河|The Galaxy
牌陣|The Mandala
一圈一圈，轉成一朵花|Ring by ring, turning into a flower
牌浪|The Wave
墨雨|Ink Rain
整副牌，繞著中間那一點光|The whole deck, circling a point of light
翻過去，就換成別張|Turn it over, and it is another card
一張一張，落下來|One by one, they fall
螢幕保護設定|Screensaver settings
閒置一陣子就飛進一條無盡的牌河，你最近生成的圖晾在中間，剛印好的會飛到眼前顯影。按 Enter 或空白鍵（或點一下）回來；滑鼠不小心動到不會關掉。|After a while idle, you fly into an endless river of cards. Your recent images hang down the middle, and a freshly printed one flies up and develops in front of you. Press Enter or Space (or click) to return; bumping the mouse will not close it.
閒置多久出現|Start after idle
放哪些牌和圖|Cards and images shown
跟頂端分級|Follow the rating
只放全年齡|General only
跟頂端分級：頂端選到哪一級，那一級以下的牌和圖都會出現。|Follow the rating: cards and images up to the rating chosen at the top appear.
要模糊的圖|Blur images
不模糊|No blur
色情的|Explicit
情色和色情的|NSFW and explicit
敏感以上的|Sensitive and up
敏感和色情的|Sensitive and explicit
生成的圖和牌的插畫都算；模糊的只看得到顏色，牌名照樣看得到。|Applies to generated images and card art. Blurred images show only their colors; card names stay readable.
現在看看|Preview now
按 Enter 或空白鍵回來|Press Enter or Space to return
點一下或按 Enter 回來|Click or press Enter to return
點一下回來|Tap to return
新的一張|New image
30 秒|30 sec
1 分|1 min
3 分|3 min
5 分|5 min
10 分|10 min
關|Off
好|OK
隨機抽幾個 LoRA 攤開來看（點一張直接選中）|Spread out a few random LoRAs · Click one to select it
清單來自 ComfyUI。點一張換過去，之後生圖都用它。|Models come from ComfyUI. Click one to switch; new images use it.
還沒選底模——點一張卡片|Pick a checkpoint from the grid.
ComfyUI 連線|ComfyUI connection
已連上|Connected
連不到|Not reachable
ComfyUI 在別台電腦、或改過埠號才要填。按「自動找」回到自動偵測（8188、ComfyUI Desktop 的 8000）。|Only needed when ComfyUI runs on another computer or a custom port. Auto-detect goes back to checking 8188 and 8000 (ComfyUI Desktop).
自動找|Auto-detect
看看|View
在 LoRA、底模面板：在卡之間移動；搜尋框按 ↓ 走進去，Enter 選中|In the LoRA and checkpoint panels: move between cards; ↓ from the search box steps in, Enter selects
LoRA 面板：換到 LoRA 1／LoRA 2 那一槽|LoRA panel: switch to slot LoRA 1 / LoRA 2
看這張用到的牌（成品詳情）|See the cards this image used (details)
改回自動找：找到哪個就連哪個。|Back to auto-detect: connects to whichever ComfyUI answers.
照這張再印|Print this again
牌、份量、時代、種子、底模、LoRA 一起帶去墨池|Send cards, weights, era, seed, checkpoint and LoRA to Ink Pool
只帶你選的牌|Send only your pinned cards
只帶牌|Send only the cards
更多動作|More actions
換成這組模型|Use these models
不用，照現在的|No, keep current
（跟現在選的一樣）|(same as your current selection)
換模型中…|Switching models…
換成這張的底模和 LoRA 了|Switched to this image's checkpoint and LoRA
預設底模|Default checkpoint
沒有 LoRA|No LoRA
用目前模型|Use current model
照原圖的底模和 LoRA|Uses this image's checkpoint and LoRA
跟原圖一樣|Same as this image
換掉原圖 LoRA 的觸發詞|Swaps this image's LoRA trigger words
換掉這張重抽|Swap this card and redraw
這張成品的其他牌不動，只換掉這張（和跟它一起來的牌），種子照舊|Keep the other cards and swap only this one (plus any cards that came with it); the seed stays the same
換一張|Swap this one
四張都一樣：|Same on all four: 
詞庫裡沒有這張牌了|This card is no longer in the dictionary
卡冊工具|Card Book tools
清除篩選|Clear filters
清除|Clear
全部花色|All categories
篩選都清掉了|Filters cleared
解析池|Parse Pool
墨池 · 解析池|Mochi · Parse Pool
墨池的解析池：丟一張圖進來，WD14 Tagger 認出畫面裡的字，變成牌帶去合成池或疊印台。|Drop in an image, let the WD14 Tagger read its tags, and take them to the Ink Pool or Fuse Bed as cards.
丟一張圖進來：認出畫面裡的字變成牌，帶去合成池或疊印台|Drop in an image: turn the tags it recognizes into cards for the Ink Pool or Fuse Bed
丟一張圖進來，認出畫面裡的字，變成牌。|Drop in an image. The tags it recognizes become cards.
解析設定|Parse settings
要解析的圖|Image to parse
把圖拖進來|Drop an image here
或貼上（Ctrl+V）、點這裡選圖|or paste it (Ctrl+V), or click to choose one
用新設定重新解析|Parse again with the new settings
換一張圖|Use another image
解析出來的牌|Parsed cards
要哪些牌|Which cards
解析出來的牌會落在這裡：照花色排好，每張標「確定」或「可能」，點一下就不帶它。|Parsed cards land here, sorted by category and marked Sure or Likely. Click a card to leave it out.
送到疊印台|Send to Fuse Bed
帶去合成池|Take to Ink Pool
要一張圖（PNG、JPEG、WebP）|Please use an image (PNG, JPEG or WebP)
剪貼簿裡是文字。要變成牌的提示詞，到墨池按 Ctrl+V；這裡要貼一張圖。|The clipboard holds text. To turn a prompt into cards, press Ctrl+V in the Ink Pool; paste an image here.
這張圖打不開，換一張試試|This image cannot be opened. Try another one.
解析中…|Parsing…
還在解析…|Still parsing…
ComfyUI 可能正在印別張（等那張印完就輪到），或第一次用這個模型、正在下載。|ComfyUI may be busy with another image (this one is next), or it is downloading this model for the first time.
再試一次|Try again
解析失敗|Parsing failed
解析用的模型（解析設定裡換）|Model used for parsing (change it in Parse settings)
確定|Sure
可能|Likely
一張牌都對不上：詞庫沒有這些字。下面列出認出來的字，可以複製去別處用。|None of these tags are cards in the vocabulary. The recognized tags are listed below; copy them for use elsewhere.
張要帶走|to take
還沒選牌|No cards chosen
全選|Select all
全不選|Select none
認得出來、但詞庫沒有這張牌（或是引擎自己會處理的字）。粗體是確定的。|Recognized, but not a card in the vocabulary (or handled by the engine). Bold ones are sure.
解析模型|Tagger model
（預設）| (default)
最低信心|Minimum confidence
角色門檻|Character threshold
角色名字要多有把握才列出來；設 1 就不認角色。|How sure it must be before naming a character. Set 1 to skip characters.
不要的字|Tags to exclude
ComfyUI 的 WD14 Tagger 認得的模型。沒下載過的第一次用會先下載（幾百 MB）。|Models the WD14 Tagger in ComfyUI knows. One you have not used yet is downloaded first (a few hundred MB).
逗號分開，底線、空格都可以。這些字不會出現。|Separate with commas; underscores or spaces both work. These tags never show up.
例如：simple background, white background|For example: simple background, white background
恢復預設|Reset to defaults
存起來|Save
解析設定存好了|Parse settings saved
要一張 PNG、JPEG 或 WebP 的圖|Please use a PNG, JPEG or WebP image
圖片壞了|The image is damaged
圖片太大（上限 3MB；網頁會先縮小，還是太大就換一張）|The image is too large (3 MB limit after shrinking). Try another one.
ComfyUI 沒有裝 WD14 Tagger：在 ComfyUI Manager 搜「WD14 Tagger」（pysssss）安裝、重開 ComfyUI|ComfyUI does not have the WD14 Tagger. Install “WD14 Tagger” (pysssss) from ComfyUI Manager and restart ComfyUI.
解析太久沒回來（ComfyUI 可能還在下載模型，等一下再試）|Parsing took too long (ComfyUI may still be downloading the model). Try again in a moment.
換了一張圖，上一張不解析了|Switched to another image; the previous one won't be analyzed
Tagger 出錯（ComfyUI 的主控台有詳細原因）|The tagger failed (details in the ComfyUI console)
歡迎來到解析池|Welcome to the Parse Pool
丟一張圖進來，ComfyUI 的 WD14 Tagger 認出畫面裡的字，詞庫有的變成牌。|Drop in an image. ComfyUI's WD14 Tagger reads its tags, and the ones in the vocabulary become cards.
放圖|Add an image
把圖拖進來、貼上（Ctrl+V），或點一下選圖。放進來就開始解析，大約幾秒。|Drag an image in, paste it (Ctrl+V), or click to choose one. Parsing starts right away and takes a few seconds.
換模型、調最低信心（低一點認得多、也比較會亂猜）、角色門檻、不要的字。|Change the model, the minimum confidence (lower finds more but guesses more), the character threshold, and tags to exclude.
牌照花色排好，每張標「確定」或「可能」。點一張就不帶它；上面可以切換只要確定的。|Cards are sorted by category and marked Sure or Likely. Click one to leave it out, or switch to sure ones only at the top.
帶走|Take them
選好的牌放進墨池的合成池，或送到疊印台一層層疊。|Add the chosen cards to the Ink Pool, or send them to the Fuse Bed to layer them.
貼上一張圖就開始解析|Paste an image to start parsing
自訂|Custom
修改|Edit
正面|Positive
負面|Negative
正面提示詞|Positive prompt
負面提示詞|Negative prompt
現在用的是|Using the
存下並重烤|Save and rebake
存不了|Couldn't save
存下了，送去烤…|Saved, sending to bake…
看、改這張牌卡面的正負面提示詞；改了就重烤|View or edit this card's art prompts; edits rebake the art
這張牌沒有卡面（純字牌），沒有提示詞可以改。|This card has no art (text-only card), so there is no prompt to edit.
卡面用的是自訂提示詞|Card art uses a custom prompt
存下了。下次烘焙卡面時（開墨池的第一次準備）會照這段提示詞烤。|Saved. The next card-art bake (Mochi's first-run setup) will use this prompt.
排隊中…別的卡面正在烤，輪到它就烤。|Queued… another card is baking; this one is next.
烤卡面中…大約 6 秒。|Baking the card art… about 6 seconds.
烤好了，卡面換成新的。|Done. The card art has been replaced.
ComfyUI 沒開，先存著；下次開墨池時會照這段提示詞烤。|ComfyUI isn't running. Saved for now; it will bake with this prompt next time Mochi starts.
烤失敗了，提示詞有存下來，可以再按一次存下並重烤。|Baking failed. The prompt is saved; press Save and rebake to try again.
墨池 · 原理|Mochi · How it works
原理|How it works
一張圖怎麼抽出來：分類、互斥、分級、擋未成年、整個程式的架構 · How it works|How a picture is drawn: categories, exclusions, ratings, blocking minors and the whole architecture
墨池是怎麼運作的：從啟動、偵測模型、烘卡面，到抽牌、分類、互斥、分級、擋未成年，五個房間各做什麼，程式架構一張圖看懂。|How Mochi works: startup, model checks and card baking; drawing, categories, exclusions, ratings and blocking minors; what each of the five rooms does; and the whole architecture on one map.
回到房間|Rooms
章節|Chapters
房間|Rooms
從啟動開始|Startup
架構一張圖|The map
牌與詞庫|Cards and vocabulary
抽一張|Draw one
互斥與附帶|Exclusive and included
分級、尺度、時代|Rating, content level, era
怎麼擋未成年|Blocking minors
五個房間|The five rooms
生圖之後|After generating
品質|Quality
一張圖，是怎麼|How a picture gets
抽出來的|drawn
墨池是一副|Mochi is a deck of
張的牌。每張牌是一個 Danbooru 標籤，配中文名和一張卡面。你放幾張，引擎照規則把其餘補完，排成一段提示詞，送進 ComfyUI 畫出來。|cards. Each card is one Danbooru tag with a name and its own art. You place a few, the engine fills in the rest by the rules, lines everything up as a prompt and sends it to ComfyUI to paint.
不懂程式也看得懂：往下捲，每一章都可以點、可以試。|No coding needed: scroll down. Every chapter can be clicked and tried.
從頭看|Start from the top
雙擊|Double-click
：它只做一件事，開一個小伺服器（|. It does one thing: starts a small server (
），再打開瀏覽器。第一次要準備的東西，都由伺服器在背景做，網頁左下角的面板一項項顯示。|) and opens your browser. Everything first-time setup needs is done by the server in the background, shown step by step in the panel at the bottom left.
卡面插畫|Card art
從 GitHub Release 下載公開的全年齡卡面（先抓幾十 MB 的縮圖，原圖背景接著抓）。不用 ComfyUI。|Downloads the public General card art from GitHub Releases (a few dozen MB of thumbnails first; full images follow in the background). No ComfyUI needed.
預覽縮圖（Pillow）|Preview thumbnails (Pillow)
沒裝就裝：LoRA、底模的預覽圖縮成小檔，面板開得快。|Installed if missing: shrinks LoRA and checkpoint previews so the panel opens fast.
等 ComfyUI 開起來|Wait for ComfyUI
還沒開的話，下面這些先等著；一開就接著做，不用再跑一次 bat。|If it isn't running yet, the steps below wait, then continue as soon as it starts. No need to run the launcher again.
問過你才裝進 ComfyUI：LoRA 清單、預覽圖、觸發詞都從它來。|Installed into ComfyUI only after asking you. The LoRA list, previews and trigger words come from it.
Hires 放大模型|Hires upscale model
約 18 MB，放進 ComfyUI 的 upscale_models。|About 18 MB, placed in ComfyUI's upscale_models.
OpenPose 節點＋模型（約 2.5 GB）：照一張圖的姿勢擺。|OpenPose nodes and models (about 2.5 GB): copy the pose from an image.
修臉（FaceDetailer）|Face fix (FaceDetailer)
只重畫臉的那顆按鈕要的節點、偵測模型、SAM（約 425 MB）。|The nodes, detection model and SAM for the face-only redraw button (about 425 MB).
圖片解析（WD14 Tagger）|Image parsing (WD14 Tagger)
解析池要的節點和 wd-vit-tagger-v3 模型（約 380 MB）。|The node and wd-vit-tagger-v3 model the Parse Pool needs (about 380 MB).
缺的、提示詞改過的全年齡卡面，用你的 ComfyUI 直接畫。|General card art that is missing or whose prompt changed, painted by your own ComfyUI.
敏感、色情、角色卡面|Sensitive, Explicit and character art
不公開下載的那些：問一聲，要的話在你的電腦上烤。|The art that isn't offered for download: asks first, then bakes it on your computer if you want.
自己做|Automatic
先問你|Asks first
等 ComfyUI|Waits for ComfyUI
怎麼知道缺什麼？|How does it know what's missing?
伺服器問 ComfyUI「你有哪些節點、哪些模型」（object_info），再看資料夾裡的檔案；都有的人完全看不到這個面板。|The server asks ComfyUI which nodes and models it has (object_info), then checks the files in its folders. If everything is there, you never see the panel.
卡面怎麼烘？|How is card art baked?
每張牌一段固定的提示詞：一定寫 adult、mature，負面詞擋 loli、child；同一個種子，誰烤都一樣。烤好存一張原圖、兩種縮圖，清單記著每張是用哪段提示詞烤的，提示詞一改就知道要重烤。|Each card has a fixed prompt that always says adult and mature, with loli and child in the negative prompt, and a fixed seed, so anyone gets the same result. Each bake saves a full image and two thumbnails, and a manifest records which prompt made each one, so a changed prompt means a rebake.
抽牌在你的瀏覽器裡算，畫圖交給 ComfyUI，中間的伺服器負責轉送、存檔、記帳。點任何一塊看它在做什麼；下面的按鈕演一次「按下抽並生圖」資料怎麼走。|Cards are drawn in your browser and pictures are painted by ComfyUI; the server in between relays, saves and keeps count. Click any block to see what it does. The buttons below replay how the data moves.
演一次：抽並生圖|Play: draw and generate
演一次：詞庫怎麼做出來|Play: how the vocabulary is built
你|You
瀏覽器畫面|Browser
你在瀏覽器裡點牌、按按鈕。電腦、手機都行（手機走 Tailscale 連回家裡這台）。|You click cards and buttons in a browser, on a computer or a phone (phones connect back home over Tailscale).
墨池、疊印台、卡冊、作品冊、解析池。都是網頁，畫面、動畫、按鈕都在這裡。|Ink Pool, Fuse Bed, Card Book, Gallery and Parse Pool. They are web pages: every screen, animation and button lives here.
抽牌引擎|Draw engine
在你的瀏覽器裡跑：照規則把池子補完，排出提示詞。不用連網路就能算，所以抽牌是瞬間的。|Runs in your browser: completes the pool by the rules and lays out the prompt. It needs no network, so drawing is instant.
規則表|Rule tables
哪些字只在夜裡、哪些只在室內、哪個分級能用、誰跟誰不能同框、哪個動作要兩個人。引擎每抽一個字都問它。|Which tags only happen at night or indoors, which rating allows them, what can't share a picture, which actions need two people. The engine checks it for every tag.
每張牌的資料：中文名、花色、細分類、互斥格、附帶誰、哪些時代、哪些尺度。由原料用腳本產生，不手改。|Data for every card: name, category, subcategory, exclusive slot, what it includes, eras and content levels. Scripts generate it from the sources; nobody edits it by hand.
詞庫原料|Vocabulary sources
一行一個字的原料、角色表、建議清單。合併、對 Danbooru 改名、補中文名，產生詞庫。|Source lists with one tag per line, the character table and suggestions. Merged, checked against Danbooru renames and given names to become the vocabulary.
第一次準備|First-run setup
伺服器開機時在背景檢查：卡面、Pillow、NumPy、LoRA Manager、放大模型、姿勢、修臉、WD14，缺什麼補什麼、要問的先問。|Checked in the background when the server starts: card art, Pillow, NumPy, LoRA Manager, upscale model, pose, face fix, WD14. It adds what's missing and asks first where it should.
在你的電腦上跑的小伺服器：把提示詞套進工作流程送 ComfyUI、傳回進度和成品、存你的資料、送 Discord、解析圖片。|A small server on your computer: puts the prompt into a workflow for ComfyUI, relays progress and results, stores your data, posts to Discord and parses images.
真正畫圖的地方。墨池不碰模型本身，只把工作流程交給它、等它畫完。|Where the pictures are actually painted. Mochi never touches the models; it hands over a workflow and waits for the result.
底模、LoRA|Base models, LoRA
ComfyUI 裡的模型。底模決定畫風；LoRA 加角色、服裝、風格。在墨池的面板裡挑。|Models inside ComfyUI. The checkpoint sets the look; LoRAs add characters, outfits and styles. Pick them in Mochi's panel.
你的資料|Your data
使用次數、牌組、偏好角色、作品冊、出圖日誌、設定。所有裝置共用一份，搬家帶這個資料夾就好。|Usage counts, decks, favorite characters, gallery, history and settings. One copy is shared by all your devices; to move, take this folder.
卡面|Card art
每張牌的插畫。全年齡的從 GitHub 下載；其他的用你的 ComfyUI 烤（bake_card_art.py）。|The art on each card. General art downloads from GitHub; the rest is baked by your ComfyUI (bake_card_art.py).
選用|Optional
印好的圖照分級、角色、標籤分頻道送出去。不設就不送。|Finished pictures go to Discord channels by rating, character or tag. Nothing is sent unless you set it up.
按下抽並生圖|Press Draw & generate
池子交給引擎|The pool goes to the engine
每個字問規則|Each tag checks the rules
查詞庫|Look up the vocabulary
排好提示詞|The prompt is ready
送伺服器|Send to the server
套進工作流程|Fill in the workflow
載入底模、LoRA|Load the checkpoint and LoRA
邊畫邊傳預覽|Live previews while painting
寫進日誌、記次數|Log it and count usage
成品掛上牆|The result goes on the wall
你看到圖|You see the picture
（有設的話）送 Discord|Post to Discord (if set up)
原料合併成詞庫|Sources merge into the vocabulary
伺服器發給網頁|The server sends it to the pages
第一次準備：缺卡面就烤|First run: bake missing art
一張牌一張插畫|One picture per card
牌面上看得到|Shown on the cards
引擎照詞庫抽|The engine draws from the vocabulary
牌分七種花色，每種花色再分細分類。點一種花色看裡面有什麼。所有數字都是現在這份詞庫即時算的。|Cards come in seven categories, each split into subcategories. Click one to look inside. Every number is computed live from the current vocabulary.
張牌|cards
個細分類|subcategories
個互斥格|exclusive slots
張會附帶別張|cards that include others
詞庫是怎麼做出來的|How the vocabulary is built
原料|Sources
裡的原料、角色表、建議清單：一行一個字，寫它屬於哪裡、跟誰互斥、附帶什麼、哪些時代、哪些尺度。|source lists, the character table and suggestions: one tag per line, with its slot, exclusions, inclusions, eras and content levels.
合併|Merge
把原料併成一份，對 Danbooru 改名表，擋掉禁用字。|merges the sources into one file, applies Danbooru renames and drops banned tags.
中文名|Chinese names
補上每張的中文名。|adds each card's Chinese name.
卡面工作表|Card art jobs
算出每張牌的卡面提示詞；|works out each card's art prompt;
照它烤。|bakes from it.
互斥圖、加入日|Conflict map, dates added
誰跟誰不能同框的總表；每張牌第一次進詞庫的時間（卡冊排序用）。|A table of what can't appear together, and when each card first joined (used to sort the Card Book).
新字要先對 Danbooru（有沒有這個字、多少張圖），再用固定的五個種子試畫；畫不出來、畫錯、畫成小孩的不收。|New tags are checked on Danbooru first (does it exist, how many images), then test-rendered with five fixed seeds. Anything that won't render, renders wrong or looks like a child is rejected.
這是真的引擎：挑幾張牌放進池子、選分級，按「抽一張」。每個字照它是怎麼來的上色，滑鼠停上去看理由。|This is the real engine. Put a few cards in the pool, choose a rating and press Draw one. Each tag is colored by where it came from; hover to see why.
放進池子|Put in the pool
你放的牌先進場|Your cards go in first
池子裡的牌一定在，連它附帶的一起。|Cards in the pool always appear, along with what they include.
分級、尺度|Rating and content level
分級是上限；這一張抽一個尺度（活動、誘惑…）。|The rating is the ceiling; each picture draws one content level (Activity, Suggestive…).
沒指定就隨機挑一個，整張照那個時代。|Picked at random unless you set one; the whole picture follows that era.
幾個人、男女：決定哪些動作能用。|How many people, and who: this decides which actions are possible.
補骨架、補細節|Frame first, then details
髮長、瞳色、鏡頭、表情、場地、晝夜…每格補一張，再照「每段抽幾個」補細節。|Hair length, eye color, camera, expression, place, time of day… one card per slot, then details by the per-section counts.
互斥、規則、修補|Exclusions, rules, repairs
同一格只留一張；夜晚不配藍天、室內不配海浪；缺衣服就補一件。|One card per slot; no blue sky at night, no waves indoors; missing clothes get added.
排成提示詞|Build the prompt
人數在前、畫質在後，送 ComfyUI。|People first, quality tags last, then off to ComfyUI.
修補|Repair
畫質、評分詞|Quality and score tags
這一張沒有字被拿掉。|Nothing was dropped this time.
滑鼠停在字上看它從哪來。|Hover a tag to see where it came from.
你封鎖的|You blocked it
尺度不合|Wrong content level
分級擋掉|Blocked by rating
時代不合|Wrong era
人數不合|Wrong number of people
姿勢跟動作衝突|Pose conflicts with the action
場地跟動作衝突|Place conflicts with the action
運動跟場地不合|Sport doesn't fit the place
衣服層次不對|Clothing layers clash
內衣被蓋住|Underwear would be hidden
缺前提|Missing prerequisite
收尾整理|Final cleanup
修補拿掉|Removed by repair
被換掉|Replaced
一張圖只會有一種髮色、一種瞳色、一種髮長：同一格的牌「互斥」，新放的會把舊的換下來。有些牌放進來會「附帶」別張：夏日洋裝一定是洋裝。這兩件事都可以在墨池的規則裡關掉。|A picture has one hair color, one eye color, one hair length: cards in the same slot are exclusive, and a new one replaces the old. Some cards include others: a sundress is always a dress. Both can be switched off in the Ink Pool's rules.
互斥：點一個髮色放進池子|Exclusive: put a hair color in the pool
附帶：放一張會帶別張的牌|Included: place a card that brings others
互斥打開：同一格只留最新放的那張。|Exclusive is on: only the newest card in a slot stays.
互斥關掉：同一格的牌都留著。|Exclusive is off: every card in a slot stays.
池子裡有長髮。點紅髮，再點黑髮看看。|The pool has long hair. Click red hair, then black hair.
點上面一張牌|Click a card above
放回|Put back
最大的幾個互斥格|The largest exclusive slots
分級是上限：全年齡、敏感、情色、色情，往上一級才多開一批牌。尺度是這一張要多露：活動、誘惑、走光、性愛。時代決定場景和衣服：江戶抽木屐、和服，現代抽球鞋、地鐵站。|Rating is the ceiling: General, Sensitive, NSFW, Explicit, and each step up unlocks more cards. Content level is how much one picture shows: Activity, Suggestive, Exposure, Sexual. Era sets the places and clothes: Edo draws geta and kimono, Modern draws sneakers and subway stations.
分級是上限：全年齡、敏感、色情，往上一級才多開一批牌。尺度是這一張要多露：活動、誘惑、走光、性愛。時代決定場景和衣服：江戶抽木屐、和服，現代抽球鞋、地鐵站。|Rating is the ceiling: General, Sensitive, Explicit, and each step up unlocks more cards. Content level is how much one picture shows: Activity, Suggestive, Exposure, Sexual. Era sets the places and clothes: Edo draws geta and kimono, Modern draws sneakers and subway stations.
最安全的一級|The safest level
全年齡：大部分的牌都在這一級。|General: most cards live here.
穿著整齊，做事情：讀書、跑步、做菜。|Fully dressed, doing things: reading, running, cooking.
撩人但不露點：泳裝、睡衣、姿勢。|Alluring without nudity: swimsuits, sleepwear, poses.
衣服掀開、意外露出。只在敏感以上。|Clothes lifted, accidental exposure. Sensitive and up only.
只在色情分級。要兩個人以上的動作，人數不夠就不抽。|Explicit only. Actions that need two or more people are skipped when there aren't enough.
不是只靠一道牆：從詞庫到送出前，一共五層。任何一層擋到，那個字就到不了 ComfyUI。|Not one wall but five layers, from the vocabulary to the moment of sending. If any layer catches a tag, it never reaches ComfyUI.
未成年角色|Underage characters
不做成牌|Never a card
loli、shota、baby 這類未成年相關的字：詞庫認得、但永遠不做成牌，抽不到、釘不住；從別處貼上的提示詞也不收（貼上會說「不收」）。|Minor-related tags such as loli, shota and baby are known to the vocabulary but never become cards: they can't be drawn or pinned, and pasted prompts can't bring them in (pasting says they were rejected).
瞳色|Eye color
胸部大小|Breast size
連身服裝|One-pieces
鞋類|Footwear
腿上|Legwear
頭部配件|Headwear
手上|Hands
首飾|Jewelry
內衣上|Bras
內衣下|Panties
瀏海|Bangs
腰|Waist
手勢|Hand gestures
性愛動作|Sex acts
禁用角色|Blocked characters
個角色查過年齡：未滿 18、學生、外觀像兒童、真人，一律不能抽。卡冊打開「含禁用」只列名字，不能用。|characters were checked for age: anyone under 18, students, childlike looks and real people can never be drawn. The Card Book's blocked list shows names only; they can't be used.
新字要試畫|New tags are test-rendered
每個新字用五個種子試畫，畫成小孩的不收。|Each new tag is rendered with five seeds; any that come out looking like a child are rejected.
卡面提示詞|Card art prompts
每張有人物的卡面都寫 adult、mature female／male，負面詞擋 loli、child、teenage；兩人以上的不畫成全家福。|Every card with people says adult and mature female/male, with loli, child and teenage in the negative prompt; groups are never painted as family portraits.
送出前再查一次|Checked again before sending
伺服器送 ComfyUI 之前把整段提示詞再對一次禁用表，有就整張不送。|Before anything goes to ComfyUI, the server checks the whole prompt against the block list again and refuses the picture on any match.
頂欄的五個分頁，各管一件事。點一個看它能做什麼。|The five tabs at the top each do one job. Click one to see what it can do.
抽牌、生圖的主房間。|The main room for drawing cards and generating pictures.
一張牌一層墨，看清楚引擎補了什麼再印。|One card per layer of ink: see exactly what the engine added before printing.
每張牌的來歷。|The history of every card.
收藏的成品和每一次出圖。|Saved pictures and every generation.
丟一張圖，讀出它的標籤變成牌。|Drop in an image and turn its tags into cards.
七種花色翻牌，中英文都能搜；角色可以照作品分格。|Browse seven categories and search in Chinese or English; characters can be grouped by series.
點牌或拖進來＝每張圖都一定有。可以調份量（0.8～1.4）；互斥、附帶兩個開關。|Click or drag a card in and every picture has it. Adjust its weight (0.8–1.4); switches for Exclusive and Included.
偏好卡牌、牌組、貼上|Favorites, decks, paste
常用的牌攤在底部；整組存成牌組；貼一段別處的提示詞，詞庫有的變成牌。|Favorite cards sit along the bottom; save a set as a deck; paste a prompt from elsewhere and known tags become cards.
尺度、時代、人物、尺寸、姿勢參考；每段抽幾個、只補哪幾種；場景、職業、抽角色。|Content level, era, cast, size, pose reference; how many per section and which kinds to add; scenes, jobs, random characters.
抽|Draw
一次幾張、無限抽（可設張數停）、同一個人、只抽牌不生圖、固定種子。|How many at once, continuous drawing (with an optional stop count), same person, draw without generating, fixed seed.
每張的牌攤開看；撤下、收藏、照這張再印；Hires 放大、修臉；選 LoRA、底模、工作流程。|See each picture's cards; remove, save or print again; Hires upscale and face fix; choose LoRA, checkpoint and workflow.
放的牌照花色疊進六列；灰色的影子是引擎補的。|Your cards stack into six rows by category; gray shadows are what the engine added.
四張試印|Four proofs
同一個種子抽四組提示詞，加一張牌四組一起重抽，差在哪一眼看出來。|Four prompts from the same seed; add a card and all four redraw, so the difference is plain to see.
付印、晾紙|Print and hang
挑一組付印；印好的掛在晾紙繩上。|Pick one to print; finished prints hang on the line.
三十組常用的組合，一按就放好。|Thirty common combinations, placed in one click.
自己的規則|Its own rules
規則、偏好卡牌跟墨池分開；附帶開關在規則面板。|Rules and favorites are separate from the Ink Pool; the Included switch is in the rules panel.
用過幾次|Usage counts
多到少、少到多、新到舊（加入日）；只看用過的。|Most to least, least to most, newest first (by date added); used cards only.
哪些牌常出好圖、哪些常被撤下（從出圖日誌算）。|Which cards often make keepers and which often get removed (from the history).
一張牌的詳情|Card details
你親手放幾次、引擎補幾次、用它做過的圖，帶去墨池。|How often you placed it, how often the engine added it, pictures that used it; take it to the Ink Pool.
最多 24 張待用的牌，一次帶走。|Up to 24 cards set aside to take along together.
成就、偏好角色、含禁用|Achievements, favorite characters, blocked
收集進度；常用角色；禁用角色只列名字。|Collection progress; characters you use; blocked characters by name only.
大圖、用了哪些牌；照時代、髮色、服裝、場景分輯，看相似的作品。|Large view and the cards used; browse by era, hair color, outfit or scene, and find similar pictures.
牌、份量、時代、種子、尺寸、底模、LoRA 一起帶回墨池。|Cards, weights, era, seed, size, checkpoint and LoRA all go back to the Ink Pool.
印過的每一張（沒收藏的也在）：時間、花多久、從哪一頁印的。|Every picture printed, saved or not: when, how long it took, and from which room.
模型成績單|Model report
每個底模、LoRA 印了幾張、收藏幾張、撤下幾張。|For each checkpoint and LoRA: how many printed, saved and removed.
拖進來、貼上、選檔；網頁先縮小再送。|Drag, paste or choose a file; the page shrinks it before sending.
ComfyUI 認出畫面裡的字；跑兩個門檻，分出「確定」和「可能」。|ComfyUI reads the tags in the picture at two thresholds, sorting them into Sure and Likely.
對詞庫|Match the vocabulary
詞庫有的變成牌、照花色排；沒有的列出來可以複製；不能用的字不收。|Known tags become cards sorted by category; unknown ones are listed to copy; disallowed tags are dropped.
挑好的牌帶去合成池或疊印台；解析設定可以換模型、門檻、不要的字。|Take the chosen cards to Pinned cards or the Fuse Bed; parse settings change the model, thresholds and excluded tags.
按下「抽並生圖」之後，一張圖會走過這幾站。|After you press Draw & generate, a picture passes through these stops.
伺服器把提示詞套進工作流程（底模、LoRA、尺寸、種子），交給 ComfyUI。同時印好幾張會排隊。|The server fills the prompt into a workflow (checkpoint, LoRA, size, seed) and hands it to ComfyUI. Several at once wait in line.
邊畫邊看|Watch it paint
ComfyUI 每一步的預覽即時傳回網頁；卡住、斷線會自己接回來，手機換頁也看得到進度。|ComfyUI's preview for every step streams back to the page. Stalls and dropped connections recover on their own, and a phone that switches pages still sees progress.
成品掛上牆。每張都記著「你放的牌」和「引擎補的牌」，可以單張撤下、收藏、照這張再印。|The result goes on the wall. Each one remembers your cards and the engine's, and can be removed, saved or printed again.
再加工|Touch-ups
Hires 放大、修臉（只重畫臉）、換底模重印，都從成品下面的按鈕。|Hires upscale, face fix (redraws only the face) and printing again with another checkpoint, from the buttons under each result.
記帳|Bookkeeping
每張圖寫進出圖日誌；用到的牌各加一次，卡冊就知道誰常出好圖。|Each picture goes into the history and every card used gets +1, so the Card Book knows which cards do well.
送出去|Send it out
設定了 Discord，就照分級、角色、標籤分頻道送過去。|With Discord set up, pictures go to channels by rating, character and tag.
每改一次，整套測試跑一遍再推上去。|Every change runs the full test suite before it ships.
段測試，同時跑約 16 分鐘：抽牌規則、互斥、分級、時代、伺服器、網頁畫面、英文版。|test stages, about 16 minutes in parallel: drawing rules, exclusions, ratings, eras, server, pages and the English version.
張固定種子的抽牌指紋：引擎的抽法一變就知道。|fixed-seed draw fingerprints: any change in how the engine draws shows up.
個 repo：墨池另外開源成 danbooru_tag_mochi，每次同步、在 Windows、Mac、Linux 上自動測。|repositories: Mochi is also open source as danbooru_tag_mochi, synced every time and tested automatically on Windows, Mac and Linux.
看懂了，就去試一次。|Got it? Go try it.
去墨池|Go to the Ink Pool
看教學影片|Watch the tutorial
讀不到詞庫：請用啟動檔開（start.bat），不要直接點 HTML。|Couldn't load the vocabulary. Open Mochi with the launcher (start.bat), not by double-clicking the HTML file.
長期常用的單張牌，不限張數。|Long-term favorite cards, as many as you like.
點字盒裡的牌加進來。|Click library cards to add them.
點卡冊裡的牌加進來。|Click cards in the book to add them.
點卡冊裡的牌加進來，再點一次拿掉|Click cards in the book to add them; click again to remove
這張是禁用角色，不能帶去墨池，也不能加進偏好卡牌。|This character is blocked. It can't go to Ink Pool or into your favorite cards.
送墨池|Sent
禁用角色不能加進偏好卡牌|Blocked characters can't be added to favorite cards
加進偏好卡牌（再按一次拿掉）|Add to favorite cards (press again to remove)
送去墨池合成池，留在卡冊繼續挑（再按一次拿回來）|Send to the Ink Pool mix and keep browsing (press again to take it back)
長期常用的牌放進偏好卡牌（墨池底下那排）|Keep long-term favorites in your favorite cards (the row at the bottom of Ink Pool)
從偏好卡牌拿掉|Remove from favorite cards
打開、收起偏好卡牌|Open or close favorite cards
用過幾次、戰績、用它做過的圖都在這裡；可以帶去墨池，或加進偏好卡牌。|See usage, performance and images for this card. Send it to Ink Pool or add it to your favorite cards.
偏好卡牌、送去墨池|Favorite cards and sending to Ink Pool
牌上的 ＋ 把牌送去墨池合成池，人留在這裡繼續挑。展開底下的偏好卡牌時，點牌就收進長期常用的那一排（跟墨池同一份）。|+ on a card sends it to the Ink Pool mix while you keep browsing. With favorite cards open below, clicking a card adds it to that long-term row (shared with Ink Pool).
＋ 送去墨池、偏好卡牌|+ to Ink Pool, favorite cards
＋ 送牌去墨池合成池，留在卡冊繼續挑；展開偏好卡牌時點牌收進托盤（跟墨池同一份）。|+ sends a card to the Ink Pool mix while you stay in the book; with favorite cards open, clicking a card adds it to the tray (shared with Ink Pool).
把偏好卡牌存成牌組，或把牌組換成偏好卡牌|Save favorite cards as a deck, or load a deck as favorite cards
貼一段提示詞，詞庫有的變成偏好卡牌|Paste a prompt; cards in the lexicon become favorite cards
社群|Community
加入墨池的 Discord 伺服器、GitHub|Join the Ink Pool Discord server, or visit GitHub
加入墨池的 Discord？|Join the Ink Pool Discord?
墨池有一個 Discord 伺服器，要不要一起來？|Ink Pool has a Discord server. Want to join us?
墨池的 Discord 伺服器，歡迎加入。|The Ink Pool Discord server. Come say hi.
分享你印的圖、看別人怎麼配牌|Share your prints and see how others pick cards
問用法、回報問題，有人會回|Ask questions or report bugs, and someone will answer
許願想要的牌、規則、功能|Request cards, rules and features
新版、新卡面第一時間公告|Hear about new versions and card art first
原始碼在 GitHub：|Source code on GitHub: 
之後想加入：按頂欄的「社群」。|To join later, press Community in the header.
看看墨池的介紹頁 →|See the Ink Pool intro page →
之後再說|Maybe later
加入 Discord|Join Discord
複製連結|Copy link
邀請連結複製好了|Invite link copied
複製不了：請手動選取網址|Could not copy. Select the link by hand.
加入社群|Join the community
頂欄的「社群」：加入墨池的 Discord 伺服器，分享作品、問用法、回報問題、許願新牌都在那裡；原始碼在 GitHub。|Community in the header opens the Ink Pool Discord server. Share prints, ask questions, report bugs and request cards there. The source code is on GitHub.
介紹|About
墨池：把 Danbooru 標籤變成一副有插畫的牌，挑幾張，引擎照規則補齊，送進你自己的 ComfyUI 畫。免費、開源，有 Discord 社群。|Ink Pool turns Danbooru tags into an illustrated deck. Pick a few cards, let the engine fill in the rest and render with your own ComfyUI. Free, open source, with a Discord community.
這一頁|On this page
開始用|Get started
免費|Free
開源|Open source
在你自己的電腦上跑|Runs on your own computer
把 Danbooru 標籤|Turn Danbooru tags
變成|into
一副牌|a deck of cards
挑幾張你想要的牌，其他的交給引擎照規則補齊，排成一段提示詞，送進你自己的 ComfyUI 畫出來。|Pick a few cards you want. The engine fills in the rest by its rules, writes the prompt and sends it to your own ComfyUI.
張牌，每張都有中文名和一張插畫。|cards, each with a name and its own illustration.
手機也能用|Works on phones too
墨池的數字|Ink Pool in numbers
個角色|characters
個房間|rooms
開源，免費|Open source and free
每個房間做一件事，牌可以在房間之間帶來帶去。|Each room does one job, and cards travel between rooms.
放幾張牌，按一下「抽並生圖」：引擎補齊其餘的牌，送 ComfyUI 畫。成品掛在牆上，可以收藏、放大、修臉、照這張再印。|Pin a few cards and press Draw & generate. The engine fills in the rest and ComfyUI renders it. Prints hang on the wall, ready to save, upscale, fix faces or print again.
一張牌一層墨，照花色疊進卡池。先看四張試印的提示詞，挑一張再付印。|One card, one layer of ink, stacked by category. Compare four proof prompts, pick one, then print.
每張牌用過幾次、出過哪些好圖；收集進度和成就，喜歡的牌收進偏好卡牌。|How often each card was used and which prints it made. Collection progress, achievements, and a tray for your favorite cards.
收藏的、印過的每一張：大圖、用了哪些牌、哪個模型，一鍵帶回墨池再印。|Every saved and printed image, with its cards and model. Send any of them back to Ink Pool in one click.
丟一張圖進來，認出畫面裡的標籤，詞庫有的變成牌，帶去合成池或疊印台。|Drop in an image. Tags found in it become cards you can take to the pool or Fuse Bed.
不是亂抽|Not just random
引擎每抽一個字，都先問過規則。|Every tag the engine draws is checked against the rules first.
懂畫面|It understands the picture
一張圖只有一種髮色；雙馬尾帶出髮飾；夜景不配陽光；室內不下雨。互斥、附帶、時代、白天黑夜都有規則。|One hair color per image. Twintails bring hair ties. No sunlight at night, no rain indoors. Conflicts, dependencies, eras and time of day all have rules.
分級分得清|Clear ratings
全年齡、敏感、情色、色情四段，再配尺度。跟未成年有關的字一律擋掉，不會抽到、也送不出去。|General, Sensitive, NSFW and Explicit, plus content levels. Anything related to minors is blocked: never drawn and never sent.
全年齡、敏感、色情三段，再配尺度。跟未成年有關的字一律擋掉，不會抽到、也送不出去。|General, Sensitive and Explicit, plus content levels. Anything related to minors is blocked: never drawn and never sent.
你的電腦、你的模型|Your computer, your models
連你自己的 ComfyUI：底模、LoRA、放大、修臉、姿勢參考都在面板裡挑。資料只存在你的電腦上。|It drives your own ComfyUI. Choose checkpoints, LoRAs, upscaling, face fixes and pose references in the panels. Your data stays on your computer.
手機也能印|Print from your phone
走 Tailscale 連回家裡那台，躺在床上挑牌，電腦在書桌上畫。|Connect to your home PC over Tailscale. Pick cards from bed while the desktop renders.
一起來玩|Come hang out
有問題、有好圖、有想要的牌，都歡迎來。|Questions, great prints, card requests: all welcome.
加入 Discord 伺服器|Join the Discord server
在墨池裡也找得到：頂欄的「社群」。|Inside Ink Pool, it is under Community in the header.
GitHub 開源|Open source on GitHub
程式碼用 GPLv3 授權，誰都可以看、可以改。更新紀錄、卡面包也都在這裡。|The code is GPLv3, so anyone can read and change it. Release notes and card art packs live here too.
看原始碼|View source
下載最新版|Download the latest
回報問題|Report a bug
三步開始|Three steps to start
第一次準備的東西（卡面、模型）伺服器會在背景補，網頁上一項項看得到。|First-run downloads such as card art and models happen in the background, and the page shows each one.
裝好 ComfyUI|Install ComfyUI
墨池不碰模型本身，只把工作流程交給 ComfyUI 畫。底模推薦 WAI-Illustrious。|Ink Pool never touches the models. It hands workflows to ComfyUI. WAI-Illustrious is the recommended checkpoint.
下載墨池|Download Ink Pool
在 GitHub 按 Code → Download ZIP，或用 git：|On GitHub, press Code → Download ZIP, or use git:
雙擊 start.bat|Double-click start.bat
它開一個小伺服器、打開瀏覽器。第一次來會問你要不要加入 Discord，再帶你走一遍導覽。|It starts a small server and opens your browser. On the first visit it asks whether you want to join Discord, then offers a tour.
打開墨池|Open Ink Pool
看介紹影片|Watch the intro film
卡面、字型、第三方程式庫各自授權|Card art, fonts and third-party libraries keep their own licenses
自製|Custom
存檔|Save
把墨池裝成 App？|Install Mochi as an app?
有自己的視窗和桌面圖示，不用每次開瀏覽器。之後也可以按頂欄的「安裝成 App」。|It gets its own window and desktop icon, no browser needed. You can also use “Install app” in the top bar later.
頂欄的「安裝成 App」：裝好後墨池有自己的視窗、桌面和開始選單的圖示，右鍵圖示可以直接開各個房間；伺服器照樣要開著。|“Install app” in the top bar: Mochi gets its own window and a desktop / Start menu icon; right-click the icon to open any room. The server still needs to be running.
安裝成 App|Install app
裝成一個應用程式：有自己的視窗、桌面圖示，不用每次開瀏覽器|Install as an app: its own window and desktop icon, no browser needed
裝好了：以後從桌面或開始選單的「墨池」打開，有自己的視窗。|Installed: open “Mochi” from your desktop or Start menu for its own window.
權重|Weight
種子要是數字（最多 15 位數，留空＝隨機）|The seed must be a number of up to 15 digits (empty = random)
種子太大了（最多 15 位數）|The seed is too large (at most 15 digits)
自製牌|Custom card
找牌：紅髮、kimono…（Enter 加第一張）|Find cards: red hair, kimono… (Enter adds the first)
這一格沒有牌。|No cards here.
分類|Categories
或做成一張自製牌（可以調權重、加詞庫沒有的字）|Or make it a custom card (weights, words outside the lexicon)
帶去墨池|Take to Ink Pool
新增自製牌|New custom card
這張自製牌還沒存|This custom card isn't saved
繼續編輯|Keep editing
貼上分享碼|Paste share code
還沒有自製牌|No custom cards yet
讀不到自製牌|Couldn't load custom cards
網路斷了，或伺服器沒開。讀到了就會自己出現。|The network dropped or the server is not running. They'll appear once it's back.
把常用的幾張牌（可以調權重）加上詞庫沒有的字，包成一張自己的牌；墨池、疊印台放進去就是那幾張。|Bundle cards you use together (with weights) plus words the lexicon lacks into one card of your own. Put it in the Ink Pool or Fuse Bed and you get those cards.
名字，例如：法琳海邊|Name, e.g. Falin at the beach
名字|Name
編輯方式|Editing mode
貼提示詞|Paste prompt
貼上一整串提示詞，用逗號分開：1girl, beach, (huge breasts:1.2), sparkle eyelashes|Paste a whole prompt, comma-separated: 1girl, beach, (huge breasts:1.2), sparkle eyelashes
詞庫有的變成牌，對不到的放進「詞庫外」；權重括號 (tag:1.2) 會讀進來。|Words in the lexicon become cards; the rest go under “Not in lexicon”. Weights like (tag:1.2) are kept.
卡面種子|Card art seed
烤卡面預覽|Bake art preview
重烤|Bake again
從填入重新產生|Rebuild from Fill
填入|Fill
送去生圖的|What gets generated
只拿來烤這張牌的插畫|Only used to bake this card’s art
放牌進來|Add cards
這張牌|This card
找不到。打的字詞庫沒有的話，可以切到「貼提示詞」直接打進來。|Nothing found. If the word isn’t in the lexicon, switch to “Paste prompt” and type it there.
這個花色沒有牌。|No cards in this category.
一張自製牌最多 20 張牌|A custom card holds at most 20 cards
詞庫外|Not in lexicon
詞庫外：引擎不會檢查|Not in lexicon: the engine won’t check it
貼上提示詞，這裡就會列出拆好的牌。|Paste a prompt and the cards it contains show up here.
從左邊點牌加進來，或切到「貼提示詞」。|Pick cards on the left, or switch to “Paste prompt”.
詞庫外的字沒辦法確認分級：請自己確定它真的是全年齡。|Words outside the lexicon can’t be rated: make sure they really are all-ages.
手動改過|Edited
自動|Auto
卡面跟填入不一樣了：要的話按「從填入重新產生」，改完重烤一次。|Card art no longer matches Fill: press “Rebuild from Fill” if you want, then bake again.
還沒有卡面|No card art yet
至少要有一張牌或一個字|Add at least one card or word
卡面還在烤|Card art is still baking
種子要是數字（留空＝隨機）|The seed must be a number (empty = random)
烤好了：這是預覽，按「存檔」才會換上。|Baked: this is a preview; it replaces the art when you press Save.
ComfyUI 沒開：先用拼貼卡面，之後再回來烤。|ComfyUI isn’t running: the card uses a collage for now; bake later.
烤失敗了：|Baking failed: 
複製不了：請自己選起來複製|Couldn’t copy: select it and copy it yourself
把分享碼貼在這裡（mochi-card: 開頭）|Paste the share code here (starts with mochi-card:)
墨池、疊印台放進去，就是裡面這幾張牌（照樣補其他段、照樣檢查互斥）；詞庫外的字接在提示詞裡。|In the Ink Pool or Fuse Bed this card is the cards inside (other sections still fill, conflicts still apply); words outside the lexicon are added to the prompt.
複製分享碼|Copy share code
一行文字，貼到 Discord 給別人；對方在卡冊「自製」按「貼上分享碼」就拿到同一張|One line of text to post on Discord; others press “Paste share code” under Custom in the Card Book to get the same card
分享碼複製好了：貼給別人，對方在卡冊「自製」按「貼上分享碼」|Share code copied: send it, and they press “Paste share code” under Custom in the Card Book
複製這段分享碼|Copy this share code
不是自製牌的分享碼（要是 mochi-card: 開頭）|Not a custom card share code (it starts with mochi-card:)
分享碼壞掉了，請整段重新複製|The share code is broken; copy the whole thing again
去卡冊編輯|Edit in Card Book
拆開|Split
裡面的牌留在池子裡，變成一張張的牌|The cards inside stay in the pool as separate cards
裡面|Inside
放進合成池就是裡面這幾張牌：照樣補其他段、照樣檢查互斥；詞庫外的字接在提示詞裡。|In the mix this card is the cards inside: other sections still fill, conflicts still apply; words outside the lexicon are added to the prompt.
做成自製牌|Make custom card
把這張用到的牌包成一張自製牌（到卡冊編輯）|Bundle this image’s cards into a custom card (edit it in the Card Book)
把這件用到的牌包成一張自製牌（到卡冊編輯）|Bundle this work’s cards into a custom card (edit it in the Card Book)
把這組牌包成一張自製牌（到卡冊編輯）|Bundle this deck into a custom card (edit it in the Card Book)
存成自製牌|Save as custom card
沒做成自製牌：瀏覽器存不了資料。先複製提示詞，再到卡冊新增自製牌、貼上。|Custom card not made: your browser can't save. Copy the prompt, then paste it into a new custom card in Card Book.
沒做成自製牌：瀏覽器存不了資料。要留的牌先存成牌組。|Custom card not made: your browser can't save. Save the cards you want to keep as a deck first.
沒做成自製牌：瀏覽器存不了資料。這個牌組還在，沒有變。|Custom card not made: your browser can't save. This deck is still here, unchanged.
自製牌要有名字|A custom card needs a name
卡面提示詞是空的|The card art prompt is empty
找不到這張自製牌|Custom card not found
自製牌最多 300 張，先刪掉一些|You can have at most 300 custom cards; delete some first
詞庫外的字太多了（最多 12 個、300 字）|Too many words outside the lexicon (at most 12, 300 characters)
分級要是全年齡、敏感或色情|Rating must be all-ages, sensitive or explicit
儲存中…|Saving…
已儲存|Saved
存檔失敗 · 重試|Save failed · Retry
空的，本輪不使用|Empty · not used this round
已存，下一張就用這串。|Saved. The next image uses it.
連不上伺服器|Can’t reach the server
要用哪一份|Which copy to use
只有這顆底模|Only this model
只有這套工作流程|Only this workflow
只有這套工作流程用這一份。|Only this workflow uses this copy.
只有這顆底模用這一份；同一家的其他底模照樣跟著家族。|Only this model uses this copy. Other models in the family still follow the family.
怎麼改|How to edit
在預設上加減|Edit the default
整串自己寫|Write your own
預設的負面詞：點一下劃掉，再點一下恢復|Default negative words: tap one to strike it out, tap again to restore it
點一下劃掉（不送這個字）|Tap to strike it out (it won’t be sent)
已劃掉，點一下恢復|Struck out. Tap to restore
加字後按 Enter，逗號隔開可加多個|Add a word, press Enter (commas for several)
加負面詞|Add negative words
整串負面詞|Full negative prompt
用逗號分開，例如 worst quality, bad hands|Separate with commas, e.g. worst quality, bad hands
一定會加上、不能拿掉的字|Always added, can’t be removed
防未成年：|Blocks minors: 
選全年齡時另外補：|Also added for General: 
選敏感時另外補：|Also added for Sensitive: 
防未成年的字本來就一定會加上。|Words that block minors are always added already.
這些字已經在裡面了。|Those words are already in the list.
群組|Groups
卡片群組|Card groups
勾了好幾組時|When several are checked
勾了好幾組時怎麼抽|How to draw when several are checked
整組一起|One group per image
混著抽|Mix them
每張圖先挑一組，再從那組裡抽：同一張不會把兩組拆開來混。開「同一個人」時，第 2 張起長相沿用第 1 張那組。|Each image picks one group first, then draws from it, so two groups never mix in one image. With “Same character” on, images 2 and on keep the first image’s appearance group.
勾到的組合在一起抽：變化最多，會跨組混搭。|All checked groups are drawn as one pool: the most variety, mixing across groups.
到卡冊管理群組|Manage groups in the Card Book
存成群組|Save as group
取個名字|Name it
群組名字|Group name
群組名字（直接改）|Group name (edit here)
讀取群組…|Loading groups…
讀不到群組：網路斷了，或伺服器沒開|Couldn't load groups: the network dropped or the server is not running
讀不到群組 · 重試|Couldn't load groups · Retry
· 讀不到，按這裡重試|· Couldn't load. Click to retry
群組讀到了|Groups loaded
空的|Empty
空|Empty
空的群組|Empty group
其餘被花色、分類或搜尋篩掉|The rest are filtered out by category, subcategory or search
把禁用角色也列出來（不能帶去墨池）|Also list blocked characters (they can't go to Ink Pool)
抽的角色都跟釘的角色同一部作品；沒釘就先挑一部人數、性別湊得齊的（要開「抽角色」）|Drawn characters all come from the pinned character's series; with none pinned, one series that fits the cast is picked first (needs Draw characters on)
暫時讀不到|Can't load now
圖暫時讀不到（ComfyUI 沒開？），開好就會自己出現。|Images can't load right now (is ComfyUI off?). They'll appear once it's running.
這件作品已在別處刪掉。|This work was already deleted somewhere else.
這件作品的存檔壞了，已改名留著。可以再收藏一次。|This work's save file is damaged and was kept under a new name. You can save it again.
匯入檔裡有一件不是配方。|One item in the import is not a recipe.
整組|Whole group
這組有哪些小分類|Subcategories in this group
加牌|Add cards
在墨池用這組|Use in Mochi
這組還是空的：按「加牌」挑幾張進來。|This group is empty. Press “Add cards” to pick some.
＋ 新群組|＋ New group
這組的牌在現在的設定下都抽不到（分級、性別、時代）|None of these cards can be drawn with the current settings (rating, gender, era)
改好名字了|Renamed
群組要有名字|A group needs a name
不認得的類別|Unknown category
這些牌不屬於這個類別|These cards don't belong to this category
詞庫裡沒有這些牌（自製牌還不能放進群組）|These cards aren't in the lexicon (custom cards can't join groups yet)
群組的類別不能改|A group's category can't be changed
這個群組剛在別的地方改過，已經換成最新的那份|This group was just changed elsewhere; showing the latest version
這個群組已經在別的地方刪掉了|This group was deleted elsewhere
找不到這個群組|Group not found
群組清單讀不到：勾了群組的這一輪先不抽。確認伺服器開著再試一次。|Couldn't load the group list, so this round with groups checked wasn't drawn. Check that the server is running and try again.
群組清單讀不到：勾了群組的這一輪先不抽，無限抽也先停下。確認伺服器開著再試一次。|Couldn't load the group list, so this round with groups checked wasn't drawn and Continuous stopped. Check that the server is running and try again.
印製進度|Generation progress
展開|Expand
回到全部的牌|Back to all cards
改群組要先讀到最新的那份，請再試一次|Load the latest version of this group first, then try again
管的格子：|Slots it controls: 
（其他照常抽）| (the rest draw as usual)
勾了的組管：|Checked groups cover: 
墨池伺服器還沒有 AI 助手：請把墨池伺服器的視窗關掉再重開|Ink Pool's server doesn't have the AI assistant yet. Close the server window and start it again.
理解中|Understanding
查詢中|Looking up
操作中|Working
等待確認|Waiting for you
操作完成|Done
已回覆|Answered
部分完成|Partly done
操作失敗|Failed
實驗功能|Experimental features
AI 助手設定|AI assistant settings
實驗功能關了：聊天室收起，還沒執行的助手操作都取消|Experimental features off: the chat is closed and pending assistant actions were cancelled
實驗功能開了：頂欄多了一顆朱色印章（墨池助手），字盒、合成池多了「問助理」|Experimental features on: a red seal (Ink Pool assistant) is in the header, and the library and pool have “Ask the assistant”
墨池助手（Ctrl+/）|Ink Pool assistant (Ctrl+/)
AI 助手（聊天室）|AI assistant (chat)
內建生圖引擎（ComfyUI 沒開時自動用）|Built-in image engine (used when ComfyUI is off)
卡片群組：長相、服裝、姿勢、場景、角色各自可以建好幾組牌，墨池抽牌時選要從哪幾組抽。按「＋」建一組，再點牌加進去。|Card groups: build several groups each for appearance, clothing, pose, scene and characters, then choose in Mochi which groups to draw from. Press “＋” to make one, then tap cards to add them.
勾了的群組：抽角色只從這幾組裡抽（照「人物」的性別，一張最多三個）。釘的角色不受影響；勾的組裡沒有那個性別的角色，那個人就是一般人物。|Checked groups: characters are drawn only from them (following the Cast genders, up to three per image). Pinned characters are not affected; if the checked groups have no character of a needed gender, that person stays generic.
還沒有偏好角色：在字盒、卡冊按角色牌的愛心加進來|No favorite characters yet: press the heart on a character card in the library or the Card Book
這組的角色在現在的設定下都抽不到（分級、性別）|None of this group's characters can be drawn with the current settings (rating, gender)
每張圖先挑一組，這張的角色都從那組出：適合要同框的陣容（例如同一部作品的三人組）。|Each image picks one group first and takes all its characters from it: good for casts that belong together (say, a trio from one series).
勾到的組合成一個池子：不同組的角色可能同框。|The checked groups form one pool: characters from different groups can share an image.
其他作品|Other series
從群組抽|Draw from groups
抽角色時只從勾的群組抽：偏好角色、你在卡冊建的角色群組|Characters are drawn only from the checked groups: your favorite characters and the character groups you built in the Card Book
顯存|VRAM
卸載顯存|Free VRAM
每段張數加起來|Total across sections
可用|Free
使用率|Load
溫度|Temperature
用掉的包含其他程式。卸載後，下一張圖要重新載入模型。|In use includes other apps. After freeing, the next image has to load the model again.
卸載中…|Freeing…
正在畫的這張畫完就卸載|VRAM will be freed after the current image finishes
顯存裡沒有模型可以卸載了|No models left in VRAM to free
內建引擎預熱|Built-in engine warm-up
開好了，可以生圖了|Ready. You can generate images now.
內建引擎沒開起來，紀錄在 data/engine.log|The built-in engine did not start. See data/engine.log
正在用內建引擎：這項是裝進 ComfyUI 的，ComfyUI 開了會接著準備|Using the built-in engine: this goes into ComfyUI, so it will be set up once ComfyUI starts
打開後，ComfyUI 沒開或當掉時，墨池會自己在背景開內建引擎生圖（SDXL 底模＋LoRA，高清修復也行；不開放修臉、姿勢參考，其他底模家族還是要 ComfyUI）；ComfyUI 開了就換回去。有 ComfyUI 的要先開過一次，墨池才知道借用哪個 Python；沒有的，準備面板會問要不要下載內建引擎。|When ComfyUI is off or has crashed, Mochi starts its built-in engine in the background and renders with it (SDXL checkpoints and LoRAs, hires fix included; face fix and pose reference are not offered, and other model families still need ComfyUI). It switches back once ComfyUI is running. If you have ComfyUI, start it once so Mochi knows which Python to borrow; if not, the setup panel offers to download the built-in engine.
內建引擎支援 SDXL 底模＋LoRA 和高清修復；不開放修臉、姿勢參考，其他底模家族要開 ComfyUI。ComfyUI 一開，墨池會自動換回去。|The built-in engine supports SDXL checkpoints, LoRAs and hires fix. Face fix and pose reference are not offered; other model families need ComfyUI. Mochi switches back as soon as ComfyUI is running.
內建引擎找不到放大模型：深度 Hires 做不了，快速 Hires 可以用|The built-in engine has no upscale model: deep hires is unavailable, quick hires still works
Comfy 未連，內建引擎預熱中|Comfy offline, warming up the built-in engine
內建引擎開好了|Built-in engine ready
正在找 ComfyUI|Looking for ComfyUI
沒開的話，換內建引擎上場|If it is off, the built-in engine steps in
ComfyUI 接上了|ComfyUI connected
可以生圖了|Ready to generate
內建引擎開好了，可以生圖了|The built-in engine is ready. You can generate images now.
開啟引擎|Starting the engine
開啟 Python|Starting Python
載入 PyTorch、偵測顯示卡|Loading PyTorch and detecting the GPU
載入生圖節點|Loading the image nodes
準備接圖|Getting ready for images
LoRA 介紹與預覽圖（Civitai）|LoRA details and previews (Civitai)
補|Fill in
算 LoRA 的指紋…|Fingerprinting the LoRAs…
補資料失敗，詳情在 data/setup.log|Could not fill in the details. Details are in data/setup.log
不再問（刪掉 .no-civitai-fetch 就會再問）|Will not ask again (delete .no-civitai-fetch to be asked)
正在下載 Hires 放大模型…|Downloading the hires upscale model…
內建生圖引擎開了，但這台還沒有可以跑內建引擎的環境：先開一次 ComfyUI（墨池會記下它的 Python），或等準備面板問要不要下載內建引擎|Built-in engine on, but this computer has nothing to run it yet: start ComfyUI once (Mochi remembers its Python), or wait for the setup panel to offer downloading the built-in engine
內建引擎已連（點一下看顯示卡）|Built-in engine connected (click to see the GPU)
Comfy 未連，內建引擎沒開起來|Comfy offline, the built-in engine did not start
讀不到內建引擎的狀態：伺服器沒回應|Could not read the built-in engine status: the server did not respond
使用中（ComfyUI 沒開）|In use (ComfyUI is off)
啟動中|Starting
沒開起來|Did not start
沒在跑（ComfyUI 開著時用 ComfyUI）|Not running (ComfyUI is used while it is on)
原因|Reason
顯示卡|GPU
顯示卡記憶體|Video memory
讀不到（引擎沒有回報）|Unknown (the engine did not report it)
借用的 Python|Borrowed Python
模型（讀 ComfyUI 的）|Models (read from ComfyUI)
模型資料夾|Model folder
內建引擎不開放修臉：要修臉請開 ComfyUI|Face fix is not offered on the built-in engine: start ComfyUI to fix faces
內建引擎不開放姿勢參考：要用姿勢參考請開 ComfyUI|Pose reference is not offered on the built-in engine: start ComfyUI to use it
找不到可以跑內建引擎的 Python（先開一次 ComfyUI 讓墨池記下來）|No Python that can run the built-in engine was found (start ComfyUI once so Mochi can remember it)
內建生圖引擎開了：ComfyUI 沒開時會自動改用它|Built-in engine on: it is used automatically when ComfyUI is off
內建生圖引擎關了|Built-in engine off
內建|Built-in
內建引擎已連（ComfyUI 沒開）|Built-in engine connected (ComfyUI is off)
打開後頂欄多一顆朱色印章（墨池助手），可以用一句話交代助手查牌、配牌、改規則、抽一輪。關掉就跟原本一模一樣，還沒執行的助手操作都會取消。|When on, a red seal (Ink Pool assistant) appears in the header: tell the assistant in one sentence to look up cards, pick cards, change rules or draw a round. When off, everything is exactly as before, and pending assistant actions are cancelled.
問助理|Ask the assistant
選一條連線讓助手用：這台電腦上的 Claude Code、Grok Build、Codex，或自己的 API 金鑰。|Choose a connection for the assistant: Claude Code, Grok Build or Codex on this computer, or your own API key.
就算是本機的 CLI，對話內容也會送到該家公司的雲端處理。金鑰只放在墨池伺服器上，網頁看不到。|Even with a local CLI, the conversation is processed in that company's cloud. API keys stay on the Ink Pool server; the page never sees them.
正在偵測這台電腦上的 CLI…|Looking for CLIs on this computer…
本機 CLI|Local CLIs
自己的 API|Your own API
相容 OpenAI 的自訂端點|Custom OpenAI-compatible endpoint
供應商|Provider
模型 ID（例如 gpt-5、claude-opus-5-5）|Model ID (e.g. gpt-5, claude-opus-5-5)
API Key（只送到墨池伺服器）|API key (sent only to the Ink Pool server)
Base URL（例如 https://example.com/v1）|Base URL (e.g. https://example.com/v1)
讀模型清單|Load models
用這組 API|Use this API
已存一把金鑰（留空就沿用）|A key is saved (leave empty to keep it)
讓手機、別台裝置也能用聊天室|Let phones and other devices use the chat
（用這台設定的帳號和額度。設定只有在這台電腦上能改）|(Uses this computer's account and quota. Settings can only be changed on this computer.)
重新偵測|Detect again
已登入|Signed in
沒登入|Not signed in
登入待確認|Sign-in unconfirmed
CLI 預設模型|CLI default model
用這個|Use this
已安裝|Installed
沒找到|Not found
不能用來聊天|Can't be used for chat
先存下這組設定，再送一則固定的小測試（可能用到一點額度）…|Saving these settings, then sending a fixed small test (may use a little quota)…
自訂 API|Custom API
預設模型|default model
新對話|New conversation
收起聊天室（Esc）|Close the chat (Esc)
收起聊天室|Close the chat
墨池助手|Ink Pool assistant
實驗|Beta
對話|Conversation
交代墨池助手…|Ask the assistant…
Enter 送出，Shift+Enter 換行|Enter to send, Shift+Enter for a new line
給助手的訊息|Message to the assistant
問意見只回答；說「幫我加入」「改成」「建立」「抽」才會動工作台。|Questions only get answers. Say “add”, “change to”, “create” or “draw” to change your workspace.
還沒選連線|No connection chosen
交代一件事，或問一個問題|Ask for something, or ask a question
助手讀的是你現在的合成池和規則，動手前會照你的話做，做了什麼都會列出來。|The assistant reads your current pool and rules, only acts when you ask, and lists everything it changed.
我現在有哪些牌？會抽幾張？|What cards do I have? How many will be drawn?
你覺得還可以加入哪些牌？|What other cards would you add?
幫我把適合海邊的服裝建立一個群組|Make a group of beach outfits for me
長相改成 3 張，這次只抽牌|Set appearance to 3 and just draw cards this time
看變更|Show change
保留原狀|Keep as is
已套用|Applied
還沒選連線：先到「AI 助手設定」選一條。|No connection yet: choose one in “AI assistant settings”.
助手的工具層還沒準備好（assistant-tools.js 讀不到）。|The assistant's tools aren't ready (assistant-tools.js couldn't be loaded).
讀你的訊息|Reading your message
連線中|Connecting
想一想|Thinking
這一輪的步驟太多，先停在這裡；要繼續就再交代一次。|Too many steps in one go, so it stopped here. Ask again to continue.
已停止。|Stopped.
上面打勾的步驟已經做了。|The checked steps above were already done.
已復原|Undone
那一塊現在不在畫面上|That part isn't on screen right now
重新整理時這一輪停了。|This turn stopped when the page reloaded.
設定：聲音、螢幕保護、實驗功能|Settings: sound, screensaver, experimental features
抽牌、放牌、印好時的音效|Sound effects when drawing, pinning and finishing prints
看螢幕保護|Preview screensaver
聲音|Sound
可讀檔、不能改|Can read files, can't change them
隔離：不能動電腦|Isolated: can't touch this computer
正在查看合成池和目前規則|Looking at the pool and the current rules
正在試算這幾張牌|Checking these cards
正在調整合成池|Updating the pool
正在調整各段補牌數|Updating the fill for each category
正在查看群組|Looking at card groups
正在抽這一輪|Drawing this round
正在處理|Working
墨池還沒準備好|Ink Pool isn't ready yet
沒有找到|No matches
搜尋字不能是空的|The search text is empty
搜尋筆數要介於 1 到 20|The result count has to be from 1 to 20
類別不對|That category isn't valid
一次要介於 1 到 50|Batch size has to be from 1 to 50
補牌數沒有要改的|The fills are already set that way
補牌數要介於 0 到 10|A fill has to be from 0 to 10
份量要介於 0.6 到 1.5|Weight has to be from 0.6 to 1.5
份量要是數字|Weight has to be a number
這幾張會動到已經釘上的牌。要套用嗎？|These cards would change cards that are already pinned. Apply it?
廢字簍裡的牌不能自動復原|Cards brought back from blocked cards can't be restored automatically
加入和移掉不能是同一張|Can't add and remove the same card
移掉和調份量不能是同一張|Can't remove a card and change its weight
沒有要改的項目|Nothing to change
未成年，墨池不畫|Underage: Ink Pool doesn't draw this
禁用角色，墨池不畫|Blocked character: Ink Pool doesn't draw this
合成池沒有要改的|The pool is already like that
調整了合成池|Updated the pool
這項確認已經失效|This confirmation is no longer valid
工作台已經變了，請先重新查看|The workspace changed. Look it up again first
墨池還沒準備好，這步先不做|Ink Pool isn't ready, so this step was skipped
已取消|Cancelled
不認識這個工具|Unknown tool
參數不對|Those arguments aren't valid
這一步沒有完成|This step didn't finish
這輪沒有抽到牌|Drew nothing this round
沒有生圖|No image was generated
群組名稱最長 40 字|A group name can be at most 40 characters
請寫群組名稱|Enter a group name
請至少放一張牌|Add at least one card
抽法不對|That draw mode isn't valid
這個類別沒有這組|That group isn't in this category
這些牌都不屬於這個類別|None of these cards belong in this category
群組勾選沒有要改的|The group selection is already like that
一次已經被改過，沒有復原|The batch size was changed since, so it wasn't restored
送出訊息|Send
有新回覆|New reply
這一批做完就能按|Available once this batch finishes
助手還在做事：這一批做完就能按|The assistant is still working. Try again once this batch finishes
查看位置|Show where
這張成品已移除|This image has been removed
沒做成|Didn’t go through
實驗功能關掉了，這項確認已經失效|Experimental features were turned off, so this confirmation is no longer valid
重新整理之後這項確認已經失效|This confirmation expired when the page reloaded
主機尚未允許這台裝置聊天|The host hasn’t allowed chat from this device
主機還沒允許這台裝置用聊天室：到主機的「AI 助手設定 → 讓手機、別台裝置也能用聊天室」打開，再按重新檢查。|The host hasn’t allowed chat from this device yet. On the host, open AI assistant settings → “Let phones and other devices use the chat”, then tap Recheck.
重新檢查|Recheck
檢查中…|Checking…
可以了：這台裝置能用聊天室了，再送一次。|All set: this device can use the chat now. Send again.
請傳這個類別要保留的完整 ID 清單|Provide the full list of group IDs to keep for this section
群組清單還沒讀到，請再試一次|The group list hasn’t loaded yet. Try again
讀取群組清單失敗，請再試一次|Couldn’t load the group list. Try again
已選|Selected
請先選一條連線。|Choose a connection first.
請填這組 API 的模型。|Enter a model for this API.
儲存|Save
儲存並測試|Save and test
這台不是主機，主機還沒開放聊天室。|This device isn't the host, and the host hasn't opened the chat.
請回到主機，打開「AI 助手設定 → 讓手機、別台裝置也能用聊天室」。|On the host, turn on “AI assistant settings → Let phones and other devices use the chat”.
主機還沒開放。打開之後再查一次。|The host hasn't opened it yet. Check again after turning it on.
這台用主機的連線：|This device uses the host's connection: 
主機已開放聊天室，但還沒選連線。|The host has opened the chat, but no connection is chosen yet.
連線和金鑰要在主機上改。|Change the connection and the key on the host.
尚未安裝或找不到執行檔。|It isn't installed, or the program couldn't be found.
這版 CLI 未能確認登入狀態。|This CLI version couldn't confirm whether you're signed in.
已查詢模型目錄，登入狀態仍待確認。|The model list loaded, but sign-in is still unconfirmed.
CLI 偵測逾時，請稍後再試。|CLI detection timed out. Try again in a moment.
CLI 的狀態讀取失敗。|Couldn't read this CLI's status.
找不到執行檔。|Couldn't find the program.
模型的本機工具、MCP 和斜線指令都已關閉。|This model's local tools, MCP and slash commands are off.
模型的本機工具、MCP 和網頁搜尋都已關閉（實測沒有任何工具）。|This model's local tools, MCP and web search are off (checked: it has no tools).
已停用 shell 工具並使用唯讀沙箱。這條連線的模型理論上能讀這台電腦的檔案（不能改）。|Shell tools are off and the sandbox is read-only. This connection's model can read files on this computer, but it cannot change them.
這套 CLI 尚未登入。請在主機登入後再試。|This CLI isn't signed in. Sign in on the host, then try again.
這個模型目前無法使用。請確認模型名稱與帳號權限。|This model can't be used right now. Check the model name and the account's access.
API 金鑰缺少、無效或權限不足。請檢查助理設定。|The API key is missing, invalid, or not permitted. Check the assistant settings.
等待模型回應逾時。請稍後再試。|Timed out waiting for the model. Try again in a moment.
模型服務暫時限制請求或額度用完了。請稍後再試，或查看帳號額度。|The model service is limiting requests, or the quota is used up. Try again later, or check the account quota.
模型回應的格式不完整或無法辨識。請重試或換一個模型。|The model's reply was incomplete or couldn't be read. Try again, or switch models.
回覆太長，被模型的長度上限切斷了。請把要求拆小一點再試。|The reply hit the model's length limit and was cut off. Try a smaller request.
模型不願意回答這個內容。請換個說法，或換一個模型。|The model declined to answer this. Rephrase it, or switch models.
對話超過這個模型能讀的長度。請清除對話後再試。|This chat is longer than the model can read. Clear the chat and try again.
目前連不上模型服務。請檢查連線設定後再試。|Can't reach the model service. Check the connection settings and try again.
已停止等待模型回應。|Stopped waiting for the model.
這項操作只開放給執行墨池的電腦。|Only the computer running Ink Pool can do this.
聊天內容太多了。每次最多 400 KB、200 則訊息，請先清除部分對話。|This chat is too large. Each turn allows 400 KB and 200 messages; clear some of it first.
跟墨池伺服器的連線中途斷了，這一段可能不完整。請再送一次。|The connection to the Ink Pool server dropped, so this part may be incomplete. Send it again.
跟墨池伺服器連不上。請確認墨池開著再試。|Can't reach the Ink Pool server. Make sure Ink Pool is open, then try again.
請填入有效的 API Base URL，網址裡不能帶金鑰或查詢參數。|Enter a valid API base URL. Don't put a key or a query in it.
API Base URL 請填 HTTP 或 HTTPS 網址，網址裡不能帶帳密。|The API base URL needs to be http or https, with no username or password in it.
API 金鑰的格式有誤，請重新貼上。|The API key isn't in a valid format. Paste it again.
聊天需要有效的系統提示、工具清單和至少一則訊息。|A chat needs a valid system prompt, a tool list and at least one message.
聊天工具的定義不完整，請重新開啟聊天室再試。|The chat tool definitions are incomplete. Reopen the chat and try again.
聊天訊息缺少有效內容。|A chat message has no valid content.
聊天記錄裡有對不上的工具結果。請清除對話後再試。|The chat history has a tool result that doesn't match any call. Clear the chat and try again.
聊天記錄裡有不完整的工具呼叫。|The chat history has an incomplete tool call.
聊天記錄裡有不完整或重複的工具呼叫。|The chat history has an incomplete or duplicate tool call.
聊天記錄裡有無效的角色或缺少工具結果。|The chat history has an invalid role or a missing tool result.
聊天記錄裡缺少工具結果。請清除對話後再試。|The chat history is missing a tool result. Clear the chat and try again.
聊天內容有無法讀取的字元或數值。|The chat contains characters or numbers that can't be read.
模型的回應太長，請縮短問題後再試。|The model's reply was too long. Shorten the question and try again.
模型送來的工具參數讀不懂，請重試。|Couldn't read the tool arguments the model sent. Try again.
模型提出了未定義或重複的工具呼叫，請重試。|The model made an unknown or duplicate tool call. Try again.
找不到所選的 CLI。請重新偵測或改用 API。|Couldn't find the selected CLI. Detect again, or use an API instead.
不認得這個模型家族|Unknown model family
kind 要是 lora 或 ckpt|kind must be lora or ckpt
讀不到原圖尺寸（要 PNG，而且檔頭要有 IHDR）|Could not read the size of the original image. It must be a PNG with a valid header
讀不到原圖尺寸（IHDR 的寬高是 0）|Could not read the size of the original image: its header says 0
hires 要是物件|hires must be an object
hires.mode 只收 quick、deep 或 face|hires.mode must be quick, deep or face
hires.image 只收 /api/image? 開頭|hires.image must start with /api/image?
hires.image 路徑不合法|hires.image is not a valid path
hires.image 的內容指紋不合法|hires.image has an invalid fingerprint
hires.scale 不是數字|hires.scale is not a number
先指定 Positive Prompt 要寫進哪個節點。|Choose which node the positive prompt goes into first.
沒有 bot token|No bot token
沒有頻道 ID|No channel ID
尺寸不對|Invalid size
ComfyUI 沒有裝 WD14 Tagger：在 ComfyUI Manager 搜「WD14 Tagger」（pysssss）安裝、重開 ComfyUI（或在解析設定改選內建 PixAI Tagger v1.0）|ComfyUI does not have the WD14 Tagger. Install “WD14 Tagger” (pysssss) from ComfyUI Manager and restart ComfyUI, or choose the built-in PixAI Tagger v1.0 in the analysis settings
助理請求的資料長度不正確。|The assistant request has the wrong length.
助理請求的資料還沒傳完。|The assistant request did not arrive in full.
請送出有效的 JSON 物件。|Send a valid JSON object.
沒有現成的卡面可以假裝|No existing card art to stand in
目前被環境變數 COMFY_API 鎖定，畫面存的值下次沒設環境變數才會生效。|The COMFY_API environment variable is in charge right now. The value saved here takes effect once that variable is not set.
跨站寫入已拒絕。|A write from another site was refused.
找不到這個助理功能。|That assistant feature does not exist.
看不懂要對頻道做什麼|Unknown channel action
缺少 name|name is missing
Content-Length 不對。|Wrong Content-Length.
JSON 太大（上限 5MB）|The JSON is too large (5 MB at most)
enabled 要是 true 或 false。|enabled must be true or false.
圖片路徑不合法。|Invalid image path.
limit、offset 要是數字|limit and offset must be numbers
limit、before 要是數字|limit and before must be numbers
這是一般 ComfyUI workflow，不是 API 格式。請在 ComfyUI 用「檔案 → 匯出工作流 (API)」再匯入。|This is a regular ComfyUI workflow, not the API format. In ComfyUI, use File → Export (API), then import that file.
不認得的改動|Unknown change
要是物件|This must be an object
tags 要是陣列|tags must be a list
tags 裡沒有一個是牌名|None of the tags is a card
群組 id 不對|Invalid group id
改動要是物件|Each change must be an object
ops 要是陣列|ops must be a list
一次送太多改動|Too many changes at once
要復原的群組不對|The group to restore is invalid
picks 要是物件|picks must be an object
預覽代號不對|Invalid preview id
配方 ID 不合法。|Invalid recipe id.
不是有效的配方 JSON。|This is not a valid recipe JSON.
配方版本太新，這個程式讀不了。|This recipe comes from a newer version that this copy of Mochi cannot read.
配方版本無法辨識。|Unknown recipe version.
checkpoint 路徑不合法。|Invalid checkpoint path.
配方 JSON 太大。|The recipe JSON is too large.
圖片太大或是空的。|The image is too large or empty.
縮圖不是 webp。|The thumbnail is not a WebP image.
一次匯入太多份。|Too many recipes in one import.
匯入檔太大。|The import file is too large.
匯入檔沒有配方。|The import file has no recipes.
分級要是清單|Ratings must be a list
scope 只能是 families、ckpts、workflows|scope must be families, ckpts or workflows
缺少要改的家族、底模或工作流程|The model family, checkpoint or workflow to change is missing
沒設定偏好路徑，也連不到 ComfyUI|No preferred folder is set, and ComfyUI can’t be reached
這台電腦現在沒有可以用的連線埠|This computer has no free port right now
不認得的註記|Unknown mark
缺工作編號|The job id is missing
entries 要是陣列|entries must be a list
前一輪這個工具未回報結果。請重讀工作台確認目前狀態。|This tool did not report a result last time. Read the workspace again to see its current state.
CLI 回傳的工具參數需要是 JSON 物件。|The tool arguments from the CLI must be a JSON object.
CLI 回傳的內容太長，請縮短問題後再試。|The CLI's reply was too long. Shorten the question and try again.
請先在助理設定選擇一個模型連線。|Choose a model connection in the assistant settings first.
請先在助理設定選擇或填寫模型名稱。|Choose or enter a model name in the assistant settings first.
請選擇助理的連線方式。|Choose how the assistant connects.
請選擇支援的模型供應商。|Choose a supported model provider.
助理設定檔的格式有誤，請先檢查存檔。|The assistant settings file isn't valid. Check the saved file.
允許遠端和清除金鑰的值應為開或關。|Allow-remote and clear-key must be on or off.
請選擇更新或清除金鑰。|Choose whether to update the key or clear it.
請先填入自訂服務的 API Base URL。|Enter the custom service's API base URL first.
模型清單太大，請直接填寫模型名稱。|The model list is too large. Type the model name instead.
讀不到模型清單，請檢查連線或直接填寫模型名稱。|Couldn't load the model list. Check the connection, or type the model name.
模型清單的分頁有誤，請直接填寫模型名稱。|The model list's pages didn't line up. Type the model name instead.
推理強度的值不對，請到助手設定重選。|That reasoning effort isn't valid. Choose it again in the assistant settings.
模型沒有回傳預期的測試工具呼叫，請換一個模型再試。|The model didn't return the expected test tool call. Try another model.
相關的牌|Related cards
Danbooru 上常一起出現|Often tagged together on Danbooru
Danbooru 說明|Danbooru wiki
看過的牌|Cards you viewed
上一張|Previous card
帶入相關牌|Add related cards
帶入相關牌…|Add related cards…
在 Danbooru 上常一起出現的|often tagged with it on Danbooru
相關度|Relatedness
最多|Up to
少一張|One fewer
多一張|One more
1 個點以上|1 dot or more
2 個點以上|2 dots or more
3 個點以上|3 dots
以上|+
讀取中…|Loading…
沒有符合的相關牌|No related cards match
帶入|Add
沒有可以帶入的|Nothing to add
補相關牌|Related fill
相關牌|Related
補相關|Related
●○○ 以上|●○○ or more
●●○ 以上|●●○ or more
補幾個點以上的相關牌|Minimum relatedness to add
最多補幾張相關牌|Most related cards to add
開：從合成池的牌找 Danbooru 上常一起出現的牌，照相關度由高到低補進這張圖（過不了規則的跳過）；成品上標「補相關」|On: add cards often tagged with your pool cards on Danbooru, most related first (skipping any the rules reject); results mark them "Related"
← 上一張|← Previous card
相關度：一格|Relatedness: one dot
相關度：兩格|Relatedness: two dots
相關度：三格|Relatedness: three dots
卡片群組（含每段勾的群組）|Card groups (and the groups ticked in each section)
出圖日誌|Image history
卡冊的使用次數|Card Book usage counts
自訂工作流程|Custom workflows
伺服器設定（ComfyUI 位址、負面提示詞、卡面提示詞）|Server settings (ComfyUI address, negative prompts, card art prompts)
config.json（埠、路徑等）|config.json (port, paths and so on)
舊版沒有|Not in the old install
新版都有了，不用補|This install already has them all
兩邊都有的設定用舊版的；要重開墨池才會套用|Settings in both take the old value; restart Mochi to apply
兩邊都有的設定用舊版的|Settings in both take the old value
卡面正在下載或烘焙，等它做完再搬卡面|Card art is downloading or baking; move card art after it finishes
從舊版搬資料|Move data from an old install
偵測|Detect
偵測中…|Detecting…
舊版墨池的資料夾|Old Mochi folder
例如 D:\Mochi-v1.9|e.g. D:\Mochi-v1.9
裝了新版之後，把舊版的卡面、偏好角色、偏好卡牌、群組、牌組、自製牌、作品冊搬過來。貼上舊版墨池的資料夾（有 start.bat、server.py 的那一層；桌面版貼安裝資料夾 Mochi），先看看有哪些可以搬。|After installing a new version, move card art, favorite characters, favorite cards, groups, decks, custom cards and the gallery over from the old one. Paste the old Mochi folder (the one with start.bat and server.py; for the desktop app, its Mochi install folder) to see what can be moved.
舊版的資料夾|Old install folder
要搬哪些|What to move
舊版：|Old install: 
金鑰|Keys
要重開|Needs restart
要搬的項目|Items to move
墨池的規則（每段抽幾個、尺度格）、成品牆、廢字簍存在瀏覽器裡，不是檔案，這裡搬不了。用同一個瀏覽器、同一個網址（同一個埠）開新版會自動沿用；桌面版有自己的儲存區，跟瀏覽器互相讀不到，要重新設定。|Ink Pool rules (counts per section, content-level cells), the Results wall and the discard tray live in the browser, not in files, so they can't be moved here. Open the new install in the same browser at the same address (same port) and they carry over. The desktop app keeps its own storage, which it and your browser can't share, so set these up again there.
換一個資料夾|Choose another folder
確定要搬嗎？|Move these now?
要搬：|Moving: 
合併，不是整份蓋掉：新版自己有的都留著。|Merged, not replaced: things only in this install stay.
牌組、群組、自製牌兩邊都有的，留改得比較晚的那個；看不出先後就留新版的。以前搬過、在新版刪掉的不會搬回來。|Decks, groups and custom cards in both: the one edited last is kept, or this install's when that can't be told. Anything you moved before and then deleted here won't come back.
作品、工作流程、日誌、設定兩邊都有的，換成舊版的。|Works, workflows, history and settings in both take the old version.
沒有搬成|Nothing was moved
有讀不到的，這次不搬，先別刪掉舊版的資料夾：|Some items can't be read and won't be moved, so don't delete the old folder yet: 
會動到的檔先備份到旁邊的 import-backup-日期時間 資料夾，搬壞了可以拿回來。|Files that change are first backed up to an import-backup-date-time folder next to them, so you can restore them.
卡面只補新版沒有的，新版已有的不會被蓋掉。|Card art only fills in what this install lacks; existing card art is never replaced.
搬的時候先不要在別的分頁改偏好、群組、牌組。|While moving, don't change favorites, groups or decks in other tabs.
勾了金鑰：舊版的 Discord、Telegram、AI 助手金鑰會換掉新版的。|Keys are ticked: the old Discord, Telegram and AI assistant keys will replace this install's.
回上一步|Back
確定，開始搬|Yes, start moving
搬資料中|Moving data
搬資料的進度|Moving progress
準備中…|Preparing…
正在搬：|Moving: 
搬到一半出錯了|Something went wrong partway
搬好了（有幾項沒搬）|Done (some items were not moved)
搬好了|Done
略過：|Skipped: 
失敗：|Failed: 
原本的檔備份在：|The original files were backed up to: 
重新整理網頁就會看到搬過來的東西。開著的別的墨池分頁也要重新整理。|Reload the page to see what was moved. Reload any other open Mochi tabs too.
重新整理網頁|Reload page
換了新版：把舊版的卡面、偏好、群組、牌組、自製牌、作品冊搬過來。|New version? Move card art, favorites, groups, decks, custom cards and the gallery over from the old install.
選擇舊版資料夾…|Choose old folder…
請貼上舊版墨池的資料夾路徑。|Paste the path of the old Mochi folder.
這是現在開著的這一份墨池，請貼上舊版的資料夾。|That's the Mochi you're running now. Paste the old install's folder.
這個資料夾看起來不是墨池（裡面沒有 server.py）。請貼上舊版墨池的安裝資料夾。|This folder doesn't look like Mochi (no server.py). Paste the old Mochi install folder.
請至少勾一項要搬的。|Tick at least one item to move.
勾的項目舊版裡都沒有。|None of the ticked items are in the old install.
已經在搬了，等它做完。|Already moving; wait for it to finish.
金鑰（Discord、Telegram）與 AI 助手連線設定|Keys (Discord, Telegram) and AI assistant connection
兩邊都有的用舊版的；要重開墨池才會套用。AI 助手的金鑰不存在檔案裡，搬完要到 AI 助手設定重新貼上|Anything in both takes the old value; restart Mochi to apply. The AI assistant's key isn't stored in a file, so paste it again in AI assistant settings afterwards
搬了 config.json 或金鑰：要重開墨池才會套用。關掉墨池的黑色視窗，再雙擊 start.bat。|config.json or keys were moved: restart Mochi to apply them. Close Mochi's black window, then double-click start.bat.
再搬一次|Move again
從舊版搬資料只能在墨池這台電腦上操作。|Moving data from an old install only works on the computer running Mochi.
牌系|Tag map
攤開牌系：規則、互斥、Danbooru 常一起標的牌|Open the tag map: rules, slot conflicts, and cards often tagged together on Danbooru
這張牌在規則、引擎、Danbooru 上跟誰有關|How this card connects through the rules, the engine, and Danbooru
Esc 回到詳情|Esc returns to details
關閉牌系（Esc）|Close tag map (Esc)
關係圖|Relation map
圖例|Legend
箭頭指向被帶出的牌。附帶會依抽牌規則帶入；綁定會在放進池子時一併放進去。|Arrows point to the card brought in. Included cards come in through the draw rules; bound cards are pinned along with it.
親戚：是一種／同一件事，一起放不互擠|Related kind: a kind of, or the same thing; pinning both doesn't squeeze either out
同格互斥：一起放，後放的擠掉先放的|Same slot: pin both and the later one squeezes out the earlier
Danbooru 常一起標，規則沒寫（越粗越常一起）|Often tagged together on Danbooru, no rule (thicker = more often)
這張的圖裡，也標了那張的比例|Share of this card's images also tagged with that card
擠|Out
放進來會擠掉池子裡的牌|Adding it squeezes out a pinned card
還沒有牌：按牌上的 ＋ 放進來|No cards yet: press ＋ on a card
上位 · 它帶出的、它是一種的|Above · what it brings in, what it's a kind of
下位 · 帶出它的、是它的一種的|Below · what brings it in, its kinds
同格互斥|Same slot
Danbooru 常一起標|Often tagged together on Danbooru
綁定|Bound
親戚|Related kind
Danbooru 常一起標（規則沒寫）|Often tagged together on Danbooru (no rule)
隔代|Ancestor
區塊|Group
資料集對不上|Not in the dataset
一起放（引擎實測）|Pinned together (engine test)
兩邊同標不到 2%，或資料集對不上。|Tagged together under 2% either way, or not in the dataset.
同時標兩張的圖 ÷ √(兩張各自的圖數相乘)|Images with both ÷ √(images of one × images of the other)
那張的圖裡，也標了這張的比例|Share of that card's images also tagged with this card
送去墨池|Sending to Ink Pool
不擠掉池裡的牌|Squeezes out nothing
已經在合成池裡|Already pinned
放不進合成池（被廢字簍或規則擋下）|Can't be pinned (in Blocked cards, or ruled out)
以它為中心|Center on it
兩張都留著|Both stay
偏好卡牌群組|Favorite card groups
新增偏好卡牌群組|New favorite group
從圖|From image
從圖變成牌|Cards from an image
放開：從這張圖變成牌|Drop to turn this image into cards
從一張圖認出畫面裡的字變成牌（電腦上也可以把圖拖進來，或在空白處按 Ctrl+V 貼圖）|Turn the tags recognized in an image into cards (on a computer you can also drag an image in, or press Ctrl+V on an empty spot)
要解析的圖|Image to parse
認出來的牌|Recognized cards
只要確定的|Sure only
也要可能的|Include likely
可能的字帶不帶|Include likely tags or not
解析完怎麼放|What to do after parsing
解析完|After parsing
先讓我挑|Let me pick
確定的直接放|Add sure ones directly
全部直接放|Add all directly
在解析池打開|Open in Parse Pool
字盒還在準備，等一下再放圖|The card box is still loading. Try the image again in a moment.
認出來的字詞庫都沒有。換一張輪廓清楚的圖，或到解析池調低門檻。|None of the recognized tags are in the lexicon. Try a clearer image, or lower the threshold in the Parse Pool.
這張圖認不出字。換一張輪廓清楚的圖試試。|No tags were recognized. Try a clearer image.
沒認出字。換一張輪廓清楚的圖，或到「解析設定」調低門檻再試。|No tags recognized. Try a clearer image, or lower the threshold in Parse settings.
從圖認出的牌|Cards from an image
墨池、疊印台解析完|After parsing in Ink Pool and Fuse Bed
在墨池、疊印台直接放圖（拖進來、貼上、按「從圖」）解析完怎麼放。直接放的一秒多後自己放進去，碰一下面板就停。|What happens after you parse an image right in the Ink Pool or Fuse Bed (drag in, paste, or From image). Direct modes add the cards after a second or so; touch the panel to stop.
照花色分段|Group by category
照花色分段（點一下改成自己排順序）|Grouped by category (click to arrange freely)
自己排順序（點一下改成照花色分段）|Your own order (click to group by category)
＋ 群組|+ Group
未分組|Ungrouped
看全部的偏好卡牌|Show all favorite cards
只看還沒放進任何群組的牌|Show only cards that are in no group
新群組的名字|New group name
群組太多了，先刪掉幾個|Too many groups. Delete a few first
放進群組|Add to group
＋ 新群組…|+ New group…
看詳情|Details
顏色|Color
← 往前|← Earlier
往後 →|Later →
刪除群組|Delete group
選的群組裡還沒有牌：在牌上按右鍵（手機長按）放進群組，或把牌拖到膠囊上。|No cards in the selected groups yet. Right-click a card (long-press on a phone) to add it, or drag it onto a chip.
墨色|Ink
朱紅|Vermilion
靛藍|Indigo
翠綠|Jade
赭黃|Ochre
梅紫|Plum
青碧|Teal
粉紅|Rose
Comfy 沒有產出圖片|ComfyUI produced no image
Comfy 沒給圖|ComfyUI returned no image
Comfy 關掉了 websocket|ComfyUI closed the WebSocket connection
出圖流程中途結束|Generation ended unexpectedly
Comfy 沒有放大模型，深度 Hires 做不了；快速 Hires 不需要|ComfyUI has no upscale model, so deep Hires is unavailable. Quick Hires does not need one.
Comfy 沒有收下要放大的圖|ComfyUI did not accept the image to upscale
ComfyUI 沒有臉部偵測模型（models/ultralytics/bbox 底下的 face_yolov8*.pt）|ComfyUI has no face detection model (face_yolov8*.pt in models/ultralytics/bbox)
這張原圖已經到放大上限，放不進 4096 的邊長或總像素|This image is already at the upscale limit (4096 px per side or in total pixels)
跟 Comfy 要原圖失敗|Could not get the original image from ComfyUI
這張圖在 ComfyUI 的輸出資料夾裡已經不在了（檔名被別張圖用掉）|This image is no longer in ComfyUI's output folder (its file name was reused)
找不到這張（伺服器重開過，或已經結束太久）|This job is gone (the server restarted, or it finished too long ago)
這張按過停了|This one was already stopped
ComfyUI 裡找不到 OpenPose 的 ControlNet：重開啟動檔會自動下載（約 2.5GB），下載完就能用|ComfyUI has no OpenPose ControlNet. Restart the launcher to download it (about 2.5 GB); it works once the download finishes.
ComfyUI 還沒有 AIO Aux Preprocessor（comfyui_controlnet_aux 節點）：重開啟動檔會自動裝，裝完重開一次 ComfyUI|ComfyUI does not have AIO Aux Preprocessor (comfyui_controlnet_aux) yet. Restart the launcher to install it, then restart ComfyUI.
圖片太大（上限 4MB；網頁會先縮小，還是太大就換一張）|Image too large (4 MB max). The page shrinks it first; if it is still too large, use another image.
不是姿勢參考圖|Not a pose reference image
骨架沒畫出來（Comfy 沒有回圖）|No skeleton was drawn (ComfyUI returned no image)
ComfyUI 太久沒做完骨架（前面的圖還在印，或第一次要下載偵測模型），等一下再試|ComfyUI took too long to detect the skeleton (earlier images are still generating, or the detection model is downloading for the first time). Try again in a moment.
ComfyUI 沒有產出卡面|ComfyUI produced no card art
這張牌沒有卡面|This card has no art
Telegram 還沒設定或沒開|Telegram is not set up or is turned off
Discord 還沒設定或沒開|Discord is not set up or is turned off
Discord 暫停了：連續送不出去（到 Discord 設定按「恢復」）|Discord is paused after repeated send failures (press Resume in Discord settings)
webhook 網址看不懂|Could not read the webhook URL
webhook 網址必須是 https|The webhook URL must use https
webhook 網址的路徑不是 /api/webhooks/…|The webhook URL path is not /api/webhooks/…
webhook 網址少了 id 或 token|The webhook URL is missing its id or token
沒有 webhook 網址|No webhook URL
這個頻道已經刪掉了|This channel was already deleted
找不到這個頻道|Channel not found
沒有符合的頻道|No matching channel
要貼上這個頻道的 webhook 網址|Paste this channel's webhook URL
頻道要取個名字|The channel needs a name
頻道設定看不懂|Could not read the channel settings
分級只能是全年齡、敏感、色情|Rating must be General, Sensitive or Explicit
找不到這個 workflow profile。|Workflow profile not found.
找不到這個配方。|Recipe not found.
牌組裡至少要有一張詞庫裡的牌|A deck needs at least one card from the lexicon
牌組要有名字|The deck needs a name
找不到這組牌|Deck not found
正面提示詞不能是空的|The positive prompt cannot be empty
卡面自訂提示詞的存檔樣子不對，沒有存（原檔沒動）|The saved custom card-art prompts are malformed, so nothing was saved (the file was not changed)
不是有效的 ComfyUI API workflow JSON。|Not a valid ComfyUI API workflow JSON.
這是一般 ComfyUI workflow，不是 API 格式。|This is a regular ComfyUI workflow, not the API format.
ComfyUI 網址不是有效的 http(s) 位址。|The ComfyUI address is not a valid http(s) URL.
ComfyUI 網址不能帶帳號密碼。|The ComfyUI address cannot include a username or password.
ComfyUI 網址只接受 http 或 https。|The ComfyUI address must use http or https.
ComfyUI 網址缺少主機名稱。|The ComfyUI address is missing a host name.
AI補牌|Smart fill
本地小模型看目前池中的牌，自動推薦最合拍的補牌（零延遲，免連網）|Local mini-model suggests the best matching cards for your pool (instant, offline)
本地小模型看目前卡池的牌，自動推薦最合拍的補牌（零延遲，免連網）|Local mini-model suggests the best matching cards for your plate (instant, offline)
正在推演…|Thinking…
尚未安裝本機補牌模型|Local fill model not installed
切換為本機暗房實戰微調權重|Switch to local Darkroom fine-tuned style
切換為本機暗房實戰微調權重，偏向具體場景物件與成人搭配|Switch to local Darkroom fine-tuned style (richer scene props & adult combos)
不限花色，從場景、服裝、姿勢與長相一起挑最合拍的|All categories: pick the best matching cards across scene, wear, pose, and look
只補地點、背景、天氣與光影|Scene only: locations, backgrounds, weather, and lighting
只補衣服、飾品與配件|Clothing only: outfits, jewelry, and accessories
只補動作、視角與互動|Pose only: actions, camera angles, and interactions
只補髮型、表情與外觀特徵|Look only: hair, expressions, and appearance details
照最高機率排，補最穩、百搭不踩雷的基本牌|Highest probability: safe, versatile baseline cards
基本牌與情境細節各半（預設）|Balanced mix of baseline cards and scene details (default)
壓低萬用詞，專拉出這組牌專屬的高辨識度細節|Suppresses generic tags to surface distinctive context-specific details
一次直接補入的張數（上限 50 張）|Number of cards added at once (up to 50)
減少補牌張數（按住 Shift 一次減 5 張）|Fewer cards (Shift-click for -5)
增加補牌張數（按住 Shift 一次加 5 張，上限 50 張）|More cards (Shift-click for +5, max 50)
一口氣直接補入全部，不逐張飛牌不掉幀，可復原|Add all selected cards at once in a single frame (undoable)
保留池中現有的牌，以輕量抽樣換一套全新靈感劇本|Keep your current pool and roll a fresh, coherent set of ideas
清掉補牌|Clear fills
只移除AI補進來的牌，保留原本自選的牌|Remove smart-filled cards and keep your own picks
AI補入的牌：點一下保留為自選，清掉補牌或換批時不會移除它|Smart-filled card: click to keep as your own pick so clearing or swapping keeps it
保留為自選|Keep as your pick
再疊加|Add more
保留上次的補牌，再額外疊加這批進去|Keep previous smart-filled cards and add these on top
只替換上次AI補進來的牌，完整保留你原本自選的牌（可復原）|Replace only previous smart-filled cards while keeping your own picks (undoable)
暗房風味|Darkroom flavor
熱門氛圍|Popular vibe
偏向高人氣構圖、光影與氛圍詞（套用 v5 頂尖 3% 質感條件）|Favor popular composition, lighting, and atmosphere tags (v5 top-3% quality conditioning)
連鎖推理|Chained
逐張接龍推演：每補一張就放回池裡再推下一張，補多張更連貫不互撞|Step-by-step chaining: each added card feeds back into the next prediction for coherent multi-card fills
避開重複|Avoid repeats
完整分級|Full rating
不限制開著時預設參考一半頂欄分級（跨級釘牌更自由）；點一下改為完整 100% 照 Danbooru 該分級分布（仍不擋牌）|With No limit on, Smart Fill follows your selected rating at half strength by default (freer for cross-rating pins); click to follow the Danbooru rating at 100% strength (still no card blocking)
目前 100% 完整參考頂欄分級（照 Danbooru 真實分布，不擋牌）；點一下切回預設一半|Following your selected rating at 100% Danbooru strength (no card blocking); click to return to half strength
帶著合成池的牌和現在的設定，一步步看 AI 怎麼補（開新分頁，不會改動合成池）|Take the pool and your current settings, and watch step by step how Smart Fill draws (opens a new tab; your pool stays as it is)
合成池還是空的：先放一張牌，補牌解析才有起手牌|The pool is empty. Add a card first so Fill analysis has an opening hand
瀏覽器存不下這一手，補牌解析開不了|The browser could not store this hand, so Fill analysis cannot open
現在用不到：花色選「全部」、合成池裡有牌（或選「引擎先」）時才有作用。|Not in use right now: it works when Category is All and the pool has cards (or with Engine first).
開：連抽時少出現整套相同的牌。關：搭配更貼合你的牌，但連抽比較容易重複。|On: fewer near-identical hands across draws. Off: cards fit your picks more closely, but repeats are more likely.
現在用不到：花色選「全部」、合成池裡有牌時才有作用。|Not in use right now: it works when Category is All and the pool has cards.
連抽時少出現整套相同的牌，但搭配可能稍微沒那麼貼合。|Fewer near-identical sets in long runs, but cards may match a little less closely.
風格|Style
批次|Batch
穩健|Classic
平衡|Balanced
語境|Context
找不到 web/tag_completer.npz 模型檔，請先執行訓練腳本。|web/tag_completer.npz not found. Run the training script first.
目前條件下沒有更合拍且不衝突的補牌|No matching non-conflicting cards for current filters
補入|Add
沒有可以補入的|Nothing to add
跳過|Skip
補牌跳過清單|Smart fill skip list
補牌跳過清單：點開後可從字盒大量連點加入不算與跳過的卡牌（只影響AI補牌，不進廢字簍）|Smart fill skip list: click cards in the library to bulk-add excluded cards (Smart fill only; does not affect Blocked cards)
不算／跳過|Skipped cards
點字盒裡的牌即可大量加入跳過清單，再點一次移除（只影響AI補牌）|Click cards in the library to bulk-skip them; click again to remove (Smart fill only)
還沒加入跳過的牌。直接點字盒裡的牌即可連續加入。|No skipped cards yet. Click cards in the library to add them continuously.
全部清空|Clear all
抽牌與生圖時，搭配本地 AI 隨機為每張圖補出連貫的牌（不動合成池），可切換 AI 先補劇本或引擎先開盲盒。補哪種花色、穩健或語境都照合成池的「AI補牌」，張數在這裡另外選|When drawing or generating, pair with local AI to randomly fill coherent cards per image (pool stays untouched), choosing AI-first or Engine-first. Suit and style follow Smart Fill in the pool; the count is set here
AI補牌順序|Smart fill order
AI先|AI first
引擎先|Engine first
AI先 → 引擎|AI → Engine
引擎先 → AI|Engine → AI
AI 靈感優先：先由本地 AI 依合成池補出連貫劇本，再由規則引擎補齊剩餘張數|AI first: local AI builds a coherent scene from your pool first, then the rule engine fills remaining slots
規則引擎優先：先由引擎依規則隨機開牌，再交給本地 AI 依結果自動圓場補細節|Engine first: rule engine draws cards first, then local AI builds matching details around the result
每張自動AI補牌張數|Auto smart-fill card count per image
每次抽牌與生圖時，為每張圖隨機補入的 AI 牌張數|Number of smart-filled cards randomly added to each drawn image
找不到本機補牌模型，改由規則引擎照常抽牌|Local fill model not found; continuing with the rule engine
ComfyUI 沒有回應，不知道這張畫到哪了：等它恢復再印一次|ComfyUI isn't responding, so there's no telling how far this image got. Generate it again once it recovers.
上次改的群組還沒存到：先按「重試」|Your last group change isn't saved yet. Press Retry first.
上次改的群組還沒存到，這次的先記著：按「重試」一起存|Your last group change isn't saved yet. This one is kept too. Press Retry to save both.
姿勢是 0：引擎不抽尺度姿勢，這裡只決定AI補牌可以補到哪些尺度。AI補牌現在設成不補姿勢，亮著的那格不一定補得到；要每張都有，把AI補牌的花色改成「全部」或「姿勢」。|Pose is 0: the engine adds no content-level poses. These only decide which levels Smart Fill may add. Smart Fill is set to skip poses, so the lit level may not appear. To get it in every image, set Smart Fill to All or Pose.
隨機：AI補牌每張（每換一批）從亮著的挑一個當尺度。AI補牌現在設成不補姿勢，挑到的不一定補得到；要每張都有，把AI補牌的花色改成「全部」或「姿勢」。|Random: each Smart Fill picks one lit level. Smart Fill is set to skip poses, so a card from it may not appear. To always get one, set Smart Fill to All or Pose.
連不到伺服器|Can't reach the server
伺服器沒開，或網路斷了。接上之後按「換一批」再試一次。|The server isn't running or the network is down. Once it's back, press Redraw to try again.
補牌模型沒有回應|The fill model isn't responding
等了 15 秒還沒算好。按「換一批」再試一次。|No answer after 15 seconds. Press Redraw to try again.
補牌推演出錯了|Smart fill failed
伺服器沒算成這一批。按「換一批」再試一次。|The server couldn't work out this batch. Press Redraw to try again.
AI補牌沒有回應，先照常抽牌|Smart fill did not respond; drawing without it for now
AI補牌這次出錯了，先照常抽牌|Smart fill failed this time; drawing without it for now
ComfyUI 中途斷線（關掉或當掉了）：等燈號變綠再印一次|ComfyUI disconnected (closed or crashed). Generate again once the light turns green.
這張在 ComfyUI 被刪掉了|This job was deleted in ComfyUI
ComfyUI 中斷了這張|ComfyUI interrupted this image
連線斷了太久沒接回來，這張已經停掉|The connection was lost for too long, so this image was stopped
工作流被退件|ComfyUI rejected the workflow
找不到可以跑內建引擎的 Python（先開一次 ComfyUI 讓墨池記下來）|No Python found for the built-in engine (open ComfyUI once so Mochi can remember it)
本機內建 ONNX（免開 ComfyUI，支援 3 萬詞與 2026 新角色；首次解析會自動下載）。推薦門檻：最低信心 0.20～0.35、角色 0.35～0.65。|Built-in local ONNX (works without ComfyUI, 30k tags & 2026 characters; auto-downloads on first use). Recommended: min confidence 0.20–0.35, character 0.35–0.65.
預先下載模型|Download model
重新下載|Retry download
重新安裝|Retry install
一鍵安裝並下載|Install runtime & model
本機 Python 尚未安裝 onnxruntime|onnxruntime is not installed in local Python
此系統不支援自動安裝，請手動安裝 onnxruntime|Auto-install is unsupported on this OS; please install onnxruntime manually
尚未下載（~937 MB，支援續傳）|Not downloaded (~937 MB, resumable)
正在安裝獨立 GPU 環境…|Installing isolated GPU runtime…
驗圖鏡|Inspect lens
按住 Alt 或點此開啟，滑過成品直接局部放大檢視細節（Alt＋滾輪調倍率）|Hold Alt or click to magnify print details on hover (Alt + scroll to adjust zoom)
正在下載 PixAI 模型…|Downloading PixAI model…
正在安裝獨立加速環境…|Installing isolated acceleration runtime…
下載安裝工具…|Downloading installer…
安裝獨立 Python 3.12…|Installing isolated Python 3.12…
解析加速套件相依…|Resolving acceleration packages…
下載 GPU 加速套件…|Downloading GPU acceleration packages…
下載 ONNX 套件…|Downloading ONNX Runtime packages…
解壓與設定套件…|Unpacking and configuring packages…
驗證顯卡加速…|Verifying GPU acceleration…
安裝獨立環境中…|Installing isolated runtime…
下載標籤詞表…|Downloading tag vocabulary…
下載 PixAI 模型…|Downloading PixAI model…
準備完成|Ready
獨立環境（不影響系統 Python）|Isolated runtime (does not touch system Python)
首次使用・正在下載模型…|First use · downloading model…
首次使用・正在安裝獨立環境…|First use · installing isolated runtime…
下載完成，正在解析圖片…|Download complete, analyzing image…
首次使用內建 PixAI 模型會自動準備獨立環境與下載模型，之後每張不到一秒。|First use of built-in PixAI automatically sets up its isolated runtime and downloads the model; subsequent parses take under a second.
合成池模式|Pool view mode
卡牌|Cards
打字|Type
卡牌模式：以插畫卡片檢視與拖曳選牌|Cards mode: browse and drag illustrated cards
打字模式：直接輸入提示詞、無飛牌動畫，支援即時標籤偵測與 Tab 自動補滿|Type mode: type prompts directly with zero card flights, live tag detection, and Tab auto-fill
合成池打字模式|Pool type mode
自由詞|Free text
自由|Free
未收錄|Unknown
開：詞庫未收錄的字會以虛線膠囊保留並送進提示詞；關：未收錄的字只標示為疑似拼錯並提供修正建議，不送出圖|On: keep words outside the lexicon as dashed free-text pills and include them in prompts. Off: flag them as unknown/typo with fix suggestions without sending them
複製目前合成池（含份量與已啟用的自由詞）為逗號分隔提示詞|Copy current pool (including weights and enabled free text) as a comma-separated prompt
目前沒有可複製的標籤|No tags to copy yet
直接輸入 Danbooru 標籤，按逗號或 Enter 確認，按 Tab 自動補滿|Type a Danbooru tag, press comma or Enter to commit, or Tab to auto-fill
相近的詞庫標籤（點一下替換）|Similar lexicon tags (click to replace)
詞庫未收錄（目前會以自由詞送進提示詞）|Not in lexicon (included in prompt as free text)
詞庫未收錄（目前不會送進提示詞，可開啟「自由詞」）|Not in lexicon (excluded from prompt; enable Free text to include)
改開自由詞|Enable free text
移除|Remove
本地 AI 模型推薦|Suggested by local smart-fill model
詞庫未收錄 — 按 Enter 或 , 以自由詞保留並送進提示詞|Not in lexicon — press Enter or , to keep as free text
詞庫未收錄 — 按 Enter 或 , 記為待修正（不送出圖），或開啟上方「自由詞」|Not in lexicon — press Enter or , to flag for review (excluded), or enable Free text above
一次補入這批推薦（等同 Ctrl+Tab）|Add this whole batch of suggestions (same as Ctrl+Tab)
此標籤受安全規則限制，無法加入|This tag is blocked by safety rules
畫質／分級詞會由生圖規則自動套用，不需重複加入|Quality and rating tags are applied automatically by generation rules
LoRA 請從「選 LoRA」面板套用|Apply LoRAs from the LoRA picker panel
與池中另一張牌互斥或衝突|Conflicts with another card in the pool
目前分級會擋掉這張牌|Blocked by current rating
雙擊改字 · 滾輪調份量|Double-click to edit · scroll to adjust weight
點左右移游標 · 雙擊改字 · 滾輪調份量|Click left/right to move cursor · double-click to edit · scroll to adjust weight
AI補入的牌：點一下保留為自選|Smart-filled card: click to keep as your own pick
自由詞：出圖時會一起送進提示詞（點一下可查看相近詞庫標籤）|Free text: included in generated prompts (click for similar lexicon tags)
未收錄於詞庫（未送出圖）：點一下查看相近修正建議，或開啟上方「自由詞」|Not in lexicon (not sent): click for typo suggestions or enable Free text above
`;

// Keep replay-specific vocabulary and sentence templates out of the workbench.
const replayLines = globalThis.location?.pathname?.endsWith("/replay.html") ? String.raw`
墨池 V7.2 補牌解析|Mochi V7.2 Fill analysis
補牌解析 · 墨池|Fill analysis · Mochi
重新選牌|Edit hand
回到解析|Back to analysis
回到連抽|Back to draws
下一張牌，AI 是怎麼選的？|How does AI pick the next card?
AI 會先替牌打分數，再從高分的牌裡抽一張。你可以看它實際補一手，一張一張拆開看；可以查想要的牌多常抽到；也可以把「避開重複」關著、開著各連抽幾輪，看差在哪裡。這裡的操作不會改動墨池裡的牌。|Smart Fill scores the cards, then draws one from the best of them. Watch it fill a real hand card by card, check how often a card you want turns up, or draw several rounds with Avoid repeats off and on to see the difference. Nothing changes in your workbench.
把墨池真的跑過的一次補牌拆成一格一格：模型算了什麼、程式擋掉哪些牌、最後為什麼是這張。|A real Mochi fill, step by step: what the model computed, which cards the rules blocked, and why each card won.
跳到畫面內容|Skip to content
看程式碼|Show code
手上的牌|Cards in hand
這一格對應的程式碼|Code for this step
播放控制|Playback controls
跳到|Jump to
上一張牌|Previous card
上一張牌（Shift + ←）|Previous card (Shift + ←)
上一格|Previous
上一格（←）|Previous step (←)
播放或暫停（空白鍵）|Play or pause (Space)
慢速播放|Play slowly
暫停|Pause
下一格|Next
下一格（→）|Next step (→)
下一張牌|Next card
下一張牌（Shift + →）|Next card (Shift + →)
速度|Speed
慢|Slow
快|Fast
請先選擇起手牌|Choose a starter hand first
前往補牌解析|Go to Fill analysis
張在手上| cards in hand
真實紀錄|Recorded
由紀錄推算|Derived
沒有記錄|Not recorded
不列名稱|Name hidden
整體|Overall
天氣|Weather
不限制|No limit
不限制（全年齡）|No limit (General)
不限制（敏感）|No limit (Sensitive)
不限制（情色）|No limit (NSFW)
不限制（色情）|No limit (Explicit)
混合|Mixed
額外線索|Extra cue
模型機率|Model probability
機率取對數；越接近 0 越有把握|Log probability; closer to 0 means more confident
冷門補償|Rarity boost
少見的牌補一點，常見的牌補得少|Rare cards get a little more, common cards less
配上主軸更合理|Support from the lead
主軸牌進來後，比只看起手牌時合理多少|How much likelier it is with the lead card than with the starter alone
貼題|Theme lift
有起手牌時，比沒有牌時多出現多少|How much likelier it is with the starter than with no cards
搶走焦點|Steals focus
會變成畫面主角、又跟主題無關的牌|Off-theme cards that would take over the picture
有起手牌時，比對照多出現多少|How much likelier it is with the starter than in the baseline
特殊鏡頭|Special camera angle
有人物時，側面、俯視、遠景要夠貼題才不扣|With people in the picture, side, high-angle and wide views lose points unless clearly on theme
離題|Off theme
有起手牌後反而變少見|Less likely once the starter is in
常見牌少扣一點|Common-card relief
到處都有的牌本來就不太貼題|Cards seen everywhere rarely show much theme lift
起手牌的反證|Starter counter-evidence
起手牌提供的反向線索|Cues in the starter that argue against it
焦點類扣分|Focus penalty
跟起手人物、道具不合的焦點|Focus that clashes with the starter’s people or props
補牌途中的反證|Mid-fill counter-evidence
這個模式途中沒有再查一次|Not rechecked mid-fill in this mode
補第 5、11、19 張前重查，跟剛補的牌合不來就扣|Rechecked before cards 5, 11 and 19; clashing with recently added cards costs points
整手搭配|Hand fit
加上已補的牌，機率比起手時升或降|Probability change since the starter, given the cards added
主動作補償|Main-action offset
減輕主動作在切題與搭配上的扣分|Softens theme and fit penalties on the main action
字詞重複|Repeated words
同一小類|Same sub-category
意思相近|Similar meaning
這段還沒有牌|Empty section
這段已補的張數|Cards already in section
上一批用過|Used in last batch
最近用過|Used recently
最近出過|Drawn recently
最近幾手有它，或有同一種畫面|A recent hand had it, or the same kind of picture
整手太像|Hand too similar
手上的牌跟之前某一手太像，那一手的其他牌就扣|When the hand resembles an earlier one, that hand’s other cards lose points
拉回主題|Pull to theme
連抽時多推一把，免得越避越離題|An extra push during repeated draws, so avoiding repeats does not drift off theme
要不要場景|Scene or not
這一張要有地方，或有事做|This one gets a place or an activity
這一張不放場景，只換姿勢或鏡頭|No scene this time, just a new pose or camera angle
你只給了人物、長相或衣服，又連抽過，所以程式換一種做法：先決定要不要場景，免得每張都是人站在空白背景前面。|Your starter only has people, looks or clothing, and you have drawn before. So Mochi first decides whether to add a scene, to avoid a figure on a blank background every time.
最近幾手裡有 {0} 有場景，平常的目標是 {1}。最近太少就多給，太多就少給。|{0} of recent hands had a scene; the usual target is {1}. Too few lately raises the chance, too many lowers it.
這次的主軸|This hand’s leads
接下來各抽一次，最近出過的畫面會先扣分。|Each is drawn once. Scenes you had recently lose points first.
抽主軸 {0}|Lead draw {0}
第 {0} 張主軸抽到{1}|Lead {0} drawn: {1}
分數高的牌佔的範圍大，但不保證抽中。最近出過的畫面已經先扣分，越近扣越多。|Higher scores cover more of the range but never guarantee a win. Recent scenes have already lost points, more so the more recent they are.
它剛才已經抽中，這裡不再抽一次。之後每一張都會把它一起讀進去。|It was already drawn, so there is no second draw. Every later card is read together with it.
低 2 分，列進來備選|2 points lower, added as a backup
{0}：{1}可以替代它，但最近出過，換了不划算，所以留下。|{0}: {1} could replace it but came up recently, so the swap is not worth it and the card stays.
你在墨池設的是補 {0} 張，所以放進圖的是前 {0} 張；後面 {1} 張是備用的，前面有牌放不進去才會用到。|You set Mochi to fill {0}, so the first {0} go into the picture. The last {1} are spares, used only when an earlier card does not fit.
還沒用過的場景類別|Unused scene type
後段貼題調整|Late theme adjustment
切題|Theme fit
互相支持|Mutual support
機率|Probability
張數|Card count
新鮮度|Novelty
分數離第一名太遠|Score too far below first
機率太低|Probability too low
只是換個說法重講起手牌|Only restates the starter
是人數，不是主題|A head count, not a theme
太籠統，帶不出畫面|Too vague to suggest a picture
有關聯，但名額已滿|Related, but no slots left
起手牌沒有讓它明顯變多|The starter did not clearly raise it
不是這一步要找的新方向，或該方向名額已滿|Not a new direction for this step, or that direction is full
看這裡|Look here
想先看哪一步|Jump to a step
起手牌自動帶出的牌|Cards the starter brings in
不佔補牌的張數，但檢查規則時會一起算。|They do not count toward the cards added, but the rules take them into account.
看最下面一列「加起來」：模型接下來讀的是這串數字，不是牌名。|Look at the bottom row, “Sum”: the model reads these numbers next, not the card’s name.
比較每張表最深的格子落在哪裡：位置不同，代表那個角度在看不同的關係。|Compare where the darkest cells fall in each map. Different positions mean the angles are reading different relationships.
粗的和細的兩條差不多長：這手牌沒有讓哪張牌明顯變多。|The thick and thin bars are about the same length: this hand did not clearly raise any card.
每一欄最上面那張分數最高，但還沒定案：下一步從各欄抽籤，抽中的才成為構想。|The top card in each column scores highest, but nothing is settled. Next, a draw from these columns picks the ideas.
沒有主軸|No lead
這次沒有選出主軸牌|No lead card this time
沒有主軸也能補牌：程式直接依起手牌，從第 1 張開始逐張選。|Filling works without a lead: the program goes by the starter hand and picks one card at a time from card 1.
每個構想都在比較時被淘汰，原因列在下面。|Every idea was dropped in the comparison. The reasons are listed below.
構想為什麼淘汰|Why the ideas were dropped
這手牌沒有留下可以比較的構想。|This hand left no ideas to compare.
已補的牌把它推高了。接著看加減分。|the cards added so far raised it. Next, see the adjustments.
已補的牌把它壓低了，接著看加減分能不能補回來。|the cards added so far lowered it. Next, see whether the adjustments make up for it.
幾乎沒變。接著看加減分。|almost no change. Next, see the adjustments.
第一張沒有舊的基準可混，全用目前手牌的分數；它會留下來，當成後面每一張的主題基準。|The first card has no earlier baseline to blend with, so it uses the current-hand score alone. That score becomes the theme baseline for every later card.
這一輪整份名單都查完了。|This round, the whole list was checked.
只看|Show
被擋下的|Blocked
可以放的|Allowed
前一張定了主題，這一張盡量換個方向，例如地點、動作或鏡頭，讓畫面多一個重點。|The previous card set the theme. This one tries a different direction, such as place, action or camera, to give the picture a second point of interest.
這次沒有主軸牌，第一張會決定整體氣氛，所以多一道篩選：要貼題、要具體，不能只是重講起手牌。|With no lead card, the first card sets the mood, so it faces an extra filter: on theme, specific, and not a restatement of the starter.
往下看它一路是怎麼被選中的。接著回頭檢查有沒有可疑的牌。|See below how it came to be picked. Next, the program looks back for doubtful cards.
可以放的只剩這一張，不用抽籤。|It was the only card allowed, so no draw was needed.
這次沒有挑出需要檢查的牌，直接看最後的順序。|No cards were selected for checking this time. Go on to the final order.
看長條有沒有碰到紅線：每一張都過了門檻，所以全部留下。|Check whether each bar reaches the red line. Every card met its threshold, so all were kept.
沒過門檻的牌怎麼處理|What happened to cards below the threshold
替代牌至少要 10%，還要達到原牌的 3 倍（字詞重複）或 6 倍（其他），免得為了小差距換牌。|A replacement needs at least 10%, and 3 times the original card’s probability (repeated words) or 6 times (all others), so cards are not swapped over small differences.
看每張牌的「第幾個放」：順序跟放進去時一樣，沒有重排。|Check the “Added #” on each card: the order is the same as when they were added.
看每張牌的「第幾個放」：只有主題牌移到最前面，其他照放進去的先後。|Check the “Added #” on each card: only the theme card moved to the front. The rest stay in the order they were added.
標「真實紀錄」的可以對照數字，「沒有記錄」的區塊只說缺了什麼，不替它猜。|Sections marked “Recorded” have numbers you can check. Sections marked “Not recorded” only say what is missing, without guessing.
空池|Empty pool
起手牌|Starter hand
一次比較好幾組|Several hands compared at once
每補一張重讀一次|Reread after each card
加減後的分數|Adjusted score
調整後的分數|Final score
總分|Total
超出所選分級，由墨池面板排除|Above the selected rating; excluded by the Mochi panel
已經在手上|Already in hand
已經列在不再挑選的名單|Already on the do-not-pick list
手上的牌已經包含它|Already implied by a card in hand
放進來會把手上的牌擠掉（沒有共同互斥組的記錄）|Would push out a card in hand (no shared conflict group recorded)
是畫質用字，不是畫面內容|A quality tag, not picture content
在禁用清單裡|On the ban list
是角色牌，這次沒有開放|A character card; not enabled in this run
超過這次選的尺度|Above the selected content level
跟這次的時代不合|Does not fit the selected era
不在這次要補的段落|Not in a section being filled
純色背景跟景物、天空、傢俱放不到一起|A plain backdrop doesn't go with scenery, sky or furniture
跟目前的穿著狀態矛盾|Contradicts the current clothing state
跟手上的人數矛盾|Contradicts the number of people in hand
會自動帶出，而它不能進來|Would bring in a card that is not allowed
會自動帶出禁用的牌|Would bring in a banned card
被這批牌的情境規則排除|Excluded by this hand’s context rules
詞庫裡沒有這張牌|Not in the lexicon
被這一行條件擋下|Blocked by this line’s condition
其餘格子|Other dimensions
底分|Bias
這張牌固定的|Fixed for this card
原始分|Raw score (logit)
全部加起來|Sum of all terms
校準倍率|Calibration scale
校準位移|Calibration shift
校準後的分數|Calibrated logit
換成 0–100%|As 0–100% (sigmoid)
分數|Score
抽中的機會|Draw chance
佔的範圍|Range
抽中|Drawn
自然底數|Euler’s number
跟第一名的差，除以溫度|Gap to first ÷ temperature
全部權重|Sum of weights
起手牌：模型怎麼讀|Starter: how the model reads it
這次的設定|Settings for this run
沒有送進矩陣的起手牌|Starter cards not sent to the model
這些牌沒有對應的模型向量，或超出模型能讀的長度，仍會交給規則處理。|These cards have no model vector or exceed the model’s input length. The rules still apply to them.
看數字時，先看標題旁的小字|Check the dot before each set of numbers
補牌程式執行當下留下的數字。|Saved while the fill was running.
用留下的數字，在這一頁照同一條公式再算一次。|Recomputed on this page from saved numbers, using the same formula.
錄製時沒留下，這裡只告訴你缺什麼。|Not saved during recording. Only what is missing is noted.
變成數字|To numbers
模型不認得字。它替每張牌記著一串數字，再加上兩串：這張牌屬於哪一段，以及它是使用者給的。|The model does not read words. Each card has a learned vector, plus two more: one for its section, and one marking it as given by the user.
向量|Vector
這手牌沒有可顯示的詞表向量。|This hand has no vocabulary vectors to show.
看哪張|Card
牌本身|Card
起手身分|Starter role
加起來|Sum
提問與對照|Attention
六個提問者，拿自己的問題去對每張牌|Six queries, each matched against every card
提問者的問題是一串數字，每張牌的標籤也是一串數字。逐格相乘再加總，得到「有多相關」，最後換成加起來 100% 的比重。|Each query is a vector, and each card has a key vector. Their dot product measures relevance, and softmax turns the scores into weights that total 100%.
第幾遍|Pass
誰在問|Query
問題|Query (Q)
標籤|Key (K)
相乘|Product
這一頁算的|Computed here
當時記下的|Recorded
兩邊的末位可能差一點，因為存進網頁的數字四捨五入過。|The last digit may differ because the saved numbers are rounded.
提問者出發前先帶上條件|Conditions added to each query
尺度方向|Content focus
尺度上限|Content cap
熱門程度|Popularity
這是模型學到的閘門數值，決定每種條件加進各個提問者的份量。公式見下面「這一步的程式碼」。|These learned gate values set how much of each condition is added to each query. For the formula, press “Show code” at the top right.
八個角度|Eight angles
剛才看的是其中一個角度，這裡八個都列出來。一列是一個提問者或一張牌，一欄是它看的對象，越深看得越多。紅線左上是六個提問者，右下是起手牌。看得多只代表讀進比較多資訊，不能直接當成「因為它才選這張」。|Each row is a query or card; each column is what it attends to. Darker means more attention. The red lines separate the six queries (top left) from the starter cards (bottom right). High attention means more information was read, not that it caused the pick.
算出分數|Scoring
跟空手比|Versus no cards
空手時也常出現的牌，不算貼題|Common without any cards? Then it is not on theme
程式另外讓模型在沒有任何牌時算一次。放進起手牌後明顯變多的，才算跟這個主題有關。|The model also runs once with no cards. Only cards that become clearly likelier with the starter count as related to the theme.
跟對照比|Versus baseline
只看人物也常出現的牌，不算貼題|Common from the people alone? Then it is not on theme
程式另外算一份對照：四分之一看空手，四分之三只看起手的人物與長相牌。比對照明顯變多的，才算跟這個主題有關。|The program also computes a baseline: one quarter from no cards, three quarters from only the starter’s cast and appearance cards. Only cards clearly likelier than this baseline count as related to the theme.
對照裡就很常見|Common in the baseline too
粗的是有起手牌時的機率，細的是對照的機率。貼題 = ln((有起手牌 + 0.015) ÷ (對照 + 0.015))，0 代表沒有差別。|Thin bar: baseline probability. Thick bar: with the starter. Theme lift = ln((with starter + 0.015) ÷ (baseline + 0.015)); 0 means no difference.
對照|Baseline
放進起手牌後變多最多|Biggest gains from the starter
空手時就很常見|Common even with no cards
粗的是有起手牌時的機率，細的是空手時的機率。貼題 = ln((有起手牌 + 0.015) ÷ (空手 + 0.015))，0 代表沒有差別。|Thin bar: probability with no cards. Thick bar: with the starter. Theme lift = ln((with starter + 0.015) ÷ (no cards + 0.015)); 0 means no difference.
構想|Plan
構想：先決定畫面主軸|Plan: choose the picture’s lead
找帶頭的牌|Find leads
先不急著補，找出能撐起畫面的牌|Before filling, find cards that can carry the picture
跟手上的牌衝突|Conflicts with a card in hand
這一類沒有合格的牌。|No eligible cards of this kind.
各方向分數最高的牌|Top cards in each direction
分數 = 機率取對數 + 冷門補償 + 0.45 × 貼題 + 類別加分，再扣掉看不清主角的鏡頭與焦點類扣分。|Score = log probability + rarity boost + 0.45 × theme lift + category bonus, minus penalties for focus and for camera angles that hide the subject.
分數 = 機率取對數 + 冷門補償 + 0.45 × 貼題 + 類別加分，再扣掉看不清主角的鏡頭與焦點類扣分。最近出過的畫面也會扣。|Score = log probability + rarity boost + 0.45 × theme lift + category bonus, minus penalties for focus, for camera angles that hide the subject, and for scenes you had recently.
途中排除的牌|Cards ruled out
沒有。|None.
分數高的牌佔的範圍大，但不保證抽中。電腦產生一個 0 到 1 的亂數，落在誰的範圍就是誰。|Higher scores get wider ranges, but no guarantee. A random number from 0 to 1 picks the card whose range it lands in.
這一次抽籤|This draw
分數、抽中的機會和亂數是當時的紀錄；範圍和下方算式由它們推算。|Scores, draw chances and the random number are recorded. The ranges and the formula below are derived from them.
選出主軸|Pick the lead
總分最高的構想勝出。但切題程度如果比最高的低超過 1.0，會先被淘汰。|The highest total wins, but any idea whose theme fit is more than 1.0 below the best is dropped first.
總分怎麼來|How the totals add up
選中|Selected
關鍵牌互相不支持|Key cards do not support each other
離主題比其他構想遠|Further off theme than the other ideas
這次每個構想只有一張主軸牌，沒有別張可以互相支持，所以「互相支持」都是 0。|Each idea has only one lead card here, so “Mutual support” is always 0.
這次沒有上一批的歷史，新鮮度都拿到同一個預設值，沒有影響勝負。|With no previous batch, every idea gets the same default novelty, so it did not affect the result.
這次每個構想只有一張主軸牌，沒有別張可以互相支持，所以「互相支持」都是 0。這次沒有上一批的歷史，新鮮度都拿到同一個預設值，沒有影響勝負。|Each idea has only one lead card here, so “Mutual support” is always 0. With no previous batch, every idea gets the same default novelty, so it did not affect the result.
放進手牌|Add to hand
它已經在構想比較中勝出，這裡不再抽一次。之後每一張都會把它一起讀進去。|It already won the idea comparison, so there is no second draw. Every later card is chosen with it in hand.
讀手牌|Read hand
手牌變了，比重就會變。水越高，代表這位提問者從那張牌讀進越多資訊。|When the hand changes, so do the weights. More ink means this query read more from that card.
它也會參考其他提問者|It also reads the other queries
前三遍和各個角度的細節，後續步驟沒有記錄；起手牌那一次四遍都有。|Later steps do not record the first three passes or individual angles. The starter has all four passes.
算機率|Probability
照目前手牌算分|Score from the current hand
跟主題基準混合|Blend with the theme baseline
只看起手牌的分數|Starter-only score
主題基準分|Theme baseline
照目前手牌的分數|Current-hand score
混合後|Blended
這次混合的結果會留下來，當成後面每一張的主題基準。|This blended result is kept as the theme baseline for every later card.
檢查過的牌裡，機率最高的 10 張|10 most likely among the cards checked
每張牌各自回答「適不適合」，所以全部加起來會超過 100%。手上已有的牌也會有機率，後面才擋掉。|Each card is judged on its own, so the total can exceed 100%. Cards already in hand also get a probability and are blocked later.
加減分|Adjustments
只看機率，會一直選到到處都有的牌。程式再補貼題、冷門、搭配得上的牌，扣掉離題和搶焦點的牌。|Probability alone keeps picking cards that appear everywhere. The program raises on-theme, rare and well-matched cards, and lowers ones that are off theme or steal focus.
這時候的排名|Ranking at this point
還沒檢查能不能放，所以前幾名可能是手上已有的牌。點任何一張，看它自己的加減分。|Nothing has been checked against the rules yet, so top cards may already be in hand. Click any card to see its adjustments.
擋牌|Blocking
一路剩下幾張|How many are left
張牌都算了機率|cards given a probability
張排進檢查名單（最多取前 240 名）|cards queued for checking (top 240 at most)
張真的檢查過|cards actually checked
張可以放|cards allowed
檢查順序|Check order
劃掉的是被擋下的，紅框是這一輪最後抽中的牌。|Striped and struck through: blocked. Red outline: the card drawn this round.
為什麼擋|Why they were blocked
這一輪沒有牌被擋。|No cards were blocked this round.
可用的牌已經收滿，程式停在這裡，沒有檢查後面的牌，所以不知道它們會不會被擋。|The list of usable cards was full, so checking stopped here. Whether later cards would be blocked is unknown.
去重複|Reduce repeats
跟已補的牌太像會扣分；還沒有牌的段落會加分。調整後排在前面的，下一步才比較有機會。|Cards too similar to those added lose points; empty sections gain points. Cards near the top after this have a better chance in the next step.
避免一直補同一種牌，重新排名|Rerank to avoid adding the same kind of card
先照原分數排，調整後換位置|From the original order to the adjusted order
不變|No change
名次不變|Rank unchanged
抽籤|Draw
第一張跟著主軸走的牌會決定整體氣氛，所以多一道篩選：要貼題、要具體，不能只是重講起手牌。|The first card after the lead sets the mood, so it faces an extra filter: on theme, specific, and not a restatement of the starter.
進抽籤前又加了貼題分|Theme bonus added before the draw
可以放，但沒進抽籤|Allowed, but left out of the draw
淘汰原因用同一組條件重算，並和實際進抽籤的名單核對過。|Reasons are recomputed with the same conditions and checked against the actual draw list.
亂數落在哪裡|Where the random number landed
分數、抽中的機會和亂數是當時的紀錄；範圍和下方算式由它們推算。抽中的機會跟前面的模型機率是兩回事。|Scores, draw chances and the random number are recorded. The ranges and the formula below are derived from them. Draw chance is not the same as model probability.
整手牌更新。下一張會連它一起讀，從頭再算一次。|The hand is updated. The next card is computed from scratch with this one included.
張數到了，補牌停在這裡。接下來回頭檢查。|The target count is reached, so filling stops. Next comes the self-check.
它沒有自動帶出別的牌。|It brought in no other cards.
目前補了哪些段落|Sections filled so far
粗的是已補的張數；細的是照同分級作品的真實比例換算的張數。只是拿來調分，不會硬湊。|Thick bar: cards added. Thin bar: the count expected from real works at the same rating. It only adjusts scores and is never forced.
檢查|Check
自檢：拿掉一張再問|Self-check: remove a card and ask again
拿掉再問|Remove and ask
補完後，把可疑的牌拿掉再問一次|After filling, remove doubtful cards and ask again
結果換了一張|One card was swapped
這次全部留下|All cards kept
沒有需要檢查的牌。|No cards needed checking.
紅線是門檻。字詞重複的牌要證明自己還有用，所以門檻比較高。|The red line is the threshold. It is higher for cards with repeated words, which must prove they still add something.
沒有被挑出來檢查，所以沒有「拿掉它」之後的機率。|They were not selected for checking, so there is no probability with each one removed.
結果與紀錄範圍|Result and what was recorded
最後的牌|Final cards
交出來的順序|Output order
百分比是放進去當下的模型機率。點一張牌，看它在每一輪的遭遇。|Percentages are model probabilities when each card was added. Click a card to see how it fared each round.
紀錄範圍|What was recorded
哪些是真的，哪些沒有留下|What is recorded, and what is not
核對過的事|Verified
模型跑了幾次|Model runs
沒有放進來的東西|Not included
補牌途中前三遍的比重，只留最後一遍的平均。|Attention from the first three passes during the fill; only the last pass’s average is kept.
機率沒過門檻，以及排在停止位置之後的牌，只知道張數。|Cards below the probability threshold or after the stopping point; only their counts are known.
模型訓練時看過哪些圖，這份紀錄無法回答。|Which images the model was trained on; this recording cannot tell.
錄製環境|Recording environment
檔案之後若有改動，按「再補一次」就會重新錄製。|If these files change, return to the card picker and press “Start” to record again.
這一步的程式碼|Code run in this step
這一格沒有對應的程式片段|No code for this step
這是你給的起手牌。|This is one of your starter cards.
你在墨池只選了一種尺度，它是先保證補進來的那一張。|You picked a single content level in Mochi. This is the card guaranteed for it.
你在墨池只選了一種尺度，它是先保證補進來的那一張。{0}|You picked a single content level in Mochi. This is the card guaranteed for it. {0}
你在墨池只選了一種尺度，所以會先保證一張：這次是「{0}」。後面的牌都照它一起配。|You picked a single content level in Mochi, so one card for it is guaranteed first: {0} this time. The rest are matched with it in hand.
起手牌是合成池裡的牌，加上先保證的「{0}」。每補一張就多一張，下一張由整手牌一起決定。|The hand is your pool plus the guaranteed card, {0}. It grows by one each time, and the whole hand decides the next card.
下載停在這裡。重新打開墨池就能接著下載，已下載的 {0} MB 還在。|The download stopped here. Reopen Mochi to continue; the {0} MB already downloaded is safe.
連不到墨池的伺服器，更新先停在這裡。現在的照常能看。|Can’t reach the Mochi server, so the update stopped here. The current data still works.
它最後沒有被選中。|It was not picked.
空手|No cards
只有起手牌|Starter only
這一輪|This round
擋下它的程式|Code that blocked it
避免重複後|After reducing repeats
這一輪沒有它的逐項數字。可能是機率沒過門檻，也可能排在檢查停止的位置之後；紀錄沒有分辨是哪一種。|No itemized numbers for this card this round. It either missed the probability threshold or came after checking stopped; the recording does not say which.
起手時的機率|Probability at the start
有起手牌|With starter
當作主軸的分數|Score as a lead card
機率取對數|Log probability
焦點與反證|Focus and counter-evidence
鏡頭扣分|Camera penalty
類別加分|Category bonus
這一格|This step
這一格沒有它的逐項數字。下面可以跳到有紀錄的那一輪。|No itemized numbers for this card in this step. Jump to a recorded round below.
它在每一輪的遭遇|How it fared each round
主軸|Lead
可放|Allowed
擋下|Blocked
沒有紀錄|Not recorded
「{0}」|“{0}”
{0!}　人物|{0!} · Cast
{0!}　長相|{0!} · Appearance
{0!}　服裝|{0!} · Clothing
{0!}　姿勢|{0!} · Pose
{0!}　場景|{0!} · Scene
{0!}　品質|{0!} · Quality
{0} 錄製　起手：{1}　補 {2} 張　種子 {3}|Recorded {0} · Starter: {1} · {2} cards added · Seed {3}
{0} / {1} 格|Step {0} / {1}
第 {0} 格，{1}|Step {0}: {1}
第 {0} 張　{1}|Card {0}: {1}
tag_completer.py:{0}　這一行擋下|tag_completer.py:{0} · blocked here
這張牌這次是 0 的項目：{0}|Terms at 0 for this card: {0}
手上的{0}已經包含它|Already implied by {0} in hand
跟{0}互斥，都佔「{1}」這一格|Conflicts with {0}: both use the “{1}” slot
放進來會把{0}擠掉（沒有共同互斥組的記錄）|Would push out {0} (no shared conflict group recorded)
會自動帶出{0}，而它不能進來|Would bring in {0}, which is not allowed
{0}，共 {1} 張|{0}: {1} cards
{0}，共 {1} 張，列出 12 張|{0}: {1} cards, 12 shown
手上已有更具體的「{0}」|More specific “{0}” already in hand
手上已有更具體的「{0}」 {1}|More specific “{0}” already in hand {1}
是「{0}」的細項，又在同一段|A narrower form of “{0}” in the same section
是「{0}」的細項，又在同一段 {1}|A narrower form of “{0}” in the same section {1}
跟「{0}」意思相近（{1}）|Similar to “{0}” ({1})
跟「{0}」意思相近（{1}） {2}|Similar to “{0}” ({1}) {2}
字詞重複 {0}|Repeated words {0}
同一小類 {0}|Same sub-category {0}
意思相近 {0}|Similar meaning {0}
這段還沒有牌 {0}|Empty section {0}
這段已補的張數 {0}|Cards already in section {0}
上一批用過 {0}|Used in last batch {0}
最近用過 {0}|Used recently {0}
還沒用過的場景類別 {0}|Unused scene type {0}
後段貼題調整 {0}|Late theme adjustment {0}
其他 {0}|Other {0}
下一步：{0}|Next: {0}
接著看：{0}|Up next: {0}
合成池裡這 {0} 張就是起手牌。每補一張就多一張，下一張由整手牌一起決定。|The row at the top is the hand, now {0} cards. It grows by one each time, and the whole hand decides the next card.
下方長條最長的是「{0}」：看第 {1} 遍時，這個角度的「{2}」有 {3} 的注意力放在它身上。|The longest bar below is “{0}”: for this angle in pass {1}, the “{2}” query puts {3} of its attention there.
下方長條最長的是提問者「{0}」：看第 {1} 遍時，這個角度的「{2}」有 {3} 的注意力放在它身上。|The longest bar below is the “{0}” query: for this angle in pass {1}, the “{2}” query puts {3} of its attention there.
{0} 格乘積相加|Sum of {0} products
看算式最後的 {0}：這是「{1}」適不適合這手牌的機率，還不是抽籤的抽中的機會。|Look at the {0} at the end of the formula: the probability that “{1}” fits this hand. It is not the draw chance yet.
比較粗的和細的兩條：「{0}」從 {1} 升到 {2}，是起手牌帶出來的，後面會加分。|Compare the thick and thin bars: “{0}” rises from {1} to {2}. The starter brought it out, so it gains points later.
看紅針：亂數 {0} 停在「{1}」的範圍，所以抽中它。它的抽中的機會 {2}，本來就最高。|Look at the red needle: the random number {0} landed in the range of “{1}”, so it is drawn. Its {2} chance was already the highest.
看紅針：亂數 {0} 停在「{1}」的範圍，所以抽中它。第一名「{2}」有 {3}，這次沒中。|Look at the red needle: the random number {0} landed in the range of “{1}”, so it is drawn. First-ranked “{2}” had a {3} chance but missed.
比每一欄的大數字：「{0}」總分 {1}，高過第二名「{2}」的 {3}，所以由它當主軸。|Compare the large number in each column: “{0}” totals {1}, ahead of second-place “{2}” at {3}, so it becomes the lead.
沒有別的構想留到最後，由「{0}」當主軸，接著直接放進手牌。|No other idea was left, so “{0}” becomes the lead and goes straight into the hand.
水最高的是「{0}」：「{1}」提問者放了 {2} 的注意力。換一位提問者，看的重點可能不同。|“{0}” has the most ink: the “{1}” query gives it {2} of its attention. Another query may focus elsewhere.
只有起手牌時，「{0}」是 {1}，這一輪是 {2}：{3}|With the starter alone, “{0}” was {1}; this round it is {2}: {3}
看最後一列的總分：加減後排第 {0} 名。接著檢查能不能放。|Look at the total in the last row: it ranks #{0} after adjustments. Next, check whether it is allowed.
加最多的是「{0}」{1}，沒有被這些項目扣分。加減後排第 {2} 名，接著檢查能不能放。|Biggest boost: “{0}” {1}, with no penalties here. It ranks #{2} after adjustments. Next, check whether it is allowed.
加最多的是「{0}」{1}，扣最多的是「{2}」{3}。加減後排第 {4} 名，接著檢查能不能放。|Biggest boost: “{0}” {1}. Biggest penalty: “{2}” {3}. It ranks #{4} after adjustments. Next, check whether it is allowed.
例如第 {0} 名「{1}」被擋：{2}。分數高也不能例外，剩下 {3} 張繼續比。|For example, #{0} “{1}” is blocked. Reason: {2}. High scores get no exception. Cards still in the running: {3}.
這一輪有 {0} 張可以放，接著比誰跟已補的牌重複最少。|Cards allowed this round: {0}. Next, see which ones repeat the added cards least.
「{0}」沒有被加減分，{1}|“{0}” was not adjusted. {1}
「{0}」調最多的是「{1}」{2}，{3}|Biggest change for “{0}”: “{1}” {2}. {3}
名次仍是第 {0} 名。|It stays at #{0}.
從第 {0} 名變成第 {1} 名。|It moves from #{0} to #{1}.
看「目前補了哪些段落」：照比例最缺「{0}」。下一輪，補得少的段落扣分也少。|See “Sections filled so far”: by proportion, “{0}” is the shortest. Next round, sections with fewer cards lose fewer points.
有 {0} 張沒碰到紅線，但找不到夠好的替代牌，所以照樣留下。|Cards short of the red line: {0}. No replacement was good enough, so nothing was swapped.
「{0}」只有 {1}，沒到門檻 {2}，所以換成「{3}」。|“{0}” has only {1}, below its {2} threshold, so it was swapped for “{3}”.
「{0}」：替代牌至少要有 {1}。「{2}」有 {3}，改善最多，所以換上。|“{0}”: a replacement needs at least {1}. “{2}” has {3} and improves the most, so it goes in.
「{0}」：「{1}」可以替代它，但一次最多換一張，這次先換改善更多的。|“{0}”: “{1}” could replace it, but only one card can be swapped, and another swap improves more.
「{0}」：替代牌至少要有 {1}，可以放的牌都沒達到，所以留下。|“{0}”: a replacement needs at least {1}. No allowed card reached that, so it stays.
第 {0} 格|Dim {0}
{0} 格的乘積|Products of {0} dims
列出影響最大的 8 格。左邊是「{0}」自己的數字，右邊是「{1}」段落讀完手牌後的輸出。同號相乘會加分，異號會扣分。單獨一格沒有「這格代表下雨」之類的固定意思。|The 8 most influential dimensions. Left: the vector for “{0}”. Right: the “{1}” section’s output after reading the hand. Matching signs add to the score; opposite signs subtract. No single dimension has a fixed meaning such as “rain”.
{0}，{1}%|{0}, {1}%
「{0}」的權重|Weight of “{0}”
角度 {0} 的比重表|Weight map for angle {0}
角度 {0}|Angle {0}
{0} 張起手牌，補成 {1} 張|{0} starter cards, filled to {1}
起手牌是{0}。墨池要再補 {1} 張，一次只補一張，每補一張就把整手牌重讀一次。|The starter is {0}. Mochi adds {1} cards, one at a time, and rereads the whole hand after each.
張數、時代和不抽的牌，照你在墨池的設定。|Card count, era and left-out cards follow your Mochi settings.
你在墨池選了只補一種花色。這裡只能拆「全部」花色的補法，所以這一手改用全部花色補；要照那個花色看，請看「AI 多常補」或「避開重複」。|You chose to fill only one category in Mochi. This view can only take apart fills from all categories, so this hand uses All. To follow that category, use Draw odds or Compare draws.
模式「{0}」、分級「{1}」、尺度「{2}」、溫度倍率 {3}、種子 {4}。使用一般模型、全花色連鎖補牌，沒有帶入最近抽過的牌。|Mode “{0}”, rating “{1}”, content level “{2}”, temperature multiplier {3}, seed {4}. Uses the general model with chained filling across all sections. No batch history from the workbench is included.
模式「{0}」、分級「{1}」、尺度「{2}」、溫度倍率 {3}、種子 {4}。使用一般模型、全花色連鎖補牌，會避開你在墨池最近抽過的牌。|Mode “{0}”, rating “{1}”, content level “{2}”, temperature multiplier {3}, seed {4}. Uses the general model with chained filling across all sections, avoiding cards you drew recently in Mochi.
共 {0} 格。按「播放」會自己往下走；← → 換格，Shift 加 ← → 換到前後一張牌，空白鍵播放或暫停。任何一張牌都能點開看。|{0} steps in total. “Play slowly” advances on its own. Use ← → to change step, Shift + ← → to change card, and Space to play or pause. Click any card for details.
每張牌先變成 {0} 個數字|Each card becomes {0} numbers
「{0}」的前 12 格|First 12 dimensions of “{0}”
段落：{0}|Section: {0}
藍色是正數，紅色是負數，越深離 0 越遠。其餘 {0} 格也參加計算，但沒有放進這一頁。|Blue is positive, red is negative, and darker is further from 0. The other {0} dimensions are used too, but are not shown here.
「{0}」對「{1}」：{2} 格相乘|“{0}” × “{1}”: product over {2} dimensions
√{0}，避免數字過大|√{0}, keeps values from growing too large
{0} 個分數換成比重|{0} scores turned into weights (softmax)
提問者：{0}|Query: {0}
點名字換一個對照。這裡看的是第 {0} 遍的角度 {1}。提問者也會互相看。|Click a name to compare another. This is pass {0}, angle {1}. Queries also attend to each other.
用 {0} 個角度，看 {1} 遍|{0} angles, read {1} times
每個角度注意不同的關係，例如有的看衣服和場景合不合。看完一遍，帶著結果再看下一遍。|Each angle looks for a different relationship, such as whether the clothes suit the scene. After one pass, the next one starts from the result.
第 {0} 遍的八張比重表|Pass {0}: eight weight maps
讀完手牌，替「{0}」算一個分數|After reading the hand, score “{0}”
每張牌都拿自己的 {0} 個數字，去乘所屬段落的輸出。{1} 張牌同時這樣算，這裡放大其中一張。|Each card’s {0} numbers are multiplied by its section’s output. All {1} cards are scored at once; here is one up close.
「{0}」的分數怎麼加出來|How the score for “{0}” adds up
貼題 {0}|Theme lift {0}
貼題 {0}。|Theme lift {0}.
貼題 {0}　有關 {1}|Theme lift {0} · Relevance {1}
程式從 {0} 種方向（{1}），各找出可以當主軸的牌。|The program looks in {0} directions ({1}) for cards that could lead.
另外還有 {0} 張。|{0} more not shown.
另有 {0} 次因為不屬於這幾種方向而跳過，{1} 次因為該方向已滿 10 張而跳過。|Also skipped: {0} outside these directions, and {1} because the direction already had 10 cards.
抽第 {0} 個|Draw {0}
第 {0} 個構想從「{1}」出發，抽到「{2}」|Idea {0} starts from “{1}” and draws “{2}”
{0} 個構想比一比，留下「{1}」|{0} ideas compared; “{1}” wins
切題原值 {0}，比最高的低 {1}。留下。|Raw theme fit {0}, {1} below the best. Kept.
切題原值 {0}，比最高的低 {1}。分數較低。|Raw theme fit {0}, {1} below the best. Lower score.
切題原值 {0}，比最高的低 {1}。淘汰：{2}。|Raw theme fit {0}, {1} below the best. Dropped: {2}.
第 {0} 張：主軸牌「{1}」直接放進手牌|Card {0}: lead card “{1}” goes straight into the hand
第 {0} 張：把手上 {1} 張重讀一次|Card {0}: reread the {1} cards in hand
「{0}」提問者正在看哪些牌|What the “{0}” query is reading
最後一遍八個角度的平均，六個提問者和 {0} 張牌合計 100%；水的高度以本格最大值為滿。比重不等於決定原因。|Average of the last pass’s eight angles. The six queries and {0} cards total 100%. Water height is relative to the largest value here. Weight is not the reason for a pick.
現在放「{0}」，合適嗎？模型說 {1}|Does “{0}” fit now? The model says {1}
這一輪跟拍「{0}」，它就是最後抽中的那張。先照整手牌算分，再拉回一部分到主題的基準分，免得牌越補越多、越走越偏。|This round follows “{0}”, the card that gets drawn. It is scored on the whole hand, then pulled partway back to the theme baseline so the fill does not drift as cards are added.
這一輪跟拍「{0}」，它就是最後抽中的那張。這是第一次補牌，還沒有基準分，直接用整手牌算出來的分數。|This round follows “{0}”, the card that gets drawn. It is the first card, so there is no baseline yet and the whole-hand score is used directly.
主題基準是補第 {0} 張時定下的，之後不再變。|The theme baseline was set at card {0} and does not change after that.
機率只是起點，「{0}」加減後是 {1} 分|Probability is only the start: “{0}” ends up at {1}
「{0}」一項一項加減|Adjustments for “{0}”, term by term
各項用正式公式拆開，錄製時已和程式的總分核對，最大誤差 {0}。|Terms come from the actual scoring formula and were checked against the program’s total while recording. Largest error: {0}.
從第一名往下查，擋掉 {0} 張|Checked from the top down: {0} cards blocked
分數再高，也要通過規則。每張都模擬放進手牌，會重複、會擠掉別張、不該出現的就跳過。{0}|Even top scores must pass the rules. Each card is tested in the hand and skipped if it repeats, pushes out another card or does not belong. {0}
留滿 {0} 張就停。|Checking stops once {0} cards are kept.
張機率達到 {0} 的門檻|cards at or above the {0} threshold
後面 {0} 張|{0} cards not reached
原本第 {0} 名|Was #{0}
只排可以放的 {0} 張，這裡列出調整前後的前幾名。「這段已補的張數」照同分級作品的真實比例換算，補得越多扣得越多。|Only the {0} allowed cards are ranked; the top ones before and after are shown. “Cards already in section” is based on real proportions at the same rating: the more added, the bigger the penalty.
{0} 張進抽籤，抽中第 {1} 名「{2}」|{0} cards in the draw; #{1} “{2}” is drawn
排名高的機會大，但不是每次都選第一名。這一輪溫度 {0}；溫度越低，越集中在第一名。|Higher ranks have better odds, but first place does not always win. Temperature this round: {0}. Lower values favor first place more.
「{0}」進入手牌，成為第 {1} 張|“{0}” joins the hand as card {1}
在 {0} 個構想裡總分最高（{1}）。|Highest total of {0} ideas ({1}).
只看起手牌時，模型給它的機率是 {0}。|With the starter alone, the model gave it {0}.
模型機率 {0}，加減分後在可放的牌中排第 {1}。|Model probability {0}; ranked #{1} among allowed cards after adjustments.
加最多分的是「{0}」{1}。|Biggest boost: “{0}” {1}.
加最多分的是「{0}」{1}、「{2}」{3}。|Biggest boosts: “{0}” {1}, “{2}” {3}.
避免重複後排第 {0}。|Ranked #{0} after reducing repeats.
抽籤亂數 {0} 落在它的範圍 {1}–{2}，抽中的機會 {3}。|The random number {0} landed in its range, {1}–{2}. Draw chance: {3}.
它會自動帶出{0}。之後的規則檢查會算進去，但不佔這 {1} 張。|It brings in {0}. Later rule checks include this, but it does not count toward the {1} cards.
照比例約 {0}|about {0} by proportion
程式挑了 {0} 張：有重複字詞的優先，再來是放進去時機率最低的。假裝它不在，看其他牌還支不支持它。|Cards selected for checking: {0}. Repeated words come first, then the lowest probability when added. Each is taken out to see whether the rest still support it.
第 {0} 張，跟別張有重複字詞|Card {0}, shares words with another card
門檻 {0}，留下|Threshold {0}, kept
門檻 {0}，換掉|Threshold {0}, swapped out
門檻 {0}，沒過，但留下|Threshold {0}, not met but kept
第 {0} 張換成「{1}」。|Card {0} was swapped for “{1}”.
另外 {0} 張|Other cards: {0}
{0} 張補完，看看最後的順序|{0} cards added: see the final order
「{0}」是第 {1} 個放進去的。最後它仍然排第一。|“{0}” was number {1} to be added, and it still comes first.
「{0}」是第 {1} 個放進去的。它是跟著主軸抽的第一張，也就是主題牌，所以交出結果時排第一。|“{0}” was number {1} to be added. It is the first card drawn after the lead, the theme card, so it comes first in the output.
第 {0} 個放　{1}|Added #{0} · {1}
第 {0} 個放　{1}　自檢換過|Added #{0} · {1} · swapped in self-check
同一組設定跑了 {0} 次：原版、加上記錄的版本、再跑一次原版。三次結果完全相同，才寫出這份資料。|The same settings ran {0} times: original, with recording, then original again. This data was saved only because all three results matched exactly.
每張牌的加減分，加回去等於程式的總分（最大誤差 {0}）。|Each card’s adjustments add up to the program’s total (largest error {0}).
逐格相乘的分數等於模型輸出（最大誤差 {0}）。|Dot-product scores match the model’s output (largest error {0}).
{0} 次抽籤，亂數的落點都等於實際抽到的牌。|Draws checked: {0}. Every random number landed on the card actually drawn.
{0} 次，共 {1} 組|{0} runs, {1} hands
完整的 {0} 維向量，只留局部。|Full {0}-dimensional vectors; only parts are kept.
{0}，Python {1}，NumPy {2}。當時的檔案：|{0}, Python {1}, NumPy {2}. Files at the time:
這是你給的起手牌。{0}|This is one of your starter cards. {0}
它在補第 {0} 張時被選中。{1}|It was picked as card {0}. {1}
它在補第 {0} 張時被選中，後來自檢換成「{1}」。{2}|It was picked as card {0}, then swapped for “{1}” in the self-check. {2}
它是自檢時換進來的，取代第 {0} 張。{1}|It was swapped in during the self-check, replacing card {0}. {1}
它是起手牌自動帶出的，不佔補牌張數。{0}|The starter brought it in automatically. It does not count toward the cards added. {0}
它是「{0}」自動帶出的，不佔補牌張數。{1}|“{0}” brought it in automatically. It does not count toward the cards added. {1}
它最後沒有被選中。{0}|It was not picked. {0}
在第 {0} 輪排第 {1} 名，但被擋下：{2}。|Round {0}: ranked #{1}, but blocked. Reason: {2}.
第 {0} 輪抽籤抽中了它。|Round {0}: drawn.
在第 {0} 輪進了抽籤，抽中的機會 {1}，亂數沒有落在它的範圍。|Round {0}: entered the draw with a {1} chance, but the random number landed elsewhere.
在第 {0} 輪可以放，但沒進抽籤：{1}。|Round {0}: allowed, but left out of the draw. Reason: {1}.
在第 {0} 輪可以放，調整後排第 {1}，沒排進抽籤的前 {2} 名。|Round {0}: allowed and ranked #{1} after adjustments, outside the top {2} that entered the draw.
第 {0} 輪的機率|Probability in round {0}
照目前手牌的分數 {0}，跟主題基準混合後 {1}。|Current-hand score {0}; {1} after blending with the theme baseline.
沒有調整，維持 {0}。|No adjustments; stays at {0}.
第 {0} 輪|Round {0}
只有「{0}」|Only “{0}”
第 {0} 輪，{1}|Round {0}: {1}
第 {0} 輪，{1}，機率 {2}|Round {0}: {1}, probability {2}
第 {0} 輪，手上，機率 {1}|Round {0}: In hand, probability {1}
直條是那一輪的機率，滿格為 {0}。橫線代表沒有逐項紀錄。點一格跳到那一輪。|Bars show that round’s probability; a full bar is {0}. A dash means no itemized record. Click one to jump to that round.
找牌：中文或英文|Find a card
找想要的牌|Find a card you want
AI 最常補的牌|Most added by AI
圖裡|In art
AI 多常補|How often AI adds it
按 AI補牌，最常補到誰。|What Smart Fill adds most often.
停了，已補的 {0} 次留著。|Stopped. The {0} fills so far are kept.
上一份還在收尾，等它結束就接著抽…|The last job is finishing. This starts right after…
先看第一次按的，已補 {0}／{1} 次，越來越準|First press only for now: {0} of {1}
正在補，{0}／{1} 次|Filling: {0} of {1}
先看第一次按的；正在算連著按的平均，{0}／{1} 次|First press only for now; averaging: {0} of {1}
正在連著按，{0}／{1} 次，好了會更準|Pressing more: {0} of {1}
正在比是哪張牌帶來的，{0}／{1} 次|Finding which card causes it: {0} of {1}
% 是連著按時，平均每次會補到它的機會；試了 {0} 次|% = average chance per press, from {0} tries
% 是第一次按會補到它的機會；試了 {0} 次|% = chance on the first press, from {0} tries
% 是按一次會補到它的機會|% = chance that one fill adds it
合成池或規則換過了。|The pool or rules changed. 
正在重新補，好了會自己換；下面還是|Filling again; this will update by itself. Below is still the result for 
{0}的結果。|{0}.
上一次的結果。|the last hand.
停下來了。|Stopped. 
已補好的都在下面。|Everything finished so far is below.
接著算|Continue
補牌模型沒學過{0}，這次沒有送進去算，也不會補出來。|The fill model never learned {0}, so it was left out here and will never be added.
這幾張都超過這個分級。換分級，或再放一張。|All of these are above this rating. Change the rating or add another card.
先放一張牌進合成池，這裡會列出 AI 最常補的牌。|Put a card in the pool to see what AI adds most often.
正在補，第一批數字馬上就到…|Filling. First numbers in a moment…
補不到|Never added
裡面有補牌模型沒學過的牌，補不出來。|One of these is unknown to the fill model, so they can never all be added.
補牌模型沒學過這張牌，不會補出來。想要就自己放進合成池。|The fill model never learned this card. To use it, add it to the pool yourself.
不會補|Never added
AI補牌不補角色和畫質詞。想要就自己放進合成池。|Smart Fill never adds characters or quality words. To use this card, add it to the pool yourself.
這張超過你選的分級，所以不會補。|This card is above the rating you picked, so it is never added.
照你選的尺度，這張不會補。|Your content level settings rule this card out, so it is never added.
照你在墨池的設定，這張不會補。|Your Mochi settings rule this card out, so it is never added.
這張在你的廢字簍裡，所以不會補。|You blocked this card, so it is never added.
這張在你的AI補牌跳過清單裡，所以不會補。|This card is on your Smart Fill skip list, so it is never added.
你沒選男生，這張要有男生，所以不會補。|This card needs a boy and you haven't picked one, so it is never added.
你沒選女生，這張要有女生，所以不會補。|This card needs a girl and you haven't picked one, so it is never added.
你選了要有人物，這張是沒有人的畫面，所以不會補。|You picked a character, and this card is for images without people, so it is never added.
你開了抽角色，長相留給角色決定，所以不會補。|Draw characters is on, so looks are left to the character and this card is never added.
你勾了{0}群組，這張不在裡面，所以不會補。|Your {0} group is on and this card isn't in it, so it is never added.
你勾了{0}群組，這張在裡面：抽牌時會從群組抽，AI 不會補。|This card is in your {0} group: it comes from the group when you draw, not from Smart Fill.
你選了只補{0}，所以這張不會補。|You chose to fill {0} only, so this card is never added.
這張是別的時代的牌，跟現在的時代不合，所以不會補。|This card belongs to another era, so it is never added.
「{0}」照現在的設定不會補，所以不會一起出現。|Your settings rule out “{0}”, so these never appear together.
模型沒學過它，跟手牌沒有關係。|The model never learned it. Your hand makes no difference.
是設定擋掉的，跟手牌沒有關係。|Your settings rule it out. Your hand makes no difference.
照現在的設定不會補|Ruled out by your settings
這次很難|Unlikely
試了 {0} 次都沒補到；連按 {1} 次也多半補不到。想要就自己放進合成池。|Not once in {0} test fills, and usually not within {1} presses either. To use it, add it to the pool yourself.
試了 {0} 次都沒補到。|Not once in {0} test fills.
幾乎每次|Almost always
按 AI補牌，幾乎每次都有它。|Almost every Smart Fill adds it.
按 AI補牌，幾乎每次都有這幾張。|Almost every Smart Fill adds all of these.
第一次按，有 {0} 會同時補到這幾張。|The first press has a {0} chance of adding all of these.
第一次按，有 {0} 會補到它。|The first press has a {0} chance of adding it.
正在算連著按的平均，好了會換。|Working out the average over many presses. This will update.
連著按的平均還沒算完。|The average over many presses isn't finished.
連按 {0} 次，大約有 {1} 次會補到它。|Press {0} times and it appears in about {1}.
連按 {0} 次，大約有 {1} 次會同時補到這幾張。|Press {0} times and all of these appear together in about {1}.
連按 {0} 次，多半補不到它。|Press {0} times and it usually never appears.
連按 {0} 次，多半補不到這幾張。|Press {0} times and these usually never appear together.
第一次幾乎都有，之後每次約 {0}。|Almost certain on the first press, then about {0} each time.
第一次幾乎都有，之後幾乎沒有。|Almost certain on the first press, then almost never.
第一次有 {0}，之後每次約 {1}。|{0} on the first press, then about {1} each time.
第一次有 {0}，之後幾乎沒有。|{0} on the first press, then almost never.
通常第 1 次就會補到。|It usually appears on the first press.
通常第 {0} 次會補到。|It usually appears by press {0}.
最近剛出過，所以下一次很難；通常第 {0} 次會補到。|It came up recently, so the next press is unlikely. It usually appears by press {0}.
第一次不容易；通常第 {0} 次會補到。|The first press is unlikely. It usually appears by press {0}.
AI 補到 {0}，圖裡 {1}。|AI adds it {0} of the time; {1} of art has it.
AI 特別愛補這張，不是大家都這樣畫。|A favorite of the AI, more than of artists.
AI 比大家更常用它。|AI uses it more than artists do.
跟大家畫的差不多。|About as often as artists draw it.
大家比 AI 更常畫它。|Artists draw it more than AI adds it.
不查「{0}」|Stop checking “{0}”
同一次全部都有|All in one fill
想補到|Looking for
同一次都有|All together
再從清單點幾張，一起查|Pick more from the list to check together
從清單點牌…|Pick from the list…
＋ 再加一張|+ Add another
圖裡 {0}|{0} in art
一起查最多 {0} 張。|Check up to {0} cards together.
再列一些|Show more
還沒補到牌。|Nothing added yet.
在池裡|In pool
想讓它別一直出現？|Seeing it too often?
看「避開重複」開和關差在哪|See what “Avoid repeats” changes
手牌太多，只比前 {0} 張。|Large hand: only the first {0} cards are compared.
是哪張牌帶來的|Which card causes it
手牌只有一張，沒有可以比的。|Only one card in hand, so there is nothing to compare.
還沒比完，按「接著算」就會繼續。|Not finished. Press Continue to go on.
等一下會一張一張拿掉手牌再補，看少掉多少。|Next, each card is taken out in turn to see how much the chance drops.
兩張一起才會帶出它：|These two bring it out together: 
這幾張一起才會帶出它：|These bring it out together: 
{0}，少一張就掉很多。|{0}. Take one away and the chance drops sharply.
主要是{0}。|Mostly {0}. 
拿掉它，第一次按會補到的機會從 {0} 掉到 {1}。|Without it, the first-press chance falls from {0} to {1}.
拿掉「{0}」，第一次按反而比較容易補到，從 {1} 變成 {2}。|Taking out “{0}” makes it more likely on the first press: from {1} to {2}.
第一次按都沒補到它，拿掉哪一張都比不出來。|It never came on the first press, so there is nothing to compare.
第一次按|First press
這手牌很難補到它，拿掉哪一張都一樣。|This hand rarely gets it, whichever card you take out.
才補到 {0} 次，看不出是哪張牌帶來的。|Added only {0} times, too few to tell which card causes it.
拿掉哪一張都差不多，不是靠某一張帶來的。|Taking out any card changes little. No single card causes it.
現在|Now
拿掉「{0}」|Without “{0}”
連抽幾次，2 到 {0}|Presses in a row, 2 to {0}
連抽 {0} 次|Run {0} presses
接下來|Next 
看按到第幾次|Choose a press number
看細節|Details
到這次為止補到過|Added by this press
只看那一次|That press only
怎麼算的|How it works
按到第 {0} 次為止，|By press {0}: 
幾乎一定補到過|almost certainly added
有 {0} 補到過|{0} chance it was added
只看第 {0} 次：{1}|Press {0} alone: {1}
再抽一批，更準|Run more, more accurate
正在連抽，{0}／{1} 次|Running: {0} of {1}
已連抽 {0} 遍，最多看 {1} 次|{0} runs done; up to {1} presses
還沒連抽|Not run yet
連按 {0} 次，有 {1} 至少補到一次（大概 {2}～{3}）。|{1} chance of getting it at least once in {0} presses (roughly {2} to {3}). 
{0} 次裡大概出現 {1} 次。|It appears about {1} times in {0} presses. 
剛出過的牌，下一次幾乎不會再出現。|Right after it appears, the next press almost never repeats it.
剛出過，下一次又出現的機會 {0}。|Right after it appears, the next press repeats it {0} of the time.
你在墨池選引擎先抽：底牌每次重抽。這裡用池中的牌起手，當參考。|Mochi is set to Engine first, which redraws the base each time. This starts from your pool, so treat it as a guide.
「避開重複」現在是開的，這裡照開的算。|“Avoid repeats” is on, so this is counted with it on.
「避開重複」現在是關的，這裡照關的算。|“Avoid repeats” is off, so this is counted with it off.
第一次按，試了 {0} 次|First press, tried {0} times
補到 {0} 次。|Added {0} times. 
次數有限，真正大概在 {0}～{1}|Limited sample: the true chance is roughly {0} to {1}
一次都沒有，機會應該低於 {0}|Not once: the chance is probably below {0}
一格是一次，亮的那幾格有補到。|One square per fill. Lit squares added it.
一格是一次，亮的那幾格有補到。這裡畫最近 200 次。|One square per fill. Lit squares added it. Showing the latest 200.
這裡畫最近 200 次。|Showing the latest 200.
用跟墨池一樣的 AI補牌，把這手牌補 {0} 次，數第一次按會補到幾次。一次補 {1} 張。|This hand is filled {0} times with the same Smart Fill as Mochi, counting how often the first press adds each card. Each fill adds {1} cards.
「是哪張牌帶來的」：一次拿掉一張再補 {0} 次，看少掉多少。|“Which card causes it”: take out one card at a time, fill {0} more times and see how much the chance drops.
「接下來 {0} 次」：從現在連按 {1} 次，每一次都記得前面補過什麼；這樣重來 {2} 遍，遍數越多越準。大的 % 就是這些的平均。|“Next {0}”: press {1} times in a row, each remembering what came before. Repeated {2} times; more runs are more accurate. The big % is the average of these.
「圖裡」是另一回事：同時有合成池這些牌的圖，有多少張也有它。|“In art” is separate: of the images with every pool card, how many also have it.
這次有用顯示卡加速（{0!}）。只是比較快，機率跟用 CPU 算的一樣準。|This run used your graphics card ({0!}). It is only faster; the chances are as accurate as on the CPU.
顯示卡加速中|Using graphics card
避開重複，開和關差在哪|Avoid repeats: on vs off
開著和關著都連抽過才比得出來。|Both sides need repeated fills before they can be compared.
兩邊都連抽來比|Run both and compare
才連抽 2 次，前面的牌還不夠比。多抽幾次再看。|Two presses are too few to compare. Try more.
這手牌不套用「避開重複」，開和關補到的牌完全一樣。手牌指定了地點時常會這樣，會優先守住場景。|“Avoid repeats” does not apply to this hand: on and off add exactly the same cards. This is common when the hand names a place, because keeping the scene comes first.
這次差不多。|About the same this time.
開著比較不會補到同一套。|With it on, you get the same set less often.
這次開著反而比較常補到同一套。|This time, the same set came up more often with it on.
跟前面某一次超過一半一樣|more than half the same as an earlier fill
{0} 次裡有 {1} 次。|{1} of {0} fills.
最像的兩次是第 {0} 和第 {1} 次，{2} 張一樣：{3}|Closest pair: fills {0} and {1}, sharing {2} cards: {3}
再抽一批來比|Run more and compare
幾乎每次都會補到|Added almost every time
連著按，每次約 {0}|About {0} each press
第一次按約 {0}|About {0} on the first press
試 {0} 次，一次都沒補到|Not once in {0} tries
再補 200 次|Run 200 more
補越多次越準|More fills, more accurate
下載|Download
解開|Unpack
整理|Prepare
大約 {0} 分鐘|About {0} min
大約 {0} 秒|About {0} sec
快好了|Almost done
先下載圖庫的統計資料|Download the art statistics first
有了它，就知道大家畫這種圖時還會畫什麼，每張牌的水位就是它多常出現。不下載的話，另外三種看法照常能用。|It shows what else artists draw in pictures like this; the water level on each card is how often it appears. The other three views work without it.
硬碟空間不夠，還缺 {0} MB|Not enough disk space: {0} MB short
要下載 {0} MB，裝好佔 {1}。清出空間再下載；另外三種看法不需要它，照常能用。|It is a {0} MB download and takes {1} once installed. Free up space, then download. The other three views work without it.
下載中|Downloading
正在檢查檔案|Checking the file
{0} MB 都下載好了，確認沒有壞掉。|All {0} MB downloaded. Making sure nothing is damaged.
正在解開|Unpacking
解開後佔 {0}。|Takes {0} once unpacked.
正在整理|Preparing
排成查得快的樣子，只要做這一次。|Sorting it for fast lookups. This happens only once.
馬上換成真的牌。|Real cards are on the way.
停下來了|Stopped
已下載的 {0} MB 留著，隨時可以接著下載。|The {0} MB already downloaded is kept. Continue whenever you like.
連線斷了，正在重連…|Connection lost. Reconnecting…
已下載的 {0} MB 還在，接上就會繼續。|The {0} MB already downloaded is safe. It continues once reconnected.
有一小段壞了，正在重抓|A small part was damaged. Fetching it again
只重抓壞掉的那一段，抓好就繼續。|Only the damaged part is fetched again, then it continues.
連不上下載的地方|Cannot reach the download
檢查網路後再試一次。已下載的 {0} MB 還在，會從這裡接著下載。|Check your connection and try again. The {0} MB already downloaded is kept, and it continues from there.
檢查網路後再試一次。|Check your connection and try again.
清出空間再按一次，不用重新下載。|Free up space and press again. No need to start over.
下載的檔案不對|The downloaded file is wrong
重抓幾次內容還是不對，晚點再試。|It was still wrong after several tries. Try again later.
這個版本的資料下載不到了|This version is no longer available
更新墨池再試一次。|Update Mochi and try again.
沒裝成功|Installation failed
再試一次；還是不行，詳情在 data/setup.log。|Try again. If it still fails, see data/setup.log.
這台沒有圖庫的統計資料|No art statistics on this computer
另外三種看法不需要它，現在就能用。|The other three views work without it.
正在整理這台的圖庫資料|Preparing the art data on this computer
整理了 {0}%。只要做這一次，好了會自己出現。可以先看別的。|{0}% done. This happens only once and appears by itself when ready. Feel free to look at another view.
整理了 {0}%。|{0}% done. 
只要做這一次，好了會自己出現。可以先看別的。|This happens only once and appears by itself when ready. Feel free to look at another view.
這台少了計算用的套件|A required package is missing
裝好 NumPy，再打開墨池就能用。另外三種看法照常能用。|Install NumPy and reopen Mochi. The other three views still work.
圖庫資料沒整理成功|The art data could not be prepared
重開墨池會再整理一次。另外三種看法照常能用。|Reopen Mochi to try again. The other three views still work.
連不到墨池的伺服器|Cannot reach the Mochi server
確認它開著，再試一次。手上的牌都還在。|Make sure it is running, then try again. Your cards are still here.
這次沒算出來|That did not work
手上的牌都還在，再算一次就好。|Your cards are still here. Just try again.
連不到墨池的伺服器。確認它開著，再試一次。|Cannot reach the Mochi server. Make sure it is running, then try again.
圖庫資料更新好了。|Art data updated.
圖庫資料 {0}%|Art data {0}%
大家畫這種圖時，還會畫什麼|What else artists draw in pictures like this
先不要，看 AI 多常補|Not now, show AI
先看 AI 多常補|Show AI instead
刪掉已下載的|Delete download
清好了，再看一次|Space freed, check again
接著下載|Continue download
圖庫資料的進度|Art data progress
全部進度|overall
下載 {0} MB，會佔硬碟 {1}。之後可以在「怎麼算的」裡刪掉。|{0} MB download, {1} on disk. You can delete it later under “How it works”.
可以離開這頁，或關掉網頁，會繼續下載。|You can leave or close this page. The download continues.
示意|Example
更新圖庫資料|Update art data
更新中 {0}%，照常能看。|Updating: {0}%. You can keep using this view.
留著|Keep
刪了就看不到這一頁，要看得再下載一次。|This view stops working until you download it again.
確定刪除|Delete
更新停在一半，現在的照常能看。|The update stopped partway. The current data still works.
有新的圖庫資料（{0} MB）。|New art data is available ({0} MB).
更新|Update
下載的圖庫資料佔 {0}。|The downloaded art data takes {0}.
刪除下載的資料|Delete downloaded data
幾乎每張都有它|Almost every image has it
100 張裡有 {0} 張有它|{0} in 100 images have it
1000 張裡有 {0} 張有它|{0} in 1,000 images have it
幾乎沒有|Almost none
停止|Stop
停下來，已算好的留著|Stop and keep what is done
很合|great fit
普通|Normal
勉強|weak fit
補進來的牌|Cards added
上一張|Previous
下一張|Next
上一張（←）|Previous card (←)
下一張（→）|Next card (→)
播放|Play
播放速度|Playback speed
一張一張看|Step through
收起細節|Close details
看它補一次|Watch one fill
一張一張看它怎麼選。|Card by card.
每補一張，就把整手牌重看一遍|After every card, it reads the whole hand again
上一份還在收尾，等它結束就接著補…|The last job is finishing. This starts right after…
正在補一次，大約 3 秒…|Filling once, about 3 seconds…
正在補一次，已經 {0} 秒…|Filling once, {0} seconds so far…
正在重新補…|Filling again… 
正在重新補。|Filling again. 
下面還是|Below is still the result for 
的結果。|.
按「再補一次」重新開始。|Press Fill again to restart.
避開重複第 {0} 次，開著的那一手。|Avoid repeats, draw {0}: the hand with it on. 
避開重複第 {0} 次，關著的那一手。|Avoid repeats, draw {0}: the hand with it off. 
回到第 {0} 次|Back to draw {0}
先放一張牌進合成池，這裡會一張一張播給你看 AI 怎麼補。|Put a card in the pool to watch AI fill it, one card at a time.
補好的樣子|Finished hand
補好了|Done
第 {0}／{1} 張|Card {0} of {1}
第 {0}／{1} 格|Step {0} of {1}
第 {0} 張|Card {0}
第 {0} 張 {1}|Card {0}: {1}
第 {0} 張，共 {1} 張|Card {0} of {1}
第一張先定畫面：要有地方、鏡頭或動作，後面的牌才有東西可以配。|The first card sets the picture: a place, a camera angle or an action the later cards can build on.
它跟手上的牌最合，機會也最大。|It fits the hand best and had the best chance.
它不是最合的那張。每次都用抽的，所以同一手牌每次補出來不一樣。|It was not the best fit. Every pick is a draw, so the same hand fills differently each time.
抽到「{0}」|Drew “{0}”
放進「{0}」|Added “{0}”
{0} 張裡抽一張。|One drawn from {0}. 
能放的只剩這一張。|It was the only card allowed.
這次抽籤：每張牌佔的寬度就是抽中的機會|This draw: each card’s width is its chance
{0}：抽中的機會 {1}，{2}|{0}: {1} chance, {2}
越寬越容易抽中，紅線停在哪張就是哪張。點一張看它為什麼進來。|Wider means more likely. The red line marks the card drawn. Click one to see why it got in.
這一張怎麼當上主軸，一格一格看|How this card became the lead, step by step
這一張分七步，一格一格看：讀手牌、算機率、加減分、擋牌、去重複、抽籤、放進手牌|Seven steps: read the hand, compute odds, adjust scores, block, drop repeats, draw, add
最後再檢查一遍，把{0}換成{1}。|A last check swapped {0} for {1}.
最後再檢查一遍，沒有留下{0}。|A last check dropped {0}.
最後再檢查一遍，有沒有哪張跟別張重複。這次都留下。|A last check looked for overlaps. Everything stayed.
{0} 張補成 {1} 張|From {0} to {1} cards
最後的檢查：拿掉一張再問，一格一格看|The last check: take one out and ask again, step by step
看它在這次補牌裡的遭遇|See what happened to it in this fill
{0}　第 {1} 行|{0}, line {1}
再補一次|Fill again
照你填的種子重新補，從頭看起|Fill again with your seed and watch from the start
換一個種子重新補，從頭看起|Fill again with a new seed and watch from the start
大家畫這種圖時，還會畫什麼。|What else artists draw in pictures like this.
最常出現|Most common
圖裡最多的排前面|Most frequent in art first
特別多|Stands out
又常見、又比平常多的排前面|Common, and more common than usual, first
圖裡多常見|How common in art
多 {0} 倍|{0}× usual
有這些牌時多 {0} 倍|{0}× more common with these cards
比平常少見|Rarer than usual
跟平常差不多|As usual
正在數有這些牌的圖…|Counting images with these cards…
比平常少|Below usual
只從「{0}」照比例抽一張|Draw one from {0} by frequency
{0}沒有圖的資料，沒算進去。|No art data for {0}, so it was left out.
「{0}」和「{1}」在圖裡是同一個標籤，算同一張。|“{0}” and “{1}” are the same tag in art and count as one.
只算前 40 張牌。|Only the first 40 cards count.
有 {0} 張牌不能用，沒算進去。|Left out {0} cards that cannot be used.
先放一張牌進合成池，這裡會列出大家畫這種圖時還會畫什麼。|Put a card in the pool to see what else artists draw with it.
・越常見的越容易抽到| · Common cards are drawn more often
100 張有這些牌的圖裡，有幾張有它；照約 {0}張圖算|Per 100 images with these cards; from about {0} images
有這幾張牌的圖只有約 {0} 張，不太準。|Only about {0} images have these cards, so this is rough. 
找不到同時有這幾張牌的圖。|No images have all of these cards. 
拿掉一張會準一點。|Taking one out helps.
這些圖裡沒有哪張牌特別常出現。|No card stands out in these images.
少放一張牌再看。|Try with one card fewer.
全部的圖|All images
全部的圖（{0}）|All images ({0})
不限分級|No-limit rating
一半|Half
完整|Full
預設：一半頂欄分級＋一半自由，跨級釘牌更順|Default: half rating strength + half free, smoother for cross-rating pins
100% 照 Danbooru 該分級分布，不擋牌|100% Danbooru rating strength with no card blocking
統計分級|Ratings to count
全選|All
照頂欄|Follow top bar
目前圖庫將情色與色情合併計算|Current dataset merges NSFW and Explicit into one bucket
人氣|Popularity
熱門|Popular
頂尖|Top
全站全部的圖|All images in the dataset
收藏數前 20% 的圖|Top 20% most-favorited images
收藏數前 3% 的圖，對齊 AI 補牌的「熱門氛圍」|Top 3% most-favorited images (matches Smart Fill’s Popular vibe)
熱門前 20%|Top 20%
頂尖前 3%|Top 3%
約 {0} 張|About {0} images
有「{0}」|With “{0}”
一張一張加上去，圖越剩越少。最後剩下的那些圖裡，數每張牌出現在幾張。「多 3 倍」是跟平常比，平常是指全部的圖。|Each card added leaves fewer images. In what remains, we count how many have each card. “3× usual” compares with all images.
抽到「{0}」・越常見的越容易抽到|Drew “{0}” · Common cards are drawn more often
拿掉「{0}」，重抽一張|Take out “{0}” and draw another
照比例抽一張|Draw by frequency
越常見的越容易抽到|Common cards are drawn more often
抽一張|Draw one
開和關差在哪。|What turning it on changes.
同一手牌連抽幾次來比|The same hand, drawn several times
停了，抽好的 {0} 次留著。|Stopped. The {0} draws so far are kept.
停了。|Stopped.
停下來了，按「再抽一次」接著抽。|Stopped. Press Draw again to go on. 
正在重新抽。|Drawing again. 
先放一張牌進合成池，這裡會把「避開重複」關著和開著各連抽幾次來比。|Put a card in the pool to compare several draws with “Avoid repeats” off and on.
停下來了。按「再抽一次」開始。|Stopped. Press Draw again to start.
正在抽第 1 次，大約 2 秒…|First draw, about 2 seconds…
出過|Seen
才抽 {0} 次，還看不出差別。|Only {0} draws so far, too early to tell.
兩邊都會避開剛出過的牌，多抽幾次才分得出來。|Both sides avoid cards that just came up. A few more draws will show the difference.
這手牌指定了場景，開和關一樣。|This hand names a scene, so on and off match.
開和關抽到的都一樣。|On and off drew the same cards.
會優先守住場景，所以不套用避開重複。|Keeping the scene comes first, so Avoid repeats does not apply.
手上的牌跟前面都還不夠像，沒有扣分。|No hand was close enough to an earlier one to lose points.
開著，比較不會整套重來。|On: fewer repeats of a whole set.
這幾次還差不多，再多抽幾次。|About the same so far. Draw a few more.
這幾次開著反而比較像。|This time, the hands were more alike with it on.
連抽 {0} 次，挑出最像的兩次來比|Comparing the two closest of {0} draws
最像的兩次有|Closest two share
張一樣|cards
一共看到 {0} 種牌|{0} different cards in all
每一次|Every draw
第 {0} 次：關著有 {1} 張前面出過，開著 {2} 張|Draw {0}: seen before, off {1}, on {2}
前面出過的牌　關 {0} 張　開 {1} 張|Seen before: off {0}, on {1}
第 {0} 次|Draw {0}
前面出過的牌|Seen before
關著 {0} 張|Off {0}
開著 {0} 張|On {0}
第 {0} 次是怎麼補的：|How draw {0} was filled: 
看關著的|With it off
看開著的|With it on
只有關著抽到|Only with it off
兩邊都有|Both sides
兩邊抽到一樣的牌|Both sides drew the same cards
只有開著抽到|Only with it on
沒有一樣的|none in common
沒有|none
關著：第 {0} 和第 {1} 次，{2}|Off: draws {0} and {1}, {2}
開著：第 {0} 和第 {1} 次，{2}|On: draws {0} and {1}, {2}
第 {0} 次，最像前面哪一次|Draw {0}: which earlier one is it closest to
跟第 {0} 次比：關著 {1} 張一樣，開著 {2} 張一樣|Against draw {0}: off shares {1}, on shares {2}
跟第 {0} 次一樣的|Shared with draw {0}
關著：{0}|Off: {0}
開著：{0}|On: {0}
點一根柱子看是哪幾張。開著時，超過虛線就開始避開，越像避得越多。|Click a bar to see which cards. With it on, going past the dashed line starts the avoiding, and more overlap means more of it.
前面還沒有可以比的。|Nothing earlier to compare with.
最像的兩次|Closest two
跟前面某一次超過一半一樣的：關著 {0} 次，開著 {1} 次|More than half the same as an earlier draw: off {0}, on {1}
開著時，這次扣了誰的分|With it on, which cards lost points this time
還是選了|still picked
沒選|not picked
抽第 {0} 張時，手上 {1} 張裡有 {2} 張跟第 {3} 次一樣（{4}），再放它就更像了。|At card {0}, {2} of the {1} cards in hand matched draw {3} ({4}). Adding this one would make it more alike. 
抽第 {0} 張時，手上 {1} 張裡有 {2} 張跟你之前在墨池抽的一手一樣（{3}），再放它就更像了。|At card {0}, {2} of the {1} cards in hand matched one of your recent Mochi draws ({3}). Adding this one would make it more alike. 
抽第 {0} 張時，手上 {1} 張裡有 {2} 張跟第 {3} 次一樣（{4}），再放它就更像了。這個題材少不了它，只扣一部分。|At card {0}, {2} of the {1} cards in hand matched draw {3} ({4}). Adding this one would make it more alike. The theme needs it, so it loses only part.
抽第 {0} 張時，手上 {1} 張裡有 {2} 張跟你之前在墨池抽的一手一樣（{3}），再放它就更像了。這個題材少不了它，只扣一部分。|At card {0}, {2} of the {1} cards in hand matched one of your recent Mochi draws ({3}). Adding this one would make it more alike. The theme needs it, so it loses only part.
數字是排序用的分數，越高越容易被選。扣分只降低機會，不會禁用一張牌。|The numbers are ranking scores: higher is likelier. Losing points lowers the chance but never bans a card.
這一次手上的牌跟前面都不夠像，沒有扣分；通常第 4、5 次起才會有。|This hand was not close enough to an earlier one, so nothing lost points. That usually starts around draw 4 or 5.
怎麼比的|How it is compared
關著是 V7.2，開著是 V7.3：同一個補牌模型，只差「避開重複」這個開關。|Off is V7.2 and on is V7.3: the same fill model, differing only in the “Avoid repeats” switch.
兩邊用同一手牌、同一個種子；下一次種子加 1。每一邊只記得自己抽過的牌。|Both sides use the same hand and seed, and the seed goes up by 1 each draw. Each side remembers only its own cards.
兩邊本來就會避開最近 30 次的同類畫面；開著還會拿整手牌跟前面 100 次比，太像就扣分。你放進合成池的牌和「單人」不算重複。|Both sides already avoid similar scenes from the last 30 draws. With it on, the whole hand is also compared with the last 100, and being too alike costs points. Your pool cards and “solo” never count as repeats.
手牌已經指定場景時，會優先守住場景，開和關的結果會一樣。|When the hand already names a scene, keeping it comes first, and on and off give the same result.
想每次都不一樣就開著；想緊貼原本的題材、不在意重複，就關掉。|Leave it on for variety. Turn it off to stay close to the theme if repeats are fine.
抽到 {0} 次|Up to {0}
第 {0}／{1} 次|{0} of {1}
{0}／{1} 次|{0} of {1}
再抽一次|Draw again
從頭抽|Start over
清掉重來，換一個種子|Clear and start over with a new seed
最多看 {0} 次，按「從頭抽」重來|Up to {0} draws. Press Start over to begin again
按 AI補牌，最常補到誰|What Smart Fill adds most often
看一次|Watch
避開重複|Avoid repeats
一張一張看它怎麼選|See how it picks, card by card
開和關差在哪|What turning it on changes
只補場景|Scene only
只補服裝|Outfit only
只補姿勢|Pose only
只補長相|Looks only
只補人數|People only
只補風格|Style only
只補角色|Characters only
放學路上|After school
上課中|In class
制服基本款|Basic uniform
點開看詳情|Open details
選牌，看看會配上什麼|Pick cards and see what goes with them
{0} 張超過這個分級，這次不算進去|Left out {0} cards above this rating
一次最多看 {0} 張牌。|Up to {0} cards at a time.
合成池清空了。|Pool cleared.
牌沒帶過去：瀏覽器存不了資料。|The cards were not carried over: the browser cannot store data.
在合成池裡|In the pool
比平常|vs usual
英文|English
改回每次換新|New seed each time
照你填的，換牌也不變；同一手牌會補出一樣的結果。|Your seed stays, even when cards change. The same hand gives the same fill.
換牌時會自動換新的。想重看同一次，就把號碼填回來。|Changes with the cards. To see a fill again, type its number back in.
引擎先抽|Engine first
AI先抽|AI first
時代混合|Mixed eras
暗房風格|Darkroom styles
最高品質|Best quality
不補附帶的牌|No extra cards
廢字簍和跳過清單的 {0} 張不抽|{0} trashed or skipped cards are never drawn
避開重複從哪裡算起|Where Avoid repeats starts
照我最近抽的 {0} 手|Follow my last {0} draws
跟在墨池按下去的下一次一樣，會避開你最近抽過的牌。|Same as your next press in Mochi: it avoids cards you drew recently.
從頭開始|Start fresh
當作什麼都還沒抽過。|As if nothing had been drawn yet.
沒有最近抽過的紀錄，從頭開始。|No recent draws, so it starts fresh.
每次補|Each fill
每次補幾張|Cards per fill
模式|Mode
全年齡只有一種|General has only one
換一個|Another
照墨池現在的設定|Using your Mochi settings
沒有照。全部花色、不限時代、廢字簍的牌也會抽。|Not used. All suits, any era, and trashed cards can be drawn.
不照這些|Do not use
照回來|Use again
連不到墨池的伺服器。|Cannot reach the Mochi server. 
確認它開著，再試一次。|Make sure it is running, then try again.
另一手牌還在算。|Another hand is still running. 
等它好了再試一次。|Try again when it is done.
算到一半斷了。|Cut off partway. 
已算好的都留著，再試會接著算。|Finished results are kept. Trying again continues from there.
這次沒算出來。|That did not work. 
再試一次；還是不行就重開墨池伺服器。|Try again. If it still fails, restart the Mochi server.
補牌模型沒辦法從這手牌開始。|The fill model cannot start from this hand. 
再放一張它認得的牌，例如雨或夜晚。|Add a card it knows, such as rain or night.
再試一次|Try again
墨池帶來的牌讀不到，|Could not read the cards from Mochi. 
先用這兩張。|Starting with these two instead.
從墨池帶來，最近 {0} 手也在。這裡不會改動墨池。|From Mochi, with your last {0} draws. Nothing here changes Mochi.
從墨池帶來。這裡不會改動墨池。|From Mochi. Nothing here changes Mochi.
墨池的補牌解析：大家畫這種圖時還會畫什麼、AI 最常補到誰、一張一張看它怎麼選、避開重複開和關差在哪。|Mochi Fill analysis: what else artists draw, what AI adds most, how it picks card by card, and what Avoid repeats changes.
字盒裡的牌：點一下放進合成池，再點一下拿出來|Library cards: click to add to the pool, click again to take out
在這裡試牌，不會改動墨池的合成池。|Try cards here. Your Mochi pool stays as it is.
帶回墨池|Take to Mochi
貼上一段提示詞，詞庫有的變成牌|Paste a prompt; tags in the lexicon become cards
套用存過的牌組|Use a saved deck
合成池：要解析的牌|Pool: cards to analyze
看法|View
真實紀錄：補牌程式執行當下留下的數字。|Recorded: numbers saved while the fill ran.
由紀錄推算：用留下的數字，在這一頁照同一條公式再算一次。|Derived: worked out again on this page from the recorded numbers, with the same formula.
沒有記錄：錄製時沒留下，這裡只告訴你缺什麼。|Not recorded: nothing was saved, so this only tells you what is missing.
避免數字過大|Keeps the numbers from growing too large
亂數|Random number 
它怎麼被選中的|How it was picked
調整後的順序|Order after adjustments
「{0}」、「{1}」|“{0}”, “{1}”
「{0}」、「{1}」、「{2}」|“{0}”, “{1}”, “{2}”
「{0}」、「{1}」、「{2}」、「{3}」|“{0}”, “{1}”, “{2}”, “{3}”
第 {0}／{1} 張，{2}|Card {0} of {1}: {2}
第 {0}／{1} 格，{2}|Step {0} of {1}: {2}
補好了，{0}|Done: {0}
還可以|fair fit
次|presses
關著|Off
開著|On
有 {0} 張不能用，已拿掉|Took out {0} cards that cannot be used
挑牌|Cards
符合張數 {0}|Matches {0}
{0} MB・大約 {1} 秒|{0} MB · about {1} sec left
{0} MB/s・大約 {1} 秒|{0} MB/s · about {1} sec left
{0} MB・大約 {1} 分鐘|{0} MB · about {1} min left
{0} MB/s・大約 {1} 分鐘|{0} MB/s · about {1} min left
{0} MB/s・快好了|{0} MB/s · almost done
{0} MB・快好了|{0} MB · almost done
`.trim().split("\n") : [];
const replayTemplate = line => /\{\d+!?\}/.test(line.split("|", 1)[0]);

export const messages = Object.freeze(Object.fromEntries(copy.trim().split("\n").concat(replayLines.filter(line => !replayTemplate(line))).map((line) => {
  const split = line.indexOf("|");
  return [line.slice(0, split), line.slice(split + 1)];
})));

// {0} is translated again (card names, ratings); {0!} is inserted verbatim
// because it is user content: deck, work, model and workflow names, search text.
const parameterized = String.raw`
ComfyUI 在別台電腦，還沒裝 {0}：請在那台裝|ComfyUI runs on another computer and does not have {0} yet. Install it there.
ComfyUI 還沒裝 {0}，墨池也找不到 ComfyUI 的資料夾：在 ComfyUI Manager 裡裝，或在 config.json 的 comfy.checkpointDir 填 ComfyUI 的 models/checkpoints 資料夾，再重開墨池|ComfyUI does not have {0} yet, and Mochi can’t find the ComfyUI folder. Install it in ComfyUI Manager, or put ComfyUI’s models/checkpoints folder in comfy.checkpointDir in config.json and restart Mochi.
跟 Comfy 要放大模型清單失敗：{0}|Could not get the upscale model list from ComfyUI: {0}
伺服器上的卡片群組存檔（{0}）樣子不對，也沒有能用的備份。那份改名成 {1} 留著；之後存的會從空的開始。|The saved card groups on the server ({0}) are damaged and there is no usable backup. That file was kept as {1}; new groups start from an empty file.
伺服器讀不到卡片群組的存檔（{0}）：{1}|The server could not read the saved card groups ({0}): {1}
{0}要是清單|{0} must be a list
{0}最多 {1} 個|{0}: {1} at most
沒設定偏好路徑，改問 ComfyUI 也失敗了：{0}|No preferred folder is set, and asking ComfyUI failed too: {0}
一次最多 {0} 筆|{0} entries at most in one request
內建生圖引擎還不支援「{0!}」（高清修復、修臉、姿勢參考、SDXL 以外的底模要用 ComfyUI）：開 ComfyUI 再試|The built-in engine does not support “{0!}” yet (Hires fix, face fix, pose reference and non-SDXL checkpoints need ComfyUI). Start ComfyUI and try again.
找不到「{0!}」：放到 ComfyUI 的 {1!}|“{0!}” not found. Put it in ComfyUI's {1!} folder.
開不了內建引擎：{0!}|Could not start the built-in engine: {0!}
內建引擎啟動失敗（結束碼 {0}），紀錄在 data/engine.log|The built-in engine failed to start (exit code {0}). See data/engine.log.
內建引擎 {0} 秒還沒開好，紀錄在 data/engine.log|The built-in engine was not ready after {0} seconds. See data/engine.log.
角色群組：{0!}|Character groups: {0!}
從偏好角色拿掉：{0}|Remove {0} from favorite characters
加入偏好角色：{0}|Add {0} to favorite characters
放上自製牌「{0!}」|Layered custom card “{0!}”
{0} 張（{1} 張詞庫裡已經沒有）|{0} cards ({1} no longer in the library)
{0} 張圖・先看 {1} 張|{0} images · showing {1}
跟著「{0}」上來，{1}/{2} 張試印有它：{3}|Included with “{0}” · In {1}/{2} proofs: {3}
LoRA 清單載入失敗：{0}|Could not load LoRA: {0}
底模清單載入失敗：{0}|Could not load checkpoints: {0}
連續失敗三張，停下來了：{0}|Stopped after three consecutive failures: {0}
撤下了 {0} 張|{0} images discarded
印 {0} 張停|Stop after {0}
補 {0} 張|Fill {0}
無限抽 {0} / {1}|Continuous {0} / {1}
無限抽印完 {0} 張，到了設定的張數，停下了|Continuous generation stopped after {0} images, as set
略過 {0} 張：跟印過的一模一樣（固定種子）|Skipped {0}: identical to images already printed with this fixed seed
收掉了 {0} 張取消的|Cleared {0} cancelled images
接著印|Resume
看圖|Images
說明|Wiki
在 Danbooru 查這個 tag|Look up this tag on Danbooru
在 Danbooru 看用這個 tag 的圖（照現在的分級篩選）|Images with this tag on Danbooru (filtered by your current rating)
在 Danbooru 看用這個 tag 的圖（這張牌只看全年齡）|Images with this tag on Danbooru (all-ages only for this card)
在 Danbooru 看這個 tag 的說明|This tag's wiki page on Danbooru
成品牆最多 {0} 張：最舊的先拿下，作品冊的日誌裡都還在|Results hold up to {0} images. The oldest were taken down; they are all still in the Gallery history.
修臉 {0}|Face fix {0}
{0}（預設）|{0!} (default)
{0}（內建 ONNX・推薦）|{0!} (Built-in ONNX · Recommended)
模型已就緒（{0}）|Model ready ({0!})
模型已就緒（目前為 {0}）|Model ready (currently {0!})
安裝 GPU 加速（{0}）|Install GPU acceleration ({0!})
尚未安裝（獨立環境 {0} + 模型 ~937 MB）|Not installed (runtime {0!} + model ~937 MB)
已就緒（{0}・獨立環境）|Ready ({0!} · isolated runtime)
步驟 {0}/{1}|Step {0!}/{1!}
安裝獨立環境中 {0}%…|Installing isolated runtime {0!}%…
下載中 {0}%…|Downloading {0!}%…
下載失敗：{0}|Download failed: {0!}
安裝失敗：{0}|Install failed: {0!}
啟動失敗（HTTP {0}）|Failed to start (HTTP {0!})
確定 {0}%|Sure {0!}%
可能 {0}%|Likely {0!}%
{0} 的底模都用這一套；換成別家的底模會換成那一家的。改過的會描一道底線。|All {0!} models share these settings; other model families have their own. Changed values are underlined.
沒有配合這個底模（{0}）的 LoRA。|No LoRA matches this checkpoint ({0}).
找不到配合這個底模（{0}）的 LoRA。|No matching LoRA found for this checkpoint ({0}).
沒有「{0}」的 LoRA。|No {0} LoRA.
「{0}」裡沒有{1}的 LoRA。|No {1!} LoRA in “{0!}”.
「{0}」裡沒有 LoRA。|No LoRA in “{0!}”.
看全部分類|Show all categories
墨池（{0}）|Ink Pool ({0})
疊印台（{0}）|Fuse Bed ({0})
作品冊（{0}）|Gallery ({0})
這組牌已在別處變更。草稿還在，請重新載入或另存一組。|This deck was changed elsewhere. Your draft is still here. Reload or save it as a new deck.
這組牌已在別處刪除。草稿還在，請重新載入或另存一組。|This deck was deleted elsewhere. Your draft is still here. Reload or save it as a new deck.
這張自製牌已在別處變更。草稿還在，請重新載入或另存一張。|This custom card was changed elsewhere. Your draft is still here. Reload or save it as a new card.
這張自製牌已在別處刪除。草稿還在，請重新載入或另存一張。|This custom card was deleted elsewhere. Your draft is still here. Reload or save it as a new card.
重新載入|Reload
另存一組|Save as a new deck
另存一張|Save as a new card
這張自製牌已刪除。|This custom card has been deleted.
讀不到自製牌，請稍後再試。|Could not load custom cards. Please try again shortly.
牌組不能存這些牌：{0!}。|These cards cannot be saved in a deck: {0!}.
這幾張不會存進牌組（自製牌請到卡冊另存成自製牌）：{0!}。|These won't be saved in the deck (save custom cards from the Card Book instead): {0!}.
沒有可以存進牌組的牌（都是自製牌或詞庫沒有的）。|Nothing here can be saved in a deck (only custom cards or cards not in the lexicon).
牌組最多 {0} 張，目前有 {1} 張，請先移除 {2} 張。|A deck can hold up to {0} cards. You have {1}. Remove {2} to continue.
牌組只能存詞庫裡的牌|Decks can only contain lexicon cards
牌組最多 {0} 張|A deck can hold up to {0} cards
牌組 id 不對|Invalid deck ID
自製牌 id 不對|Invalid custom card ID
伺服器暫時無法存取檔案，請稍後再試。|The server cannot access the file right now. Please try again shortly.
伺服器上的設定檔格式不對，也沒有可用的備份。請修正後再試。|The server settings file is invalid and no usable backup is available. Fix the file and try again.
伺服器上的{0}存檔格式不對。|The server's {0} save file is invalid.
伺服器上的群組勾選存檔格式不對。|The server's group selections save file is invalid.
讀不到{0}（HTTP {1}）|Could not load {0} (HTTP {1})
讀不到{0}（HTTP {1}）：{2!}|Could not load {0} (HTTP {1}): {2!}
{0}的回應格式不對|The response for {0} has an invalid format
找不到「{0}」的 LoRA。|No matching {0} LoRA found.
替換疊印台的 {0} 張牌|Replace {0} cards in Fuse Bed
替換合成池的 {0} 張牌|Replace {0} cards in Ink Pool
加入合成池 · {0} 張牌|Add {0} cards to Ink Pool
「{0}」是禁用角色|“{0!}” is blocked
一共 {0} 張禁用角色被藏著|{0} blocked characters are hidden
用過 {0} 次，{1} 加入|Used {0} times, added {1!}
用過 {0} 次，第 {1} 名，{2} 加入|Used {0} times, rank {1}, added {2!}
還沒用過，{0} 加入|Never used, added {0!}
，{0} 加入|, added {0!}
，第 {0} 名，{1} 加入| · Rank #{0}, added {1!}
繪製 {0}/25 · ComfyUI 即時預覽|Generating {0}/25 · ComfyUI live preview
第 {0} 張|Image {0}
卡面 ✓ {0} 張|Card art ✓ {0} cards
排星河 {0}/{1} · Building the galaxy|Building the galaxy {0}/{1}
載入插畫 {0}/{1} · Loading art|Loading art {0}/{1}
分級：全年齡 {0} → 敏感 {1} 張|Rating: General {0} → Sensitive {1} cards
清空了 {0} 張|Cleared {0} cards
Hires 深度 {0}× · {1}/20|Detailed upscale {0}× · {1}/20
Hires 深度 {0}×|Detailed upscale {0}×
印製中 {0}/25|Generating {0}/25
補 {0} 現代|+{0} · Modern
{0} 張在{1}看不到|{0} images hidden at {1} rating
{0} 件在{1}看不到|{0} saved images hidden at {1} rating
畫面沒有人物：{0}拿下來了|No characters · Removed {0}
同一格只留一張：{0}換成「{1}」|One per slot · Replaced {0} with “{1}”
換回來了：{0}，「{1}」拿下來了|Restored {0}; removed “{1}”
偏好角色還沒存進伺服器：先記在這台瀏覽器，連上後會自動補存|Preferred characters not saved to the server yet. Kept in this browser; will save when reconnected
偏好卡牌還沒存進伺服器：先記在這台瀏覽器，連上後會自動補存|Preferred cards not saved to the server yet. Kept in this browser; will save when reconnected
AI補牌的排除清單還沒存進伺服器：先記在這台瀏覽器，連上後會自動補存|AI fill exclusions not saved to the server yet. Kept in this browser; will save when reconnected
{0}跟「{1}」不是同一個時代，先拿下來了|Removed {0}: different era from “{1}”
（還有 {0} 組）|({0} more conflicts)
「{0}」跟「{1}」同時成立不了，引擎會摘掉其中一個{2}|“{0}” conflicts with “{1}”. The engine will remove one{2}.
原本的底模 {0!} 不在了，這張用 {1!} 印|The original checkpoint {0!} is gone; this image used {1!}
這張用的底模 {0!} 不在了，換別顆重畫畫風會不一樣，先不做|The checkpoint this image used, {0!}, is gone. Another one would change the style, so nothing was done
Hires 好了：{0}×{1}|Upscale ready · {0}×{1}
找不到「{0}」。|No match for “{0!}”.
頻道最多 {0} 個|Up to {0} channels
{0} 位角色|{0} characters
已送 {0}・失敗 {1}|Sent {0} · failed {1}
已送 {0}|Sent {0}
{0}搜尋結果|{0} results
{0}每一格的小分類和張數|{0}: sub-categories and counts per slot
{0}設 0：這一段不抽，這裡設的也不會用到。|{0} is set to 0: this section is not drawn, so these settings have no effect.
{0}設 0：這一段不抽|{0} is set to 0: not drawn
指定的加起來至少 {0} 張，比{1}每張抽 {2} 個多：照指定的抽。|These add up to at least {0} cards, more than the {2} set for {1}. Your numbers here win.
{0}（這格的牌互相衝突，最多 1 張）|{0} (cards here exclude each other, 1 at most)
每張 {0} 張|{0} per image
每張隨機 {0}～{1} 張|{0}–{1} per image at random
{0}～{1} 張|{0}–{1} cards
這組每張抽 {0} 張，衝突的會少抽|{0} from this group per image, fewer if cards conflict
這組每張隨機抽 {0}～{1} 張，衝突的會少抽|{0}–{1} from this group per image at random, fewer if cards conflict
{0}（小分類或張數有調過）|{0} (sub-categories or counts customized)
{0}的小分類|{0} sub-categories
自動：姿勢 {0} 個（自由補），張數不限|Auto: {0} poses (free draw), no limit
自動：姿勢 {0} 個（選格），挑到這格時 1 張|Auto: {0} poses (slot picks), 1 card when this level is picked
{0}（尺度格有調過）|{0} (content levels customized)
挑到這格時每張 {0} 張|{0} per image when this level is picked
挑到這格時每張隨機 {0}～{1} 張|{0}–{1} per image at random when this level is picked
{0}的比對方式|How {0} match
拿掉 {0}|Remove {0!}
最多 {0} 個|Up to {0}
連線超過 {0} 秒沒有回應，接不回這張|No response for {0} seconds; couldn’t get this image back
一直送不出去，停下來了：{0}|Kept failing to send, stopped: {0}
伺服器上的{0}存檔（{1}）壞了，也沒有能用的備份。壞掉的那份改名成 {2} 留著；之後存的會從空的開始。|The server’s {0} file ({1!}) is corrupted and has no usable backup. It was renamed to {2!}; new saves start from empty.
{0} 位|{0} characters
「{0}」加進偏好角色|Added “{0!}” to favorite characters
「{0}」拿出偏好角色|Removed “{0!}” from favorite characters
「{0}」已經是偏好角色|“{0!}” is already a favorite character
我的偏好裡沒有「{0}」。|“{0!}” isn't one of your favorites.
「{0}」是禁用角色，不能加進偏好角色。|“{0!}” is a blocked character and can't be a favorite.
「{0}」對到的 {1} 位都是禁用角色，不能加進偏好角色。|All {1} characters matching “{0!}” are blocked and can't be favorites.
每排 {0} 張|{0} per row
這張修過 {0} 層臉。|Faces fixed {0} times on this image.
修過臉 ×{0}|Faces fixed ×{0}
退回上一層了：還有 {0} 層|Undid the last fix: {0} left
修臉 {0}%|Face fix {0}%
缺 {0}：重開墨池，第一次準備會問要不要裝；裝過了就重開 ComfyUI|Missing {0}. Restart Mochi and First-time setup will offer to install it. Already installed? Restart ComfyUI.
缺 {0}：之前選了不要再問：刪掉 .no-face-fetch 再重開墨池，第一次準備就會問要不要裝|Missing {0}. You chose not to be asked again: delete .no-face-fetch and restart Mochi, and First-time setup will offer to install it.
缺 {0}：ComfyUI 在別台電腦，請在那台裝 Impact Pack、Impact Subpack 和 face_yolov8m.pt|Missing {0}. ComfyUI runs on another computer: install Impact Pack, Impact Subpack and face_yolov8m.pt there.
跟 ComfyUI 要 FaceDetailer 的欄位失敗：{0}|Could not read FaceDetailer inputs from ComfyUI: {0!}
印製中，還有 {0} 張|Generating · {0} remaining
等 ComfyUI 開好，還有 {0} 張|Waiting for ComfyUI · {0} left
等 ComfyUI・還有 {0} 張|Waiting for ComfyUI · {0} left
牌 · {0}|Cards · {0}
拖進合成池就釘住，丟進廢字簍就封鎖|Drag to pin or block
AI 補的 {0} 張|{0} from Smart Fill
AI 補的牌|Added by Smart Fill
點牌：放進合成池或丟進廢字簍|Tap a card to pin or block it
Hires {0}×{1}（原圖 {2}×{3}）|Upscale {0}×{1} (original {2}×{3})
{0}：{1} {2} 張，合成池共 {3} 張|{0} · {1} {2} cards · {3} pinned in total
整體收藏 {0}%|Overall save rate {0}%
撤下 {0}%|Discard rate {0}%
印過 {0} 張，收藏 {1} 張、撤下 {2} 張{3}|{0} generated · {1} saved · {2} discarded{3}
，第 {0} 名| · Rank #{0}
一張牌要在 {0} 張以上印好的圖裡出現過才排：換個花色、清掉搜尋，或多印幾張、收藏喜歡的、撤下不要的。|Cards are ranked after appearing in at least {0} generated images. Try another category, clear the search, or generate more images and save your favorites.
最近 {0}|Last used {0}
收藏 {0}（{1}%）|{0} saved ({1}%)
撤下 {0}（{1}%）|{0} discarded ({1}%)
{0}的成品{1}，{2}，點一下放大|{0} result {1} · {2} · Click to enlarge
先看 {0} 張|Showing {0} images
{0}的成品|{0} result
開啟 Hires 對比：原圖 {0}×{1}，Hires {2}×{3}|Compare original {0}×{1} with upscale {2}×{3}
{0}×{1} → {2}×{3}・點開左右拉動比較|{0}×{1} → {2}×{3} · Click to compare with a slider
原圖 {0}×{1}|Original {0}×{1}
Hires 對比：原圖 {0}×{1}，Hires {2}×{3}|Compare original {0}×{1} with upscale {2}×{3}
（{0} 張詞庫裡已經沒有）|({0} cards no longer in the library)
Discord 設定（自動傳送{0}）|Discord settings (auto sharing {0})
{0}抽不到它|Excluded at {0} rating
放上「{0}」|Layered “{0}”
帶上{0}|Included {0}
拿下「{0}」{1}|Removed “{0}”{1}
，連同它帶上來的{0}|, along with {0}
{0}：{1}，疊上{2}|{0} · {1} · Layered {2}
重做：{0}（Ctrl Shift Z）|Redo · {0} (Ctrl Shift Z)
重做：{0}|Redo · {0}
撤回：{0}|Undo · {0}
付印試印 {0}|Generate proof {0}
分級切回「{0}」|Rating restored to {0}
回到這一版{0}{1}|Composition restored{0}{1}
印製中 {0}%|Generating · {0}%
試印 {0} 的成品，點開看大圖|Proof {0} result · Click to enlarge
試印 {0} 的成品|Proof {0} result
試印 {0}：{1}|Proof {0} · {1}
沒進這張：{0}|Not included: {0}
缺 {0}|Missing {0}
有 {0} 張你的牌沒進去|{0} pinned cards excluded
收起{0}的影子|Collapse {0} additions
再看 {0} 張引擎補的{1}|Show {0} more {1} additions
{0}（{1}）：你的 {2} 張{3}|{0} ({1}) · {2} pinned{3}
，引擎補 {0} 張| · {0} engine additions
{0}的牌在{1}都出不了|{0} has no cards available at {1} rating.
（{0} 張這一級出不了或在廢字簍，先跳過）|({0} unavailable or blocked cards skipped)
{0}出不了，會跳過|Unavailable at {0}; will be skipped
，{0}/{1} 張試印有它：{2}| · In {0}/{1} proofs: {2}
{0}（{1}）{2}{3}。Enter 看選項，Delete 拿掉|{0} ({1}){2}{3}. Enter for options, Delete to remove
跟著「{0}」上來|Included with “{0}”
{0}（{1}）：引擎在試印 {2} 補的。Enter 看選項，可以收下|{0} ({1}) · Added by the engine in proof {2}. Enter for options or to pin
相剋：「{0}」跟「{1}」同時成立不了，引擎會擠掉其中一個|Conflict: “{0}” and “{1}” cannot coexist. The engine will remove one.
呼應：「{0}」配「{1}」，這個地方做這件事剛好|Related: “{0}” and “{1}” suit the same setting.
{0}/{1} 張試印有它；其他張{2}|In {0}/{1} proofs · Others: {2}
跟著「{0}」上來的|Included with “{0}”
帶上了「{0}」|Includes “{0}”
跟「{0}」|With “{0}”
跟「{0}」同時成立不了|Conflicts with “{0}”
試印 {0} 補的。收下就固定在版上，每張都會有|Added in proof {0}. Pin it to include it in every proof.
晾紙繩上有 {0} 張的原檔被刪了|{0} result images have missing originals
這張沒收到：{0}|Excluded from this proof: {0}
試印 {0} 的 POS|Proof {0} prompt
試印 {0}・{1}・你的 {2} 張牌。點開看，或回到這一版|Proof {0} · {1} · {2} pinned cards. Open or restore the composition.
試印 {0}・{1}|Proof {0} · {1}
{0}/{1} 張試印有它|In {0}/{1} proofs
{0}：{1}。點一下回{2}|{0} · {1}. Click to return to {2}
{0}：{1}。點一下看作品冊的日誌|{0} · {1}. Click to open the Gallery log
第 {0} 個人的|Person {0} ·
（藏起來了）|(hidden)
目前走 webhook · {0}|Webhook · {0}
目前走 bot · token {0} · {1}|Bot · token {0} · {1}
還沒套用 —— 按下面的「存設定」才會換成{0}。{1}|Pending changes. Save settings to switch to {0}. {1}
已存 · {0}|Saved · {0}
一張圖只留一個：跟{0} 等 {1} 個互斥|One per image · {1} cards share this slot, including {0}
一張圖只留一個：跟{0}互斥|One per image · Conflicts with {0}
試印 {0}：你的 {1} 張，引擎補 {2} 張|Proof {0} · {1} pinned · {2} engine additions
試印 {0}：引擎補 {1} 張，{2}|Proof {0} · {1} engine additions · {2}
預覽試印 {0}：引擎補 {1} 張・點一下換過去|Preview proof {0} · {1} additions · Click to select
補 {0}|+{0}
換到試印 {0}|Switch to proof {0}
方 {0}|Square {0}
直 {0}|Portrait {0}
橫 {0}|Landscape {0}
{0} / {1} 種|{0} / {1} cards
{0} / {1} 天|{0} / {1} days
{0}（{1}）|{0} ({1})
{0} 張|{0} cards
{0} 張圖|{0} images
沒有一張同時有「{0}」，分別找到這些|No single card has all of “{0!}”; showing each separately
找不到「{0}」，你是不是要找這幾張？|No match for “{0!}”. Did you mean these?
找不到「{0}」，照「{1}」找到這些|No match for “{0!}”; showing cards with “{1!}”
另有 {0} 張沒列出，例如|{0} more not shown, e.g.
另有 1 張沒列出：|1 more not shown:
最符合的|Best match:
Enter 會加入「{0}」|Enter adds “{0}”
點開看詳情；+／− 或在右下角的份量上滾滾輪：調份量|Click for details. Use + / − or scroll on the weight in the corner to change it.
{0}（+／− 或在右下角的份量上滾滾輪：調份量）|{0} (use + / − or scroll on the weight in the corner to change it)
讀取作品配方…|Loading recipe…
選一組牌，再付印。≠ 與選中的不同|Pick a set, then generate. ≠ differs from the selected one
選一組牌，再付印。≠ 表示與已選試印不同。|Pick a set, then generate. ≠ marks what differs from the selected proof.
選一組牌，再付印|Pick a set, then generate
≠ 表示與已選試印不同。|≠ marks what differs from the selected proof.
選牌與規則和墨池各自獨立。|Card choices and rules are separate from the Ink Pool.
拖入圖片|Drop an image here
或選擇檔案|or choose a file
選一張圖片|Choose an image
從相簿或檔案選取|From your photos or files
換一張輪廓清楚的圖|Try an image with clearer outlines
群組 · 建立第一組|Groups · Create the first one
建立第一組|Create the first one
CLI 回傳了純對話以外的事件。|The CLI returned something other than chat.
CLI 回傳了純對話以外的事件（{0}）。|The CLI returned something other than chat ({0!}).
正在把牌加進群組「{0}」|Adding cards to group “{0!}”
加進群組|Added to group
這個類別沒有叫「{0}」的群組|No group named “{0!}” in this category
「{0}」詞庫沒有，換成「{1}」|“{0!}” isn't in the lexicon; used “{1}” instead
「{0}」詞庫沒有，也找不到相近的牌，跳過|“{0!}” isn't in the lexicon and nothing close was found; skipped
「{0}」加了 {1} 張（共 {2} 張）|Added {1} to “{0!}” ({2} in total)
「{0}」已經有這些牌了|“{0!}” already has these cards
這個群組剛在別的地方改過，請再試一次|This group was just changed elsewhere. Please try again.
暫時無法確認收藏，請再試一次|Couldn't confirm this favorite. Please try again.
解析未完成|Parsing didn't finish
分級要是 general、sensitive 或 explicit|Rating must be general, sensitive or explicit
交給助手|Send to assistant
引用這件作品|Reference this work
一次最多引用兩件作品|You can reference up to two works
用這張，保留長相和服裝，背景換成雨夜車站。|Use this one. Keep the appearance and clothing, and change the background to a train station on a rainy night.
這張作品的場景牌是怎麼來的？|Where did the scene cards in this work come from?
正在帶入引用作品的牌|Bringing in cards from the reference
正在找作品|Looking for works
正在查看牌的來歷|Tracing the card
找不到這件引用作品|Couldn't find this referenced work
這件作品在指定的段落沒有可帶入的牌|This work has no cards in the selected categories
照作品 #{0} 帶入|Brought in from work #{0!}
{0}（{1} 張）|{0} ({1} cards)
未留在合成池的引用牌：{0}|Reference cards that didn't stay in the pool: {0}
找到 {0} 件作品|Found {0} works
讀不到作品冊|Couldn't load the gallery
牌的來歷|Card origin
這裡沒有這張牌|This card isn't here
依規則推斷|Inferred from the rules
釘選|Pinned
隨機抽取|Random draw
綁定帶入|Brought in by a linked card
群組帶入|Brought in by a group
來源未記錄|Origin not recorded
重新套用相關牌的規則時會帶回這張|Reapplying the related cards' rules brings this card back
目前未找到會帶回這張的牌|No current card would bring this one back
時代錨|Era anchor
場景補救|Scene repair
固定品質|Fixed quality
LoRA 觸發詞|LoRA trigger
印製中 {0}%|Printing {0}%
修臉 {0}%|Face fix {0}%
排隊 {0} 張|{0} queued
今晚印好 {0} 張|{0} printed tonight
今天印好 {0} 張|{0} printed today
這張會標成「{0}」，但尺度勾了{1}：內容可能比標的分級露骨|This image will be labeled {0}, but the content level includes {1}; it may be more explicit than the label
分級改成{0}|Set rating to {0}
時代改成「混合」：{0}放回來了，不同時代的牌可以一起出現|Era set to Mixed: {0} back in the pool; cards from different eras can appear together
從{0}帶來 {1} 張牌，換掉了原本的 {2} 張|Pinned {1} cards from {0}, replacing the {2} you had
從{0}帶來 {1} 張牌，換掉了原本的 {2} 張和 {3} 個自由詞|Pinned {1} cards from {0}, replacing the {2} you had and your free text ({3})
從{0}帶來 {1} 張牌，換掉了原本的 {2} 個自由詞|Pinned {1} cards from {0}, replacing your free text ({2})
「{0}」在{1}看不到|“{0}” is hidden at {1}
一共 {0} 張搜得到的被擋住；{1}以上才有，或打開分級左邊的「不限制」。|{0} matching cards are hidden; they appear at {1} and above, or turn on No limit next to the rating.
{0}以上才有，或打開分級左邊的「不限制」。|Appears at {0} and above, or turn on No limit next to the rating.
色情才有，或打開分級左邊的「不限制」。|Appears only at Explicit, or turn on No limit next to the rating.
一共 {0} 張搜得到的被擋住；色情才有，或打開分級左邊的「不限制」。|{0} matching cards are hidden; they appear only at Explicit, or turn on No limit next to the rating.
{0} 件作品在{1}看不到|{0} saved images are hidden at {1}
種子固定 {0}|Seed fixed {0}
尺寸 {0}×{1} 墨池沒有，照現在的 {2}|Mochi has no {0}×{1} size; using {2}
{0} 張會一定進圖|{0} pinned cards
{0} 張會一定進圖・{1} 張這一級不會用|{0} pinned cards · {1} off at this rating
{0} 張這一級不會用|{0} cards off at this rating
合成池 {0} 張|{0} pinned cards
點牌＝加進偏好卡牌 {0}/{1}|Tap a card = add to Favorite cards {0}/{1}
點牌＝加進偏好卡牌 {0}|Tap a card = add to Favorite cards {0}
點牌＝丟進廢字簍（{0}）|Tap a card = block it ({0} blocked)
池裡 {0} 張|{0} pinned cards
卡池 {0} 張|{0} pinned cards
偏好卡牌 {0}|Favorites {0}
偏好|Favorites
只看偏好角色（{0} 個）|Show favorite characters only ({0})
還沒有偏好角色|No favorite characters yet
這裡沒有偏好角色|No favorite characters here
換個系列、性別，或關掉「偏好」看全部角色。|Try another series or gender, or turn off Favorites to see every character.
看全部角色|Show all characters
把角色牌拖到畫面右邊的愛心就加進來；關掉「偏好」看全部角色。|Drag a character card onto the heart at the right edge to add it. Turn off Favorites to see every character.
挑偏好角色|Pick favorites
「{0}」不在偏好角色裡|“{0}” is not one of your favorite characters
{0} / {1} 張|{0} / {1} cards
字盒共 {0} 張，這裡顯示 {1} 張|Showing {1} of {0} library cards
{0} 張被分級收起來|{0} cards hidden by rating
{0} 張不屬於這個時代|{0} cards from other eras
{0} 張是{1}專用（{2}沒開）|{0} cards require {1} ({2} is off)
找不到「{0}」|No results for “{0!}”
最近 {0} 張裡找不到「{1}」，更早的還沒翻到|Nothing matches “{1!}” in the latest {0}; older images aren't loaded yet
最近 {0} 張裡沒有符合的，更早的還沒翻到|No matches in the latest {0}; older images aren't loaded yet
字盒裡沒有「{0}」。可能被分級、性別或時代收起來了。|No cards matching “{0}”. Check rating, characters and era filters.
「{0}」已經在合成池裡|“{0}” is already pinned.
「{0}」已經在版上|“{0}” is already in the layers.
「{0}」放進合成池|Pinned “{0}”
「{0}」加進偏好卡牌|Added “{0}” to favorites
「{0}」拿出偏好卡牌|Removed “{0}” from favorites
「{0}」撿回來了，之後又可能抽到|Unblocked “{0}”
「{0}」丟進廢字簍了，之後不會抽到|Blocked “{0}”
「{0}」放回合成池了|Put “{0}” back in the pool
「{0}」從廢字簍撿回來了|Took “{0}” back out of Blocked cards
把「{0}」拿出合成池|Unpin “{0}”
偏好卡牌最多 {0} 張，先拿掉一張再加|Favorites holds up to {0} cards. Remove one first.
卡盒：{0} 張，點開看|Card box · {0} cards · Click to open
卡盒 {0}/{1}|Card box {0}/{1}
回到卡池（{0} 張）|Back to layers ({0} cards)
跟著「{0}」進來的|Included with “{0}”
{0}（滾輪或 +／− 調份量）|{0} (scroll or + / − to change weight)
{0}不會出現{1}|{1} is unavailable at the {0} rating.
{0}用不了|Unavailable at {0} rating
{0}少一個|Decrease {0}
{0}多一個|Increase {0}
{0}少一張|Decrease {0}
{0}多一張|Increase {0}
{0}不會出現{1}：要用的話，先把頂端的分級換成「敏感」或「色情」|{1} is unavailable at {0}. Choose Sensitive or Explicit in the header.
印製中・還有 {0} 張|Generating · {0} remaining
接著印剛才排著的 {0} 張|Resuming {0} queued images
清空了合成池（{0} 張）|Cleared {0} pinned cards
有 {0} 張成品的原檔被刪了|{0} original image files are missing
廢字簍：封鎖了 {0} 個字，點開可以一直點字盒的牌丟進來|{0} blocked cards · Click to edit
{0} 個字都撿回來了|Unblocked {0} cards
從{0}帶來 {1} 張牌，已經放進合成池|Pinned {1} cards from {0}
從{0}帶來的牌加進合成池了，共 {1} 張|Added the cards from {0} · {1} pinned in total
牌組「{0}」|Deck “{0!}”
{0}帶去墨池…|Sending {0} to Ink Pool…
你選的牌・{0}|Pinned cards · {0}
你選的 {0} 張|{0} pinned cards
全部 {0} 張|All {0} cards
這張的 {0} 張牌|{0} cards used in this image
這張的 {0} 張牌帶回墨池|Send these {0} cards to Ink Pool
用到的牌・{0}|Cards used · {0}
第 {0} 名|Rank #{0}
{0} 次|{0} uses
用過 {0} 次|Used {0} times
用過 {0} 次{1}|Used {0} times{1}
第 {0} / {1} 頁 · 共 {2} 個|Page {0} / {1} · {2} items
全部第 {0} 名・{1}第 {2} 名|Overall #{0} · {1} #{2}
{0} 分鐘前|{0} minutes ago
{0} 小時前|{0} hours ago
{0} 天前|{0} days ago
{0} 秒|{0} sec
{0} 分 {1} 秒|{0} min {1} sec
{0} 步|{0} steps
伺服器回 {0}|Server returned {0}
伺服器回了 {0}|Server returned {0}
圖存不下來：{0}|Could not save the image: {0}
收不進去：{0}|Could not save: {0}
拿不掉：{0}|Could not remove: {0}
印壞：{0}|Generation failed: {0}
「{0}」拿出作品冊了|Removed “{0!}” from Gallery
「{0}」已經在別的地方拿掉了|“{0!}” was already removed elsewhere
{0} 件作品{1}|{0} saved images{1}
{0} 件作品|{0} saved images
{0} 件|{0} images
相似的作品・{0}|Similar images · {0}
{0}：{1} 張牌一樣|{0} · {1} shared cards
{0} 張一樣|{0} shared cards
從日誌裡印好的 {0} 張算|Based on {0} generated images in history
看用「{0}」印的（日誌）|View images using “{0!}” in history
{0} 個|{0} items
{0} 個・一張圖掛幾個就各算一次|{0} models · Each LoRA is counted separately
成就 {0} / {1}|Achievements {0} / {1}
成就牆：解鎖 {0} / {1} 項，還有每個花色的收集進度|{0} / {1} achievements unlocked · View category progress
{0}：點亮 {1} / {2} 張|{0} · {1} / {2} used
{0}點亮 {1} / {2}|{0} · {1} / {2} used
用過 {0} 種不同的牌|Use {0} different cards
集滿 {0} 個細分類（裡面每張都用過）|Use every card in {0} subcategories
{0} 個花色全部集滿|Complete all {0} categories
集滿 {0} 個花色|Complete {0} categories
同一張牌用過 {0} 次|Use one card {0} times
親手放進池子的牌累計 {0} 次|Pin cards {0} times
印好 {0} 張|Generate {0} images
作品冊收了 {0} 件|Save {0} images to Gallery
連續 {0} 天都有印|Generate on {0} consecutive days
同一天印好 {0} 張|Generate {0} images in one day
半夜十二點到五點印好 {0} 張|Generate {0} images between midnight and 5am
成就牆開張：已經解鎖 {0} 項|Achievements ready · {0} unlocked
解鎖成就：{0}（{1}）|Achievement unlocked: {0} ({1})
解鎖了 {0} 項成就|Unlocked {0} achievements
解鎖於 {0}|Unlocked on {0}
{0}・全部達成|{0} · Completed
點亮 {0} 種・集滿 {1} / {2} 個細分類・以目前分級看得到的牌算|{0} cards used · {1} / {2} subcategories complete · Based on current rating
{0} / {1} 項・只看不擋，沒解鎖的牌照樣能用|{0} / {1} achievements · All cards are available
{0} 張用過|{0} cards used
／ {0} 張用過|/ {0} cards used
沒有{0}的牌|No {0} cards
…（共 {0} 張牌）|… ({0} cards)
{0}（畫 {1}，前面排隊 {2}）|{0} (generation {1}, queue {2})
卡盒清空了（{0} 張）|Cleared {0} cards from the box
剛剛又記了 {0} 張牌的使用次數|Usage updated for {0} cards
把{0}裡的 {1} 張存成一組：|Save {1} cards from {0} as a deck:
把{0}裡的 {1} 張存成牌組（整組的快照，套用時換成這組）：|Save {1} cards from {0} as a deck (a snapshot; applying it replaces what is there):
{0}是空的：先放幾張牌，就能存成一組。|{0} is empty. Add cards before saving a deck.
刪掉牌組「{0}」|Delete deck “{0!}”
刪掉了牌組「{0}」|Deleted deck “{0!}”
刪不掉：{0}|Could not delete: {0}
復原不了：{0}|Could not undo: {0}
存不了：{0}|Could not save: {0}
{0} 張在卡池裡|{0} cards pinned
滿 {0} 張了，先拿掉一張|Limit of {0} cards reached. Remove one first.
{0}：現在的設定抽不到它|{0} · Unavailable with the current rules
{0} 張沒印成|{0} generations failed
還有 {0} 張待印|{0} images waiting
還有 {0} 張牌|+{0} more
正在印 {0} 張|Generating {0} images
正在印，畫到 {0}%|Generating · {0}%
還有 {0} 張排著，回去才接著印|{0} queued images will resume when you return
印好了 {0} 張|{0} images ready
{0} 張印壞了|{0} images failed to generate
{0}印好了 {1} 張|{0} generated {1} images
繪製 {0}/{1}・Hires 快速 {2}|Step {0}/{1} · Hires Fast {2}
繪製 {0}/{1}・Hires 深度 {2}|Step {0}/{1} · Hires Detailed {2}
繪製 {0}/{1}・修臉|Step {0}/{1} · Face fix
繪製 {0}/{1}|Generating {0}/{1}
Comfy 靜默超過 {0} 秒，這張放棄|ComfyUI did not respond for {0} seconds. Generation stopped.
（還有 {0} 張）|({0} remaining)
這张最多放大到 {0}|Maximum upscale: {0}
這張最多放大到 {0}|Maximum upscale: {0}
現在是 {0} {1}（{2}×{3}）|Current: {0} {1} ({2}×{3})
快捷鍵・{0}|Keyboard shortcuts · {0}
加進{0}|Add to {0}
換成這 {0} 張牌|Replace with {0} cards
貼上之後，詞庫有的會變成牌放進{0}；畫質詞、LoRA、詞庫沒有的會分開列出來。|Matching tags become cards in {0}. Quality tags, LoRA and unknown tags are listed separately.
選到：{0}|Selected: {0}
最多 {0} 個人|Up to {0} people
自己擺姿勢・{0}×{1}|Pose editor · {0}×{1}
讀不到圖（{0}）|Could not load image ({0})
骨架預覽沒做成：{0}（還是可以照用，印出來看看）|Skeleton preview failed: {0}. You can still try generating with this pose.
用不了這張：{0}|Could not use this image: {0}
存不了這個姿勢：{0}|Could not save pose: {0}
抓到 {0} 個人，拖點來改。|Detected {0} people. Drag joints to adjust.
抓不到骨架：{0}|Could not detect skeleton: {0}
只補 1 {0}，點一顆換過去；釘選只佔同類格|Add 1 {0}. Click a slot to change it. Pins occupy their own slot.
只補 {0} {1}，點暗的會換掉最早選的；釘選只佔同類格|Add {0} {1}. Selecting an inactive slot replaces the oldest choice. Pins occupy their own slot.
{0}隨機|{0} random
隨機至少要留一格候選|Random needs at least one slot to pick from
隨機開著：每張從亮著的格子裡隨機挑（點一下關掉）|Random is on: each image picks from the lit slots (click to turn off)
打開隨機：可以亮好幾格，每張從裡面隨機挑|Turn on Random: light several slots and each image picks from them
AI補牌可以補「{0}」（點一下關掉）|Smart Fill may add “{0}” (click to turn off)
AI補牌不補「{0}」（點一下打開）|Smart Fill skips “{0}” (click to turn on)
「{0}」在隨機候選裡（點一下拿出）|“{0}” is a random candidate (click to remove)
把「{0}」加進隨機候選|Add “{0}” to the random candidates
隨機：亮著 {0} 種，多點亮幾種，每張就從裡面挑 {1} 種|Random: {0} types lit. Light more and each image picks {1} of them.
候選 {0} 種，每張抽 {1} 種|{0} candidate types, {1} per image
隨機：亮著 {0} 格，多點亮幾格，每張就從裡面挑 {1} 格|Random: {0} slots lit. Light more and each image picks {1} of them.
候選 {0} 格，每張抽 {1} 格|{0} candidate slots, {1} per image
會補「{0}」|Add “{0}”
換成「{0}」|Replace with “{0}”
疊上AI補牌 {0} 張|Layered {0} cards from Smart fill
疊上AI補牌 {0} 張（{1} 張這一級出不了或在廢字簍，先跳過）|Layered {0} cards from Smart fill ({1} unavailable or blocked cards skipped)
換成AI補牌 {0} 張|Refilled with {0} cards from Smart fill
換成AI補牌 {0} 張（{1} 張這一級出不了或在廢字簍，先跳過）|Refilled with {0} cards from Smart fill ({1} unavailable or blocked cards skipped)
疊上貼上的提示詞|Layered the pasted prompt
疊上貼上的提示詞（{0} 張這一級出不了或在廢字簍，先跳過）|Layered the pasted prompt ({0} unavailable or blocked cards skipped)
換成貼上的提示詞|Replaced with the pasted prompt
換成貼上的提示詞（{0} 張這一級出不了或在廢字簍，先跳過）|Replaced with the pasted prompt ({0} unavailable or blocked cards skipped)
疊上從圖認出的牌|Layered the cards from the image
疊上從圖認出的牌（{0} 張這一級出不了或在廢字簍，先跳過）|Layered the cards from the image ({0} unavailable or blocked cards skipped)
換成從圖認出的牌|Replaced with the cards from the image
換成從圖認出的牌（{0} 張這一級出不了或在廢字簍，先跳過）|Replaced with the cards from the image ({0} unavailable or blocked cards skipped)
換成牌組「{0}」|Replaced with deck “{0!}”
換成原本自選的 {0} 張|Back to your {0} cards
換成原本自選的 {0} 張（{1} 張這一級出不了或在廢字簍，先跳過）|Back to your {0} cards ({1} unavailable or blocked cards skipped)
補牌：AI補牌，疊上{0}|Smart fill · Layered {0}
貼上：貼上的提示詞，疊上{0}|Pasted prompt · Layered {0}
從圖：從圖認出的牌，疊上{0}|Cards from an image · Layered {0}
退回：退回自選牌，疊上{0}|Back to your picks · Layered {0}
牌組：{0}|Deck: {0!}
撤回：牌組：{0}（Z）|Undo · Deck: {0!} (Z)
重做：牌組：{0}（Ctrl Shift Z）|Redo · Deck: {0!} (Ctrl Shift Z)
換成牌組「{0}」（{1} 張這一級出不了或在廢字簍，先跳過）|Replaced with deck “{0!}” ({1} unavailable or blocked cards skipped)
{0}補哪幾格|{0} slots
{0}導覽・{1} / {2}|{0} tour · {1} / {2}
👉 {0}|👉 {0}
一步一步帶你用{0}（文字導覽，配合畫面操作）|Learn {0} with a guided tour
第一次來{0}？|New to {0}?
份量 {0}|Weight {0}
清空 LoRA {0}|Clear LoRA {0}
LoRA {0} 尚未選擇——從左邊清單點一個|Select LoRA {0} from the list on the left.
觸發詞（共 {0} 段，勾選要用哪幾段）|Trigger words · {0} groups · Select which to use
翻譯服務 {0}|Translation service returned {0}
「{0}」底下沒有 LoRA|No LoRA in “{0!}”
{0} 隨機 {1} 個 LoRA|{0} · {1} random LoRA
隨機瀏覽 {0} 個 LoRA|Browse {0} random LoRA
LoRA Manager 送來的「{0}」在這裡的清單找不到|LoRA “{0!}” from LoRA Manager was not found in this list.
已從 LoRA Manager 選入 LoRA {0}：「{1}」|Selected LoRA {0!} from LoRA Manager: “{1!}”
LoRA：清單來自 ComfyUI（{0} 個）。想要預覽圖和觸發詞：在 ComfyUI 裝 LoRA Manager（裝完重開 ComfyUI），或在 config.json 填 paths.loraRoot。|LoRA: list from ComfyUI ({0!}). For preview images and trigger words, install ComfyUI LoRA Manager (restart ComfyUI after installing it) or set paths.loraRoot in config.json.
LoRA：沒設定 paths.loraRoot，改問 ComfyUI 也失敗了：{0}|LoRA: no LoRA Manager or paths.loraRoot, and ComfyUI could not be reached: {0!}
第一次使用：準備中 {0}/{1}|First-time setup {0}/{1}
第一次使用：等 ComfyUI 開起來（還有 {0} 項）|First-time setup: waiting for ComfyUI ({0!} left)
第一次使用：{0}（還有 {1} 項）|First-time setup: {0} ({1!} left)
重開失敗（{0}）：請自己重開 ComfyUI|Restart failed ({0!}). Restart ComfyUI yourself.
有 {0} 項沒準備好|{0} items did not finish
沒準備好：{0}|Did not finish: {0}
{0}（下次啟動接著抓）|{0} (resumes next launch)
{0}：清掉篩選|{0}: clear filter
偵測到缺 {0} 張全年齡卡面、{1} 張是舊版（例：{2}）：從 GitHub 下載全年齡卡面：先抓縮圖（約 109 MB），再抓大圖（約 354 MB）|Found {0} all-ages cards missing and {1} outdated (e.g. {2}): downloading the all-ages card art from GitHub, thumbnails first (about 109 MB), then full size (about 354 MB)
偵測到缺 {0} 張全年齡卡面（例：{1}）：從 GitHub 下載全年齡卡面：先抓縮圖（約 109 MB），再抓大圖（約 354 MB）|Found {0} all-ages cards missing (e.g. {1}): downloading the all-ages card art from GitHub, thumbnails first (about 109 MB), then full size (about 354 MB)
偵測到{0} 張是舊版（例：{1}）：從 GitHub 下載全年齡卡面：先抓縮圖（約 109 MB），再抓大圖（約 354 MB）|Found {0} outdated all-ages cards (e.g. {1}): downloading the all-ages card art from GitHub, thumbnails first (about 109 MB), then full size (about 354 MB)
提示詞裡有不能用的字（未成年、真人等角色不收）：{0!}|The prompt has blocked tags (underage, real-person and similar characters are not allowed): {0!}
不在公開下載包裡；用你的底模烘 {0} 張，大約 {1} 分鐘|Not in the public download. Baking {0} cards with your checkpoint takes about {1} minutes.
版權角色不在公開下載包；用你的底模烘 {0} 張，大約 {1} 分鐘|Characters are copyrighted and not in the public download. Baking {0} cards with your checkpoint takes about {1} minutes.
顯示卡記憶體不夠（{0}）：尺寸調小、先不要 Hires，或關掉同時在跑的東西再試|Out of GPU memory ({0!}). Use a smaller size, skip Hires, or close whatever else is running, then try again.
顯示卡記憶體不夠：尺寸調小、先不要 Hires，或關掉同時在跑的東西再試|Out of GPU memory. Use a smaller size, skip Hires, or close whatever else is running, then try again.
ComfyUI 跑到一半出錯（{0}）：{1}|ComfyUI failed while generating ({0!}): {1!}
ComfyUI 跑到一半出錯：{0}|ComfyUI failed while generating: {0!}
ComfyUI 退件：{0}（另外還有 {1} 個）|ComfyUI rejected the workflow: {0} ({1} more)
ComfyUI 退件：{0}|ComfyUI rejected the workflow: {0}
節點 {0}（#{1}）的 {2} 是「{3}」，ComfyUI 裡沒有這個|{0!} (#{1}): {2!} is “{3!}”, which this ComfyUI does not have
節點 {0}（#{1}）少了輸入 {2}|{0!} (#{1}) is missing input {2!}
節點 {0}（#{1}）：{2}|{0!} (#{1}): {2!}
ComfyUI 沒有裝「{0}」這個節點：用 ComfyUI-Manager 的「Install Missing Custom Nodes」裝好、重開 ComfyUI 再試|This ComfyUI does not have the “{0!}” node. Install it with ComfyUI-Manager's Install Missing Custom Nodes, restart ComfyUI and try again.
字盒裡沒有「{0}」。|No card matches “{0!}”.
看全部|Show all
停止|Stop
現在沒有在跑|Nothing is running
停了：下次啟動會再問（下載會接著抓）|Stopped. You will be asked again next launch (the download resumes).
停了：已經烘好的留著；下次啟動接著烘|Stopped. Cards already baked are kept; baking resumes next launch.
停了：已經烘好的留著，重新整理就看得到；下次啟動會再問|Stopped. Cards already baked are kept; reload to see them. You will be asked again next launch.
ComfyUI 裡還沒有任何底模：下載一個 SDXL 底模（建議 Illustrious 系，例如 WAI-Illustrious）放進 ComfyUI 的 models/checkpoints，重開 ComfyUI 再試|ComfyUI has no checkpoints yet. Download an SDXL checkpoint (an Illustrious model such as WAI-Illustrious is recommended) into ComfyUI's models/checkpoints, restart ComfyUI and try again.
下面決定要改這套工作流的哪些地方，沒選的保留它的原值。|Choose what to change in this workflow. Anything not picked keeps the workflow's value.
沒選就是內建。要用自己的工作流：把 ComfyUI 用它畫的任何一張 PNG 拖進來，或匯入「匯出工作流 (API)」的 JSON。|Built in unless you pick one. To use your own workflow, drop any PNG ComfyUI made with it, or import the JSON from Export (API).
匯入工作流…|Import workflow…
ComfyUI 畫的 PNG 或 API JSON，拖進來或點這裡選檔|Drop a ComfyUI PNG or API JSON here, or click to choose
請拖入 ComfyUI 畫的 PNG，或工作流的 .json 檔。|Drop a PNG made by ComfyUI, or a workflow .json file.
讀不到這張圖：{0}|Could not read this image: {0!}
這不是 PNG 檔。|This is not a PNG file.
這張圖只存了編輯器格式的工作流：在 ComfyUI 打開它，再用「匯出工作流 (API)」存 JSON 匯入。|This image only has the editor workflow. Open it in ComfyUI, use Export (API), and import that JSON.
這張圖裡沒有 ComfyUI 的工作流（存圖時可能拿掉了）。|This image has no ComfyUI workflow (it may have been stripped when saved).
這張圖裡的工作流讀不懂。|The workflow in this image could not be read.
這套工作流沒有 LoRA 節點：LoRA 面板選的會自動接在底模後面。|This workflow has no LoRA nodes. LoRAs picked in the LoRA panel are added after the checkpoint.
不指定：LoRA 面板選的接在底模後面，工作流自己的 LoRA 照留|None: picked LoRAs go after the checkpoint; the workflow's own LoRAs stay
種子、尺寸、底模|Seed, size, checkpoint
種子：每張換新的（{0} 個取樣器跟著換）|Seed: new for every image ({0} samplers follow it)
種子：這套工作流找不到種子欄位，每張會用它自己寫死的那顆。|Seed: no seed field found. Every image uses the workflow's fixed seed.
尺寸：照規則裡選的尺寸|Size: follows the size in Rules
尺寸：保留工作流自己的|Size: keeps the workflow's own
底模：用頂欄選的|Checkpoint: use the one picked in the top bar
底模：保留工作流自己的|Checkpoint: keep the workflow's own
底模：這套工作流沒有底模節點，頂欄選的不會套用。|Checkpoint: this workflow has no checkpoint node, so the top-bar pick is not used.
工作流「{0}」用它自己的底模（在工作流面板可以改成用這裡選的）|Workflow “{0!}” uses its own checkpoint (change this in the Workflow panel)
人物改成不限|Set Cast to Any
顯示所有時代|Show all eras
時代改成混合|Switch era to Mixed
整池改用混合時代|Use Mixed era for the whole pool
ComfyUI 連不上|ComfyUI unreachable
換種子再印|New seed
同一組牌換一顆生圖種子，再印一張（G）|Print the same cards again with a new image seed (G)
ComfyUI 連不上，等它開好就接著印|ComfyUI is unreachable; printing resumes when it is back
ComfyUI 連不上，等它開好就接著印…|ComfyUI is unreachable; printing resumes when it is back…
ComfyUI 回來了，接著印|ComfyUI is back; printing resumes
ComfyUI 連不上（沒開或重開中），等它開好就接著印|ComfyUI is unreachable (closed or restarting); printing resumes when it is back
改成混合，兩張都留|Switch to Mixed, keep both
時代改成「混合」：不同時代的牌可以一起出現|Era set to Mixed: cards from different eras can appear together
不限制開著：所有牌都抽得到；右邊選的分級是圖本身標的分級，AI 補牌也會參考|No limit is on: every card can be drawn; the rating on the right is how the image is labeled, and Smart fill follows it too
不限制關了：牌照右邊選的分級篩選|No limit is off: cards follow the rating on the right
打開不限制|Turn on No limit
「{0}」在「{1}」裡|“{0}” is in {1}
「{0}」要在「{1}」才看得到|“{0}” only appears at {1}
切到{0}|Switch to {0}
「{0}」是男生的牌|“{0}” is a card for men
「{0}」是女生的牌|“{0}” is a card for women
「{0}」不屬於現在的時代|“{0}” is outside the selected era
「{0}」在廢字簍裡：從廢字簍拿出來就看得到|“{0}” is in Blocked cards. Take it out to see it here.
ComfyUI 網址（點一下修改）|ComfyUI URL (click to change)
ComfyUI 連不上 {0}：先開 ComfyUI；位址不對就點頂欄的 Comfy 燈號改|Cannot reach ComfyUI at {0!}. Start ComfyUI, or click the Comfy indicator in the top bar to change the URL.
下載中 {0}%（{1}）|Downloading {0}% ({1!})
下載中 {0}%（{1}，還要約 {2} 分鐘）|Downloading {0}% ({1!}, about {2} min left)
下載中 {0}%（{1}，快好了）|Downloading {0}% ({1!}, almost done)
縮圖好了，重新整理就有圖；大圖接著下載|Thumbnails ready, reload to see them. Full-size images continue in the background
縮圖好了，重新整理就有圖；大圖下載中 {0}%（{1}，還要約 {2} 分鐘）|Thumbnails ready, reload to see them. Full size {0}% ({1!}, about {2} min left)
縮圖好了，重新整理就有圖；大圖下載中 {0}%（{1}，快好了）|Thumbnails ready, reload to see them. Full size {0}% ({1!}, almost done)
縮圖好了，重新整理就有圖；大圖下載中 {0}%（{1}）|Thumbnails ready, reload to see them. Full size {0}% ({1!})
卡面還沒下載好：下次啟動接著抓，不先用你的 ComfyUI 烘|Card art has not finished downloading. It resumes on the next launch; nothing is baked with your ComfyUI meanwhile
公開包裡沒有；用你的底模烘 {0} 張，大約 {1} 分鐘|Not in the public pack. Bake {0} cards with your checkpoint, about {1} min
烘焙中 {0}/{1}|Baking {0}/{1}
下載 {0}…|Downloading {0!}…
要安裝墨池內建生圖引擎嗎？引擎約 {0} GB，存到 data/engine-runtime。底模約 {1} GB，存到 data/engine-models/checkpoints。|Install Mochi's built-in image engine? The engine download is about {0!} GB and installs to data/engine-runtime. The checkpoint download is about {1!} GB and goes into data/engine-models/checkpoints.
偵測到 AMD 顯示卡（{0}）。要安裝墨池內建生圖引擎嗎？AMD 支援還在實驗階段，需要 Windows 11 和 Adrenalin 26.2.2 以上的驅動。引擎約 {1} GB，存到 data/engine-runtime。底模約 {2} GB，存到 data/engine-models/checkpoints。|Found an AMD GPU ({0!}). Install Mochi's built-in image engine? AMD support is experimental and needs Windows 11 with Adrenalin 26.2.2 or newer. The engine download is about {1!} GB and installs to data/engine-runtime. The checkpoint download is about {2!} GB and goes into data/engine-models/checkpoints.
要安裝墨池內建生圖引擎嗎？Mac 支援還在實驗階段，用 Apple 晶片的 GPU 生圖，一張約一分鐘上下。引擎約 {0} GB，存到 data/engine-runtime。底模約 {1} GB，存到 data/engine-models/checkpoints。|Install Mochi's built-in image engine? Mac support is experimental. It renders on the Apple silicon GPU, about a minute per image. The engine download is about {0!} GB and installs to data/engine-runtime. The checkpoint download is about {1!} GB and goes into data/engine-models/checkpoints.
這張 AMD 顯示卡（{0}）還不能用 AMD 的加速，內建引擎只能用 CPU 生圖：一張圖要好幾分鐘到十幾分鐘。還是要安裝嗎？引擎約 {1} GB，存到 data/engine-runtime。底模約 {2} GB，存到 data/engine-models/checkpoints。|AMD acceleration is not available for this GPU ({0!}), so the built-in engine would render on the CPU: several minutes to over ten minutes per image. Install it anyway? The engine download is about {1!} GB and installs to data/engine-runtime. The checkpoint download is about {2!} GB and goes into data/engine-models/checkpoints.
這張 NVIDIA 顯示卡（{0}）太舊，新版 PyTorch 不支援，內建引擎只能用 CPU 生圖：一張圖要好幾分鐘到十幾分鐘。還是要安裝嗎？引擎約 {1} GB，存到 data/engine-runtime。底模約 {2} GB，存到 data/engine-models/checkpoints。|This NVIDIA GPU ({0!}) is too old for current PyTorch, so the built-in engine would render on the CPU: several minutes to over ten minutes per image. Install it anyway? The engine download is about {1!} GB and installs to data/engine-runtime. The checkpoint download is about {2!} GB and goes into data/engine-models/checkpoints.
沒有偵測到能加速的顯示卡，內建引擎只能用 CPU 生圖：一張圖要好幾分鐘到十幾分鐘。還是要安裝嗎？引擎約 {0} GB，存到 data/engine-runtime。底模約 {1} GB，存到 data/engine-models/checkpoints。|No GPU acceleration was found, so the built-in engine would render on the CPU: several minutes to over ten minutes per image. Install it anyway? The engine download is about {0!} GB and installs to data/engine-runtime. The checkpoint download is about {1!} GB and goes into data/engine-models/checkpoints.
正在下載引擎套件 {0}…|Downloading the {0!} package for the engine…
請從 Civitai 的 WAI v17 發布頁下載底模，存成 data/engine-models/checkpoints/{0}，再從設定開啟內建引擎|Download the checkpoint from the WAI v17 release on Civitai, save it as data/engine-models/checkpoints/{0!}, then turn on the built-in engine in Settings.
安裝 {0} 的 Python 套件…|Installing Python packages for {0!}…
{0}（下次啟動接著做）|{0} (resumes next launch)
已固定成 {0}|Fixed to {0}
例如 {0}|e.g. {0!}
印好 {0} 張・收藏 {1}（{2}%）・撤下 {3}（{4}%）・張數還太少，不排名|{0} generated · {1} saved ({2}%) · {3} discarded ({4}%) · Too few to rank
印好 {0} 張・收藏 {1}（{2}%）・撤下 {3}（{4}%）|{0} generated · {1} saved ({2}%) · {3} discarded ({4}%)
找到 {0} 個 LoRA|{0} LoRAs found
找到 {0} 個底模|{0} checkpoints found
找不到這個資料夾：{0}|Folder not found: {0!}
偏好路徑 {0} 底下沒有 LoRA Manager 認得的 LoRA|LoRA Manager knows no LoRA in the preferred folder {0!}
LoRA：清單來自 ComfyUI（{0} 個）。想要預覽圖和觸發詞：在 ComfyUI 裝 LoRA Manager（裝完重開 ComfyUI），或在 LoRA 面板的「偏好路徑」選你的 LoRA 資料夾。|LoRA: list from ComfyUI ({0!}). For preview images and trigger words, install ComfyUI LoRA Manager (restart ComfyUI after installing it) or choose your LoRA folder under Preferred folder.
LoRA：沒設定偏好路徑，也連不到 ComfyUI|LoRA: no preferred folder set, and ComfyUI could not be reached
LoRA：沒設定偏好路徑，改問 ComfyUI 也失敗了：{0}|LoRA: no preferred folder set, and ComfyUI could not be reached: {0!}
「{0}」跟「{1}」同時成立不了，引擎會擠掉其中一個|“{0}” and “{1}” cannot both apply. The engine drops one.
「{0}」跟「{1}」同時成立不了，引擎會摘掉其中一個{2}|“{0}” and “{1}” cannot both apply. The engine removes one.{2}
設定 · 底模 {0}|Checkpoint settings · {0!}
底模已換成「{0}」|Checkpoint changed to “{0!}”
工作流：{0}|Workflow: {0!}
預設 {0}|Default {0}
已匯入「{0}」。|Imported “{0!}”.
只能填 0 到 {0} 的整數|Enter an integer between 0 and {0}.
讀不到檔案：{0}|Could not read file: {0}
{0} 跟現在的人數對不上|{0} conflicts with the selected characters.
{0} 和 {1} 不能同時成立|{0} and {1} cannot be used together.
{0}・排隊中|{0} · Queued
{0}・排隊|{0} · Queued
{0}沒做成：{1}|{0} failed: {1}
已選試印 {0}|Proof {0} selected
起手：{0}|Starter: {0}
已選試印 {0}，尚未生成圖片|Proof {0} selected, no image generated yet
試印 {0} 的提示詞|Prompt for proof {0}
從墨池帶來 {0} 張牌；規則沿用疊印台的設定。|Brought {0} cards from Ink Pool; using the Fuse Bed settings.
從解析池帶來 {0} 張牌；規則沿用疊印台的設定。|Brought {0} cards from Parse Pool; using the Fuse Bed settings.
從解析池帶來 {0} 張牌；{1} 張跟別張互斥或被分級擋掉，沒放進去。|Brought {0} cards from Parse Pool; {1} clashed with other cards or were blocked by the rating and were left out.
試印 {0}|Proof {0}
常補 {0}/4|Used in {0}/4 proofs
你的 {0} 張・引擎補 {1} 張|{0} pinned · {1} engine additions
你的 {0} 張|{0} pinned
引擎補 {0} 張|{0} engine additions
這一版的牌（{0}）|Cards in this image ({0})
剛印好・{0}|Just printed · {0}
放進 {0} 張到合成池|Added {0} cards to the pool
要先在上面的尺度選「{0}」才會補|Turn on {0} in Content level above first
這幾格現在抽不到：要先在上面的尺度選「{0}」。|These kinds cannot be drawn now: turn on {0} in Content level above first.
要先在上面的尺度選「{0}」，選格才抽得到|Turn on {0} in Content level above first, then this kind can be drawn
{0} 張牌，從墨裡流過來|{0} cards, flowing out of the ink
你最近印的 {0} 張，繞著中間那一點光|Your {0} latest images, circling a point of light
一圈一圈轉成一朵花，中間是你最近印的 {0} 張|Ring by ring into a flower, with your {0} latest images at its heart
共 {0} 個|{0} items
再顯示 {0} 個|Show {0} more
LoRA {0} 空著——點一張卡片放進來|LoRA {0} is empty. Pick one from the grid.
已連上 {0}|Connected to {0!}
連不到 {0}|Cannot reach {0!}
印好 {0} 張了|{0} images ready
抽好 {0} 張了|{0} hands drawn
照這張再印：{0}帶去墨池…|Print this again: sending {0} to Ink Pool…
{0}・在卡冊看這張牌|{0!} · View this card in the Card Book
{0}・看這張牌|{0!} · View this card
時代：{0}|Era: {0}
這張用 {0}|This image used {0!}
詞庫沒有的字也帶來了：{0!}|Words outside the lexicon came along: {0!}
這幾個字不能用，沒帶來：{0!}|These words aren't allowed and were left out: {0!}
照原來的牌印一張，引擎和 AI 都不多補。改牌、換種子或收起這張便條，就照平常抽。|Prints one image from the original cards; the engine and AI add nothing. Change the cards or seed, or close this note, to draw as usual.
照原來的牌印，引擎和 AI 都不多補。改牌或收起這張便條，就照平常抽。|Prints the original cards; the engine and AI add nothing. Change the cards or close this note to draw as usual.
換不了模型：{0}|Could not switch models: {0}
換好了，但這台找不到：{0}|Switched, but this computer is missing: {0!}
這台找不到 {0}，其他照那張|Missing {0!} here; everything else matches
模型換成 {0} 了|Models switched to {0!}
「{0}」換不掉：同類的牌都跟留下的牌合不來，或被規則、廢字簍擋著|“{0}” can't be swapped: every card of its kind clashes with the ones kept, or is ruled out by the rules or Blocked cards
「{0}」換不掉：人數是照「人物」設定和留下的牌定的|“{0}” can't be swapped: the headcount follows the People setting and the cards kept
換了：{0} → {1}，送去印了|Swapped: {0} → {1}, sent to print
換了：{0} → {1}|Swapped: {0} → {1}
只重抽試印 {0} 的這個位置，其他補的牌不動|Redraw only this slot in proof {0}; other engine cards stay
試印 {0} 的這個位置抽不出別張了（規則、廢字簍擋掉了其他的）|No other card fits this slot in proof {0} (rules and Blocked cards rule out the rest)
試印 {0} 換了：{1} → {2}|Proof {0} swapped: {1} → {2}
花色：{0}|Category: {0}
排序：{0}|Sort: {0}
解析中 {0} 秒|Parsing {0} sec
認出 {0} 個字|{0} tags found
{0} 張是牌|{0} are cards
全部 {0}|All {0}
只要確定的 {0}|Sure only {0}
{0}：會帶走，點一下不帶|{0}: will be taken; click to leave it out
{0}：不帶，點一下帶走|{0}: left out; click to take it
認出來的字放進{0}|Recognized cards go to the {0}
加進{0}・{1} 張|Add to {0} · {1}
{0} 張馬上放進{1}|Adding {0} to the {1}…
{0} 張可能的先藏著|{0} likely hidden
詞庫沒有的字 {0} 個|{0} not in the lexicon
{0}出不了|Unavailable at {0}
{0}：{1}用不了（到頂欄換分級）|{0}: unavailable at {1} rating (change the rating at the top)
{0}：{1}用不了，到頂欄換分級|{0}: unavailable at {1} rating. Change the rating at the top.
詞庫沒有的字・{0}|Not in the vocabulary · {0}
不收 {0} 個字（未成年相關、或不能用的角色）。|Rejected {0} tags (minor-related, or characters that cannot be used).
低一點認得多、也比較會亂猜；{0} 以上的標「確定」。|Lower finds more but guesses more; {0} and above are marked Sure.
Tagger 出錯：{0}|The tagger failed: {0!}
連不到 ComfyUI：{0}|Cannot reach ComfyUI: {0!}
ComfyUI 不收：{0}|ComfyUI rejected it: {0!}
{0} → {1}|{0} → {1}
{0} ← {1}|{0} ← {1}
{0} 張、{1} 個細分類|{0} cards, {1} subcategories
{0} 附帶的|Included by {0}
引擎考慮過、又拿掉的 {0} 個字：{1}|The engine considered and dropped {0} tags: {1}
尺度：{0}|Content level: {0}
人數：{0}|People: {0}
放了{0}：{1}跟它同一格（{2}），換下來了。|Placed {0}: {1} shares its slot ({2}) and was swapped out.
互斥關著：{0}跟同一格的牌都留著，提示詞裡全部都寫。|Exclusive is off: {0} and the cards in its slot all stay, and all go into the prompt.
放了{0}：跟池子裡的牌不同格，可以並存。|Placed {0}: it's in a different slot from the pool, so they coexist.
拿掉了{0}，但附帶打開：抽的時候{1}會把它抽回來（虛線那張）。|Removed {0}, but Included is on: when drawing, {1} brings it back (the dashed one).
拿掉了{0}，附帶關著：抽的時候不會抽回來。|Removed {0} with Included off: drawing won't bring it back.
{0}放回來了。|{0} is back.
放了{0}：它附帶{1}，一起放進來。|Placed {0}: it includes {1}, so they came in too.
放了{0}：附帶的牌一起進來。按「拿掉」看附帶開關的差別。|Placed {0}: its included cards came too. Press Remove to see what the switch changes.
比{0}多 {1} 張|{1} more than {0}
{0}多開的牌（只列名字）：|Cards {0} adds (names only):
現代專用的牌 {0} 張，例如：|{0} cards only for Modern, for example:
{0}會出現、現代不會的牌 {1} 張，例如：|{1} cards that appear in {0} but not Modern, for example:
打開{0}|Open {0}
卡面提示詞・{0}|Card art prompt · {0}
提示詞讀不到：{0}|Couldn't load the prompt: {0!}
烤的時候負面詞一定會接上 {0}，避免畫成未成年的樣子；正面不能寫封鎖字。|Baking always adds {0!} to the negative prompt so nothing is drawn as a minor. Blocked words can't go in the positive prompt.
從偏好卡牌拿掉：{0}|Remove from favorite cards: {0}
加進偏好卡牌：{0}|Add to favorite cards: {0}
不送了，拿回來：{0}|Take back from Ink Pool: {0}
送去墨池合成池：{0}|Send to the Ink Pool mix: {0}
放進合成池：{0}|Add to the mix: {0}
已經在合成池：{0}|Already in the mix: {0}
{0} 張送去墨池合成池了：回墨池就在池裡|{0} cards sent to the Ink Pool mix: they'll be in the pool when you go back
「{0}」已經送去墨池了|“{0}” is already on its way to Ink Pool
卡盒改成偏好卡牌了：原本卡盒裡的 {0} 張已經放進偏好卡牌|The card box is now favorite cards: its {0} cards were moved into favorite cards
{0}放進偏好卡牌了（{1} 張）|{0} · Now {1} favorite cards
編輯「{0}」|Edit “{0!}”
裡面有{0}級的牌，不能標{1}|It contains a {0} card, so it can’t be marked {1}
{0}：已經在這張牌裡（再點一下拿掉）|{0}: already in this card (click to remove)
{0}：加進這張牌|{0}: add to this card
「{0}」已經會帶出它|“{0}” already brings it in
跟「{0}」同一格，只會留一個|Same slot as “{0}”: only one is kept
{0}權重減 0.1|{0} weight −0.1
{0}權重加 0.1|{0} weight +0.1
拿掉「{0}」|Remove “{0}”
是不是「{0}」（{1}）？|Did you mean “{0}” ({1!})?
擋掉了：{0}（未成年、禁用角色不能用）|Blocked: {0!} (minors and banned characters aren’t allowed)
{0} 張牌|{0} cards
{0} 張牌・詞庫外 {1} 個|{0} cards · {1} not in lexicon
卡面提示詞有不能用的字：{0}|The card art prompt has words that aren’t allowed: {0!}
擋掉了 {0} 個不能用的字|Blocked {0} words that aren’t allowed
「{0}」存好了|“{0!}” saved
「{0}」還沒存|“{0!}” isn't saved
「{0}」做好了：墨池、疊印台的字盒「自製」裡找得到|“{0!}” is ready: find it under Custom in the Ink Pool and Fuse Bed
自製・{0}・{1} 張牌|Custom · {0} · {1} cards
自製・{0}・{1} 張牌・詞庫外 {2} 個|Custom · {0} · {1} cards · {2} not in lexicon
「{0}」刪掉了|“{0!}” deleted
自製牌「{0}」：{1}|Custom card “{0!}”: {1}
「{0}」又合回一張了|“{0!}” is one card again
拆開了：詞庫外的字（{0}）不會再接進提示詞|Split: the words outside the lexicon ({0!}) are no longer added to the prompt
「{0}」裡的牌都已經在卡池上了|The cards in “{0!}” are already on the pool
自製牌「{0}」放上卡池：{1}被換下（同一格只留一張）|Custom card “{0!}” placed: {1} replaced (one card per slot)
分級不能低於裡面的牌（最低：{0}）|The rating can’t be lower than the cards inside (at least {0})
有不能用的字（未成年、禁用角色）：{0}|Contains words that aren’t allowed (minors, banned characters): {0!}
卡面提示詞裡有不能用的字（未成年、禁用角色）：{0}|The card art prompt contains words that aren’t allowed (minors, banned characters): {0!}
一張自製牌最多 {0} 張牌|A custom card holds at most {0} cards
把「{0}」當詞庫外的字加進來|Add “{0!}” as a word outside the lexicon
「{0}」不能用（未成年、禁用角色）|“{0!}” isn’t allowed (minors, banned characters)
詞庫外的字最多 {0} 個|At most {0} words outside the lexicon
{0} 張：{1}|{0} cards: {1}
整個家族共用|Shared by the family
改這裡會改到所有跟著 {0} 家族的底模。|Changes here apply to every model that follows the {0!} family.
改這裡會改到所有跟著 {0} 家族的底模和工作流程。|Changes here apply to every model and workflow that follows the {0!} family.
拿掉 {0}|Remove {0!}
{0}群組|{0} groups
{0}群組：沒有勾|{0} groups: none checked
{0}群組：空的，本輪不使用|{0} groups: empty, not used this round
等 {0} 張|and {0} in all
等 {0} 位|and {0} in all
{0} 張已不在詞庫中，存檔時會移除|{0} cards are no longer in the lexicon and will be removed on save
{0}群組：{1!}|{0} groups: {1!}
新增{0}群組|New {0} group
{0} 組|{0} groups
勾了的群組：{0}只從這幾組裡抽。群組沒放到的格子照常抽。|Checked groups: {0} is drawn only from them. Slots a group doesn't cover draw as usual.
還沒有{0}群組。到卡冊挑牌建立，或把合成池裡的牌存成一組。|No {0} groups yet. Build one in the Card Book, or save the pool's cards as a group.
把合成池裡的 {0} 張{1}牌存成一組：|Save the {0} {1} cards in the pool as a group:
把合成池裡的 {0} 張{1}牌存成群組（以後這一格從勾的群組裡抽，合成池不會被換掉）：|Save the {0} {1} cards in the pool as a group (this slot will draw from checked groups; the pool stays as it is):
{0} 張在現在的設定下抽不到（分級、性別、時代）|{0} cards can't be drawn with the current settings (rating, gender, era)
存好了，已勾上「{0!}」|Saved and checked “{0!}”
{0} · {1} 張|{0} · {1} cards
點{0}的牌加進「{1!}」，再點一次拿掉。|Tap {0} cards to add them to “{1!}”; tap again to remove.
墨池的{0}勾上這組（原本勾的照留），然後換到墨池|Check this group for {0} in Mochi (keeping the others), then switch to Mochi
{0} 張被目前的分級、性別收起來了|{0} cards hidden by the current rating or gender
完成 · {0} 張|Done · {0} cards
建好「{0!}」：點{1}的牌加進去，名字可以直接改|Created “{0!}”. Tap {1} cards to add them; rename it right here
刪掉「{0!}」|Deleted “{0!}”
「{0!}」有 {1} 筆改動沒存進去：這組可能已經在別的地方刪掉了|Changes to “{0!}” weren't saved ({1}): the group may have been deleted elsewhere
從「{0!}」拿掉|Remove from “{0!}”
加進「{0!}」|Add to “{0!}”
從「{0!}」拿掉了|Removed from “{0!}”
加進「{0!}」了|Added to “{0!}”
建好「{0!}」，放進這張了|Created “{0!}” with this card
「{0!}」不是{1}的牌|“{0!}” isn't a {1} card
一個群組最多 {0} 張|A group holds up to {0} cards
一個群組最多 {0} 張牌|A group holds up to {0} cards
群組最多 {0} 組，先刪掉一些|Up to {0} groups; delete some first
「{0}」也調成每張抽 1 個|{0} is now set to 1 per image
{0}設 0：這一段不抽，群組也不會用到。|{0} is set to 0: nothing is drawn here, so the groups aren't used.
共 {0} 格；{1}每張抽 {2} 個，名額先給群組的格子，可能輪不到群組外的。|{0} slots in all; {1} draws {2} per image, and group slots come first, so there may be no room for others.
共 {0} 格；{1}每張抽 {2} 個：群組的 {3} 格從群組抽，其他 {4} 個照常抽。|{0} slots in all; {1} draws {2} per image: {3} come from the groups, the other {4} draw as usual.
每張只用其中一組（一組管 {0} 格）；{1}每張抽 {2} 個，其他照常抽。|Each image uses one group ({0} slots per group); {1} draws {2} per image, the rest as usual.
{0}：打開 AI 聊天室，帶上這一塊|{0}: open the AI chat with this attached
字盒搜尋「{0}」|Library search “{0!}”
讀到 {0} 個模型|Found {0} models
{0} 的模型|{0} model
{0} 的推理強度|{0} reasoning effort
API 的推理強度|API reasoning effort
推理：預設|Reasoning: default
推理強度|Reasoning effort
推理強度：越高想得越久、越慢、用量越多|Reasoning effort: higher thinks longer, runs slower and uses more quota
選了：{0}（按「儲存」才生效）|Selected: {0!} (press Save to use it)
AI 助手用：{0}|AI assistant uses {0!}
測試成功（{0} 秒）|Test passed ({0} s)
正在搜尋「{0}」|Searching for “{0!}”
正在排 {0} 個字|Typesetting {0} words
排進 {0} 張牌|Set {0} cards
排進 {0} 張牌；{1} 個字到字盒找相近的|Set {0} cards; looking up {1} words in the library
一張牌都對不上|No words matched a card
這些牌都已經在合成池|These cards are already in the pool
「{0}」可能是：{1}|“{0!}” might be: {1!}
「{0}」字盒裡也沒有相近的|Nothing close to “{0!}” in the library
引擎自己處理：{0}|Handled by the engine: {0!}
沒放進：{0}（跟同一串裡的牌互斥，留了後面那張）|Not added: {0!} (conflicts with a later card in the same prompt, which was kept)
復原會擠掉後來放的「{0}」，先保留現況|Undoing would push out “{0!}”, added later, so nothing changed
復原後會超過 40 張，先保留現況|Undoing would go over 40 cards, so nothing changed
提示詞不能是空的|The prompt can't be empty
提示詞太長（最多 2000 字）|The prompt is too long (2000 characters max)
正在看「{0}」|Looking at “{0!}”
正在加入「{0}」|Adding “{0!}”
正在移掉「{0}」|Removing “{0!}”
正在調整「{0}」的份量|Changing the weight of “{0!}”
正在把一次改成 {0}|Setting the batch size to {0}
正在把{0}補牌數改成 {1}|Setting the {0} fill to {1}
正在套用{0}的群組|Applying {0} groups
正在建立群組「{0}」|Creating the group “{0!}”
正在抽 {0} 張|Drawing {0} this round
合成池 {0} 張，一次 {1}|Pool has {0} cards, batch {1}
合成池是空的，一次 {0}|The pool is empty, batch {0}
長相 {0}、服裝 {1}、姿勢 {2}、場景 {3}|Appearance {0}, clothing {1}, pose {2}, scene {3}
找到 {0} 張|Found {0}
照「{0}」找到 {1} 張|Found {1} for “{0!}”
找到 {0} 張，列出 {1} 張|Found {0}, showing {1}
看這 {0} 張|Show all {0}
助手找到的 {0} 張|{0} cards the assistant found
被目前的分級或尺度擋著|Blocked by the current rating or content level
點牌放進合成池，再點一次拿掉。|Click a card to pin it; click again to remove it.
正在挑推薦的牌|Picking cards to suggest
推薦 {0} 張牌|Suggested {0} cards
沒有可以推薦的牌|No cards to suggest
沒排出來：{0}|Not shown: {0!}
移掉|Removed
撿回|Unblocked
全部取消|Cleared
建立群組|New group
已加入|Added
加入這張|Add
合成池 · 目前 {0} 張|Pinned cards · {0} now
字盒搜尋「{0}」· 找到 {1} 張|Library search “{0!}” · {1} found
字盒 · 合成池目前 {0} 張|Card library · {0} pinned now
這些牌有沒有互斥或重複的？|Do any of these cards clash or repeat?
這裡面哪幾張適合現在的合成池？|Which of these suit my pinned cards?
推薦幾張跟這次搜尋有關的牌|Suggest a few cards related to this search
推薦幾張適合現在合成池的牌|Suggest a few cards that suit my pinned cards
幫我找適合海邊的服裝|Find outfits that suit a beach
詞庫沒有「{0}」|“{0!}” isn't in the library
「{0}」被{1}擋著|“{0!}” is blocked by {1}
一次 {0} → {1}|Batch {0} → {1}
一次已經是 {0}|The batch size is already {0}
{0}補牌數 {1} → {2}|{0} fill {1} → {2}
「{0}」的份量 {1} → {2}|Weight of “{0!}” {1} → {2}
加入「{0}」|Added “{0!}”
加入「{0}」；附帶「{1}」|Added “{0!}”; also “{1!}”
附帶「{0}」|Also added “{0!}”
移掉「{0}」|Removed “{0!}”
會拿掉已釘的「{0}」|Would remove pinned “{0!}”
加入「{0}」會拿掉已釘的「{1}」。要套用嗎？|Adding “{0!}” would remove pinned “{1!}”. Apply it?
「{0}」在廢字簍裡，加入會把它撿回來。要套用嗎？|“{0!}” is in blocked cards. Adding it would bring it back. Apply it?
會拿掉已釘的「{0}」，並從廢字簍撿回「{1}」。要套用嗎？|Would remove pinned “{0!}” and bring “{1!}” back from blocked cards. Apply it?
合成池會有 {0} 張，超過 40 張上限|The pool would have {0} cards, over the limit of 40
可換掉：{0}|Could swap out: {0!}
還有 {0} 張可換|{0} more could be swapped
還有 {0} 項|{0} more
合成池裡沒有「{0}」|“{0!}” isn't in the pool
「{0}」不在詞庫|“{0!}” isn't in the library
「{0}」不能用（{1}）|“{0!}” can't be used ({1})
「{0}」是附帶的，移掉還是會跟著回來|“{0!}” is added along with another card, so removing it brings it back
這輪抽到 {0}／{1} 組|Drew {0}/{1} this round
一組最多 {0} 張牌|A group can have at most {0} cards
一次最多勾 {0} 組|At most {0} groups can be selected
已有同名群組「{0}」|A group named “{0!}” already exists
「{0}」不屬於這個類別|“{0!}” doesn't belong in this category
已建立「{0}」|Created “{0!}”
{0}改成抽「{1}」|{0} now draws “{1!}”
{0}不再用群組|{0} no longer uses groups
{0}有 {1} 組|{0} has {1} groups
群組共 {0} 組|{0} groups in total
「{0}」已經被改過，沒有復原|“{0!}” was changed since, so it wasn't restored
「{0}」是{1}|“{0!}” is {1}
已查詢 {0} 步|{0} lookups
重新整理時這一輪停了。已經生效的：{0}|This turn stopped when the page reloaded. Already applied: {0}
調整 {0} 張牌的份量|Adjusted the weight of {0} cards
移除 {0} 張牌|Removed {0} cards
排進 {0} 張牌，調整 {1} 張牌的份量，移除 {2} 張牌|Set {0} cards, adjusted the weight of {1} cards, and removed {2} cards
另 {0} 個尚未查找|{0} more words still to look up
可用 {0} 張，已在池中 {1} 張，找不到 {2} 張，受限制 {3} 張|{0} available, {1} already in the pool, {2} missing, {3} restricted
推理強度只能選：{0}，或留預設。|Reasoning effort must be {0!}, or leave the default.
只看這組裡「{0}」的 {1} 張|Show only the {1!} {0} cards in this group
{0}（從勾的群組抽）|{0} (drawn from the checked groups)
候選 {0} 格，每張最多抽 {1} 格|{0} eligible slots · up to {1} per draw
熄掉「{0}」，換回基本格|Turn off {0} and switch to a basic pose slot
已點亮「{0}」尺度格|Enabled the {0} pose content level
已熄掉「{0}」尺度格|Disabled the {0} pose content level
{0}（勾的群組有這格；亮起來才會從群組抽）|{0} (a checked group covers this slot; turn it on to draw from the group)
這組沒有「{0}」：抽牌時照常抽|This group has no {0} cards; draws pick them as usual
讀不到這件作品的存檔：{0}|Can't read this work's save file: {0!}
伺服器讀不到牌的使用次數存檔（{0}）：{1}|The server can't read the card-usage save ({0!}): {1!}
伺服器讀不到牌組的存檔（{0}）：{1}|The server can't read the deck save ({0!}): {1!}
伺服器上的牌的使用次數存檔（{0}）樣子不對，也沒有能用的備份。那份改名成 {1} 留著；之後存的會從空的開始。|The card-usage save on the server ({0!}) has the wrong shape and there is no usable backup. The bad copy was kept as {1!}. Later saves start empty.
伺服器上的牌組存檔（{0}）樣子不對，也沒有能用的備份。那份改名成 {1} 留著；之後存的會從空的開始。|The deck save on the server ({0!}) has the wrong shape and there is no usable backup. The bad copy was kept as {1!}. Later saves start empty.
伺服器換不回牌的使用次數的備份（{0}）：{1}|The server couldn't restore the card-usage backup ({0!}): {1!}
伺服器換不回牌組的備份（{0}）：{1}|The server couldn't restore the deck backup ({0!}): {1!}
讀不到：{0}|Can't read: {0}
舊版的 {0!} 壞了，旁邊的備份（.bak）也不能用|The old install's {0!} is damaged and the backup next to it (.bak) can't be used either
舊版的 {0!} 壞了，一行都讀不懂|The old install's {0!} is damaged; not a single line can be read
舊版有 {0} 個檔壞了、沒有搬，其他的都搬好了：{1!}|{0} damaged files in the old install were not moved; everything else was: {1!}
補 {0} 張新版沒有的卡面（{1} MB），已有的不動|Adds {0} card images this install lacks ({1} MB); existing ones stay
補 {0} 張新版沒有的卡面、換掉 {1} 張新版還是舊提示詞的（{2} MB）|Adds {0} card images this install lacks and replaces {1} made from older prompts ({2} MB)
換掉 {0} 張新版還是舊提示詞的卡面（{1} MB），舊版已經照新詞庫烘好|Replaces {0} card images made from older prompts ({1} MB); the old install already baked them from the current lexicon
{0} 張，新的 {1} 張|{0} cards, {1} new
{0} 個：新的 {1} 個|{0}: {1} new
舊版改得比較晚的 {0} 個換成舊版的|{0} replaced from the old install (edited later there)
兩邊都有的 {0} 個留新版的|{0} in both kept from this install
搬過又在新版刪掉的 {0} 個不搬|{0} skipped (deleted here after an earlier move)
{0} 個，都是新的|{0}, all new
{0} 個檔：新的 {1} 個、同名的 {2} 個用舊版的|{0} files: {1} new, {2} with the same name take the old version
{0} 個檔，都是新的|{0} files, all new
{0} 筆，新的 {1} 筆|{0} entries, {1} new
{0} 張牌的次數，兩邊都有的取大的|Counts for {0} cards; the larger count wins
找不到這個資料夾：{0!}|Folder not found: {0!}
新版的 {0!} 壞了、也沒有能用的備份，這一項不搬：{1!}|This install's {0!} is damaged and has no usable backup, so this item was skipped: {1!}
+{0} 張|+{0!} more
{0}（全部）|{0} (all)
擠掉 {0} 等 {1} 張|Squeezes out {1!}, incl. {0}
擠掉 {0}|Squeezes out {0}
放進來會擠掉池子裡的 {0}|Adding it squeezes out {0}
會擠掉 {0}|squeezes out {0}
一起帶進 {0}|also brings in {0}
隔代附帶：{0}。引擎只把直接父子當同一件事，隔代的仍算同格互斥，放子孫也不會寫出同格的祖先。|Included across generations: {0!}. The engine only treats a direct parent and child as the same thing; older ancestors still share the slot, so pinning a descendant won't write its same-slot ancestor.
有「{0}」的圖也有「{1}」|Images with “{0}” that also have “{1}”
{0} 被擠掉，提示詞裡不會有|{0} gets squeezed out and won't be in the prompt
{0} 不算放進去，但由 {1} 帶出，照樣寫出|{0} isn't pinned, but {1} brings it in, so it's still written
兩張都留著，另外帶出 {0}|Both stay, and bring in {0}
先 {0}，再 {1}|{0} first, then {1}
這張的圖 {0} 也有它|{0!} of this card's images also have it
它的圖 {0} 有這張|{0!} of its images have this card
{0!}：{1} 張（可以複選；右鍵改名、換顏色、刪除）|{0!}: {1} cards (select several; right-click to rename, recolor or delete)
新群組「{0!}」，放進了「{1}」|New group “{0!}” with “{1}” in it
新群組「{0!}」：把牌拖到膠囊上就放進去|New group “{0!}”. Drag cards onto its chip to add them
「{0}」的選單|Menu for “{0}”
群組「{0!}」|Group “{0!}”
刪掉了群組「{0!}」（牌還在偏好卡牌）|Deleted group “{0!}” (its cards stay in favorites)
「{0}」拿出所有群組|Removed “{0}” from all groups
「{0}」本來就在「{1!}」|“{0}” is already in “{1!}”
ComfyUI 那邊出錯：{0!}|ComfyUI error: {0!}
Comfy 超過 {0} 秒沒有產出（prompt {1!}）|ComfyUI produced nothing for {0} seconds (prompt {1!})
Comfy 沒有回 prompt_id：{0!}|ComfyUI returned no prompt_id: {0!}
{0} 的圖還不能 Hires／修臉|{0} images cannot use Hires or face fix yet
這張最多放大到 ×{0!}|This image can be upscaled to ×{0!} at most
{0} 底模還不能用姿勢參考|{0} checkpoints cannot use a pose reference yet
{0} 是 diffusion model，要放在 ComfyUI 的 models/diffusion_models（或 models/unet），不是 checkpoints：搬過去、重開 ComfyUI|{0} is a diffusion model. Put it in ComfyUI's models/diffusion_models (or models/unet), not checkpoints, then restart ComfyUI.
正面提示詞裡有不能用的字（未成年、禁用角色）：{0!}|The positive prompt has blocked words (minors, banned characters): {0!}
Telegram 佇列塞住了（{0} 張待送），這張不排|The Telegram queue is full ({0} waiting); this image was not queued
Discord 佇列塞住了（{0} 張待送），這張不排|The Discord queue is full ({0} waiting); this image was not queued
webhook 網址的網域不是 Discord：{0!}|The webhook URL is not a Discord address: {0!}
名字最多 {0} 個字|Names are up to {0} characters
角色和系列合起來最多 {0} 個|Up to {0} characters and series combined
牌組最多 {0} 組，先刪掉一些|Up to {0} decks. Delete some first.
群組最多 {0} 個|Up to {0} groups
自製牌最多 {0} 張，先刪掉一些|Up to {0} custom cards. Delete some first.
詞庫外的字太多了（最多 {0} 個、{1} 字）|Too many words outside the lexicon (up to {0} words, {1} characters)
提示詞太長（上限 {0} 字）|Prompt too long ({0} characters max)
最多存 {0} 個|Up to {0} can be saved
mapping 指向不存在的 node {0!}|The mapping points to a missing node {0!}
node {0!} 沒有 input「{1!}」|Node {0!} has no input “{1!}”
Hires 中，還有 {0} 張|Upscaling · {0} images
修臉中，還有 {0} 張|Fixing faces · {0} images
LoRA {0} 個|{0} LoRA
完成 · {0} 個|Done · {0} characters
抽得到 {0} 個角色（女 {1}・男 {2}）；每張圖先挑一組，這張的角色都從那組出。|{0} characters can be drawn ({1} female · {2} male); each image picks one group first and takes all its characters from it.
抽得到 {0} 個角色（女 {1}・男 {2}）。|{0} characters can be drawn ({1} female · {2} male).
{0} 個在現在的設定下抽不到（分級、性別）|{0} cannot be drawn with the current settings (rating, gender)
把合成池裡的 {0} 個角色存成群組（以後抽角色從勾的群組裡抽，合成池不會被換掉）：|Save the {0} characters in the pool as a group (characters will then be drawn from the checked groups; the pool is not replaced):
{0} · {1} 個|{0} · {1}
顯存 {0}|VRAM {0}
ComfyUI所在的顯示卡：用掉 {0}（含其他程式）・可用 {1}|GPU used by ComfyUI: {0} in use (including other apps) · {1} free
內建引擎所在的顯示卡：用掉 {0}（含其他程式）・可用 {1}|GPU used by the built-in engine: {0} in use (including other apps) · {1} free
ComfyUI所在的顯示卡：用掉 {0}（含其他程式）・可用 {1}・使用率 {2}・溫度 {3}|GPU used by ComfyUI: {0} in use (including other apps) · {1} free · {2} load · {3}
內建引擎所在的顯示卡：用掉 {0}（含其他程式）・可用 {1}・使用率 {2}・溫度 {3}|GPU used by the built-in engine: {0} in use (including other apps) · {1} free · {2} load · {3}
卸載了 {0}|Freed {0}
卸載不了：{0!}|Could not free VRAM: {0!}
內建引擎預熱中 {0}%|Warming up the built-in engine {0}%
內建引擎預熱中：{0}（{1}）|Warming up the built-in engine: {0} ({1!})
內建引擎預熱中：{0}|Warming up the built-in engine: {0}
ComfyUI 沒開：內建引擎預熱中（{0}），好了就能生圖|ComfyUI is off: warming up the built-in engine ({0}). You can generate once it is ready.
{0} 個 LoRA 沒有介紹、觸發詞和預覽圖：要從 Civitai 補嗎？會把檔案的指紋（SHA256）送去 Civitai 查，查到的存在 LoRA 旁邊|{0} LoRAs have no details, trigger words or previews. Fill them in from Civitai? Each file's fingerprint (SHA256) is sent to Civitai, and what it finds is saved next to the LoRA.
查 Civitai {0}/{1}…|Checking Civitai {0}/{1}…
停了：補好的 {0} 個留著，下次啟動會再問剩下的|Stopped. The {0} already filled in are kept; you will be asked about the rest next launch
補好 {0} 個；{1} 個 Civitai 查不到（自己訓練的、已下架的），7 天後再查；{2} 個連不上 Civitai，下次啟動再試|Filled in {0}; Civitai has no record of {1} (self-trained or removed), checking again in 7 days; {2} could not reach Civitai and will retry next launch
補好 {0} 個；{1} 個 Civitai 查不到（自己訓練的、已下架的），7 天後再查|Filled in {0}; Civitai has no record of {1} (self-trained or removed), checking again in 7 days
補好 {0} 個；{1} 個連不上 Civitai，下次啟動再試|Filled in {0}; {1} could not reach Civitai and will retry next launch
補好 {0} 個|Filled in {0}
Comfy 未連，內建引擎沒開起來：{0!}|Comfy offline, the built-in engine did not start: {0!}
顯示卡 {0}|GPU {0}
{0}（現在可用 {1}）|{0!} ({1!} free now)
墨池不認得這個網址：{0}。是你自己的網域，就把它加進 config.json 的 server.allowHost（或環境變數 ALLOW_HOST），再重開墨池|Mochi doesn't recognize this address: {0!}. If it's your own domain, add it to server.allowHost in config.json (or the ALLOW_HOST environment variable), then restart Mochi.
改不了內建引擎的設定：{0!}|Could not change the built-in engine setting: {0!}
符合的只有 {0} 張|Only {0} match
帶入 {0} 張|Add {0}
帶入 {0} 張相關牌|Added {0} related cards
AI補入 {0} 張牌|Smart fill added {0} cards
AI補牌 {0} 張|Smart fill ({0})
最多 {0} 張|Up to {0} cards
相關度：一格（{0}）|Relatedness: one dot ({0})
相關度：兩格（{0}）|Relatedness: two dots ({0})
相關度：三格（{0}）|Relatedness: three dots ({0})
{0!} 的生圖參數|{0!} generation settings
{0!} 採樣器|{0!} sampler
{0!} 排程|{0!} scheduler
{0} Steps|{0} steps
{0} CFG|{0} CFG
{0} Denoise|{0} denoise
`;
export const templates = replayLines.filter(replayTemplate).concat(parameterized.trim().split("\n")).map((line) => {
  const split = line.indexOf("|");
  return [line.slice(0, split), line.slice(split + 1)];
});
