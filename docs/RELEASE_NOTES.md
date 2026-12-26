# NovelAI-Shang 2.0.141-public.1

[v2.0.141-public.1](https://github.com/Mizifelix/NovelAI-Shang/releases/tag/v2.0.141-public.1) · [简体中文](#简体中文) · [日本語](#日本語) · [English](#english)

| 下载 · ダウンロード · Download | 2.0.141-public.1 |
| --- | --- |
| Windows 10 / 11 x64 · WebView2 | [`NovelAI-Shang-2.0.141-public.1-win-x64.zip`](https://github.com/Mizifelix/NovelAI-Shang/releases/download/v2.0.141-public.1/NovelAI-Shang-2.0.141-public.1-win-x64.zip) |
| Android 8.0+ · `assembleDebug` | [`NovelAI-Shang-2.0.141-public.1-android.apk`](https://github.com/Mizifelix/NovelAI-Shang/releases/download/v2.0.141-public.1/NovelAI-Shang-2.0.141-public.1-android.apk) |
| SHA-256 · ZIP + APK | [SHA256SUMS.txt](https://github.com/Mizifelix/NovelAI-Shang/releases/download/v2.0.141-public.1/SHA256SUMS.txt) |

[画师串库 · 画風ライブラリー · Style library](https://github.com/Mizifelix/NovelAI-Shang/blob/v2.0.141-public.1/mobile/docs/previews/09-artists-light.png) / [参考图收藏 · 参照画像のお気に入り · Saved references](https://github.com/Mizifelix/NovelAI-Shang/blob/v2.0.141-public.1/mobile/docs/previews/10-references-light.png) / [随机混搭调音台 · ランダムミックス · Style mixer](https://github.com/Mizifelix/NovelAI-Shang/blob/v2.0.141-public.1/mobile/docs/previews/11-mixer-dark.png)

## 简体中文

### NovelAI-Shang 工作台 · Windows + Android

**SHANG 2.0.141 · 纯白画廊 / 曜石暗房**

顶栏显示当前模型和点数。空画布只显示尺寸、模型和导入入口。左右滑动切换创作、灵感、图库和改图；可在设置中关闭模糊效果。

- **NovelAI V5**：新画稿默认 V5 Full，可切换到 V5 Curated。V5 支持 22 个角色，其他模型上限为 6。支持精确参考、局部重绘和 PNG 参数读写。付费基础点数按 1.5 倍估算，最低 2 点。Opus 在 V5 额度可用、文生图不超过 1 MP 和 28 步时基础费用为 0；额度未知时显示扣点上限，参考图另计。改图按强度计费。
- **法典图鉴**：从「创作」或「灵感 → 画师串」进入，点选例图或词条后收藏或填入 AI。收藏先写入提示词，再下载长边不超过 480 px 的 WebP 封面。浏览器中可外开官网，再粘贴例图链接或词条。目录解析需要联网；填入 AI 不会自动发送。

- **[离线中英词库](../mobile/docs/previews/13-tags-light.png)**：623 条、8 类。正面词、负面词及角色支持双语联想、中文简译、点块调权、保权换词、改词、禁用和排序。
- **[AI 模型快切](../mobile/docs/previews/14-model-switcher-dark.png)**：点模型名即可搜索、筛选、星标或刷新，最近 5 套可连同思考和推理设置切回。画师串与混搭突出「AI 填入」，创作页 5 个快捷键加上细描边。
- **画师串与混搭**：内置 10 套画风，可分类、搜索、编辑、收藏或导入导出 JSON。调音台支持 2–5 个槽位、0.10–2.50 权重、单槽锁定和随机重抽。开启「禁画师合作 ×2」会保留两份抑制词。混搭结果可填入画稿、作为 AI 写词参考或另存收藏。
- **V5 / V4.5 精确参考**：从相册、参考收藏、图库收藏或最近 12 张记录中选择最多 4 张。逐张设置角色、画风或两者，调节强度与保真度。文生图每张启用的参考图预计加 5 点，暂停后不计入报价。可单独导出参考收藏 JSON，其中含原图和参数；导入不会自动挂载。
- **图库与改图**：左右滑动大图切换作品，下拉关闭。可从作品保存画师串或收藏参考图，也可带入改图页涂抹重绘、图生图、使用 6 项导演工具或放大 2× / 4×。图库每批读取 24 张缩略图，原图按需读取。画师串和参考收藏存入手机本地 IndexedDB。

切页和分段滑块使用 220 ms 弹簧曲线，动画只改变 `transform` 和 `opacity`。实际帧率取决于设备和 WebView。仅顶栏和底栏使用模糊，开启「极速 0 模糊模式」可全部关闭。

**工作台功能回顾**

- **💬 本图加气泡**：直接在主图上拖动气泡、双击改字，按原尺寸另存为图库子图，不覆盖原图。拼页的首个模板也保留原图比例。12 组拟声词支持日文、中文或日文配中文小注。
- **先留白，再配台词**：在「漫画构图辅助」中指定气泡位置，选择纯净无字、V5 空气泡或多格分镜。点「✨ AI 配台词气泡」会将主图或当前格图片的缩略图（长边不超过 448 px）发送给看图模型，自动贴入可编辑的气泡，可能产生 AI 费用。
- **🎯 人物站位**：在「02 角色」、简洁模式或漫画流中打开站位画布。没有角色时自动创建第一位。可直接在主图拖动标记，参考留白虚线框或套用 8 种预设。
- **🎭 漫画角色锁档案（Cast Bible）**：从画稿或图库图的提示词提取外貌、服装和画风，跨格继承。发现特征漂移时可一键对齐全页提示词，不重绘已有图片。精确参考锚定默认关闭，仅对当前格生效，启用后每张不同的参考图每次生图加收 5 点。
- **左栏与主题**：常用 AI 按钮始终可见，工具面板向上展开，「删旧」留在发送行。拖动输入框上方的手柄可调至 56–130 px。浅色和深色主题分别采用暖象牙白和暖黑曜色，开关改用琥珀金配白色圆钮。
- **独立 Android 客户端**：`versionName` 为 `2.0.141`，`versionCode` 为 `200141`。直接在手机上侧载 APK 即可使用，不需要电脑或配对码。生图和云端 AI 仍需联网。

安装前，请核对下载文件的 SHA-256 是否与 `SHA256SUMS.txt` 中对应行一致。Windows 升级前先退出旧版，备份正在使用的数据目录，再将 ZIP 完整解压到新目录，运行 `NovelAI-Shang.exe`。

Android 8.0 及以上：安装 APK，点设置图标、余额，或在模型面板点「接入平台」。粘贴 NovelAI Token 后点「保存并测通」查看 Anlas 余额。需要助手时，从 21 个预设中选择平台，粘贴 API Key，点「一键测通并选用」。测试会向所选平台发送一次简短请求，可能计费。自定义中转站需在「高级设置」填写地址和模型，也可调整协议和请求头。

默认不保存凭据；勾选记住后会在本机明文保存。此 APK 为调试签名版，若签名不同，不能直接覆盖安装。卸载会清除本地图库与灵感库。请先导出画师串 JSON、保存图片，并保留参考原图。

### 桌面版上手：从主图涂改到漫画拼页

- **直接画蒙版**：按 `Alt+E` →「涂哪改哪」。主图和全屏「大画布」同步蒙版，可撤回、重做 40 步。`H` 暂时隐藏蒙版，便于对照原图。图生图或局部重绘时，点「⚡ 省点」将输出限制到 1 MP、28 步以内，退出改图后恢复原设置。
- **核对导演工具费用**：卡片显示预计点数，默认省点档（≤1 MP），也可选原图高清档（≤3 MP）。去背景另计点数，默认只存一张透明前景；需要其他结果时勾选「同时保存遮罩与辅助层」。
- **安排画面**：收藏画师卡上的「AI 填入」只追加参考资料，不自动发送；复制和填入画稿在详情页。站位画布跟随画稿比例，可叠加预览图，拖动角色标记，按住 `Shift` 精调，或选 8 种预设之一。
- **大画廊审片**：按时间、状态、画幅筛选和按日期分组。开启「极速挑图」，`←` / `→` 切图，`F` 标星，`M` 移夹，`X` 标记或取消待清，不立即删除。选两张图做 A/B 并排对比，同步缩放、平移，查看参数与提示词差异。
- **试做一页四格漫画**：打开「📖 漫画拼页」，选「日系竖四格」，从左侧拖图入格。缺一张图时，选中空格并点「用 NovelAI V5 为本格生图」返回分镜编辑器。默认省点档不超过 1 MP、28 步，需自行确认生成。回到画布，双击气泡输入台词，选倍率导出 PNG。

### 可选：用手机浏览器访问电脑图库（与 APK 无关）

电脑顶栏点「手机端」开启局域网访问，保持工作台运行。扫码，或在浏览器打开所示地址并输入 6 位配对码。手机底栏切换写词、AI、图库和改图，可从相册导入；平板采用双栏，2K / 4K 桌面调整了间距和窗口尺寸。

**只在可信局域网开启。** HTTP 传输不加密，配对设备可以修改图库并使用付费额度。不要分享二维码或配对码。重置配对码会断开所有设备；停止服务或退出桌面程序即可关闭访问。普通 HTTP 下「添加到主屏幕」可能只创建快捷方式；标准 PWA 独立安装需要 HTTPS 和浏览器支持。

## 日本語

### NovelAI-Shang スタジオ · Windows + Android

**SHANG 2.0.141 · ホワイトギャラリー / 黒曜の暗室**

上部にモデルと残高を表示します。左右のスワイプで作成、ひらめき、ギャラリー、編集を切り替えます。ぼかしは設定でオフにできます。

- **NovelAI V5**：新しい下書きは V5 Full が既定です。Full / Curated は最大 22 人のキャラ（他モデルは 6 人）、精密参照、部分修正、PNG メタデータの読み書きに対応。基本料金は従来の 1.5 倍、最低 2 ポイントです。Opus の V5 枠があり、1 MP・28 ステップ以内のテキスト生成なら基本料金は 0。残り枠が不明な場合は上限を表示します。参照画像は別料金で、編集は強度に応じて計算します。
- **法典図鑑**：「作成」または「ひらめき → 画風」から例画像や項目を選び、保存するか AI の下書きに追加します。自動送信はしません。プロンプトを先に保存し、長辺 480 px 以下の WebP を後から取得します。ブラウザーでは公式サイトを開き、例画像の URL やコピーした項目を貼り付けます。カタログ検索にはネット接続が必要です。

- **[オフラインの中英辞書](../mobile/docs/previews/13-tags-light.png)**：8 分類、623 語。通常タグ、除外タグ、キャラで入力候補と中国語訳を表示。タップして重みの調整、置換、編集、一時無効化、並べ替えができます。
- **[AI モデルの切替](../mobile/docs/previews/14-model-switcher-dark.png)**：モデル名をタップして検索、絞り込み、ピン留め、更新。直近 5 件の思考と推論強度も復元できます。画風とミックスの AI ボタンを強調し、作成画面の 5 つのボタンに細い枠を付けました。
- **画風とランダムミックス**：10 種類の画風を収録し、分類、検索、編集、お気に入り登録、JSON の読み書きに対応。2～5 枠で重みを 0.10～2.50 に調整し、好きな枠だけ固定して再抽選できます。「作家コラボを禁止 ×2」を選ぶと、抑制用のタグを 2 つとも残します。結果を下書きに反映したり、AI 作成の資料にしたり、お気に入りに保存したりできます。
- **V5 / V4.5 の精密参照**：アルバム、お気に入りの参照画像、ギャラリーで星を付けた作品、直近 12 枚の履歴から最大 4 枚を指定できます。画像ごとにキャラ、画風、両方のいずれかを選び、強度と忠実度を調整できます。テキストからの画像生成では有効な画像 1 枚につき見積もりに 5 ポイントを加算し、一時停止中の画像は除外します。参照のお気に入りは元画像と設定を含む JSON として個別に書き出せます。読み込んだだけでは参照は有効になりません。
- **ギャラリーと編集**：拡大表示中に左右のスワイプで作品を切り替え、下に引いて閉じます。作品から画風や参照画像を保存したり、編集画面で部分修正、画像変換、6 種類のディレクターツール、2 倍・4 倍の拡大を使ったりできます。ギャラリーはサムネイルを 24 枚ずつ読み込み、必要な原画像だけを取得します。画風と参照画像は端末内の IndexedDB に保存されます。

画面の切り替えと選択表示には、`transform` と `opacity` だけを使う 220 ms のアニメーションを採用しました。実際のフレームレートは端末と WebView によって異なります。ぼかしは上下のバーに限定し、設定でオフにできます。

**スタジオの主な機能**

- **💬 吹き出し追加**：プレビュー上で吹き出しをドラッグし、ダブルクリックで文字を編集できます。元画像を上書きせず、同じ解像度でギャラリーに別画像として保存します。ページ編集の先頭のテンプレートも元の縦横比を保ちます。12 種類の効果音は日本語のみ、中国語のみ、中国語の注釈付き日本語から選べます。
- **セリフの場所を確保**：吹き出し用の余白を指定し、文字なしの絵、V5 の空の吹き出し、複数コマの構成から選びます。「✨ AI セリフ生成」を押すと、画像または選択中のコマのサムネイル（長辺最大 448 px）を画像認識モデルに送り、編集可能な吹き出しを配置します。AI の利用料がかかる場合があります。
- **🎯 人物配置**：キャラ欄、簡易表示、マンガ流から配置画面を開けます。キャラがいない場合は 1 人目が自動で追加されます。吹き出し用の余白を示す破線を目安にプレビュー上で目印を動かすか、8 種類の配置から選べます。
- **🎭 キャラ設定ロック（Cast Bible）**：下書きやギャラリー画像のプロンプトから外見、衣装、画風を抽出して次のコマに引き継ぎます。設定のずれを確認し、描画済みの絵を変えずに全コマのプロンプトを揃えられます。キャラ設定の精密参照は初期設定ではオフです。現在のコマで有効にすると、生成のたびに異なる参照画像 1 枚につき 5 ポイントが加算されます。
- **左側の操作と配色**：よく使う AI ボタンを常時表示し、ツールを上方向に展開します。前の会話を削除するスイッチは送信ボタンの横にあります。入力欄の上のハンドルで高さを 56～130 px に調整できます。明暗のテーマは温かみのあるアイボリーと黒を基調に、琥珀色と白のスイッチを組み合わせました。
- **Android 単体版**：APK の `versionName` は `2.0.141`、`versionCode` は `200141` です。端末に直接インストールでき、PC やペアリングは不要です。画像生成とクラウド AI にはインターネット接続が必要です。

Windows 版は、旧版を終了して使用中のデータフォルダーをバックアップし、ZIP を新しいフォルダーに展開して `NovelAI-Shang.exe` を起動します。インストール前に、ダウンロードしたファイルの SHA-256 と `SHA256SUMS.txt` の該当行を照合してください。

Android 8.0 以降で APK をインストールし、設定アイコンか残高、またはモデル切替画面の「接続を追加」をタップします。NovelAI トークンを貼り付けて保存し、接続テストで Anlas 残高を確認します。AI アシスタントを使う場合は、全 21 種類のプリセットから接続先を選び、API キーを貼り付けて接続テストを行います。短いリクエストを 1 回送信するため、料金がかかる場合があります。独自の中継サーバーを使う場合は、詳細設定で URL とモデルを指定してください。プロトコルとヘッダーも変更できます。

認証情報は通常メモリ内にのみ保持され、保存を選ぶと端末に平文で残ります。APK はデバッグ署名版です。署名が異なると上書きできないため、アンインストール前に画風の JSON と作品を書き出し、参照画像の元ファイルも保管してください。アンインストールすると端末内のギャラリーとライブラリーが削除されます。

### Windows 版の使い方：プレビューでの部分修正から漫画の作成まで

初回は右上の「简体中文」から **日本語** を選びます。

- **マスクを直接描く**：`Alt+E` →「塗った部分を修正」で、プレビューと全画面のどちらからでも同じマスクを編集できます。最大 40 回の取り消し・やり直しができ、`H` で元画像と見比べられます。画像から生成・部分修正では、出力を一時的に 1 MP・28 ステップ以内に制限できます。編集を終了すると元の設定に戻ります。
- **費用を確認する**：ディレクターツールのカードに見積もりが表示されます。初期設定は 1 MP 以下で、高画質を選ぶと上限は 3 MP です。背景除去は別料金です。通常は背景を透過した画像を 1 枚だけ保存し、必要に応じてマスクと補助レイヤーも保存できます。
- **画風と配置を決める**：作家タグのお気に入りカードから AI に資料を追加できます。自動送信はしません。コピーと下書きへの入力は詳細画面から行えます。下書きと同じ縦横比のキャンバスにプレビューを重ね、キャラの目印をドラッグします。`Shift` で微調整でき、8 種類の配置も選べます。
- **画像を選ぶ**：大型ギャラリーで日付や状態、画像の向きで絞り込み、日付別に表示できます。選別モードでは `←` / `→` で移動、`F` でお気に入り、`M` でフォルダー移動、`X` で削除候補の指定・解除ができます。その場では削除されません。A/B 比較では 2 枚の拡大・移動が連動し、設定とプロンプトの違いを確認できます。
- **まずは縦 4 コマから**：ページ編集画面で縦 4 コマのテンプレートを選び、左側の画像をドラッグして配置します。絵が足りなければ、空きコマを選び、NovelAI V5 のボタンでカットの編集画面に戻ります。初期設定では 1 MP・28 ステップ以内に抑えます。内容を確認してから生成してください。ページに戻り、吹き出しをダブルクリックしてセリフを入れ、倍率を選んで PNG に書き出します。

### PC のギャラリーにブラウザーで接続する場合（APK とは別の機能）

PC の上部バーから LAN 接続を有効にし、アプリを起動したままにします。QR コードを読み取るか、表示されたアドレスを開いて 6 桁のコードを入力します。スマートフォンでは下部の 4 タブでプロンプト、AI、ギャラリー、画像編集を切り替え、写真を取り込めます。タブレットは 2 ペイン表示で、2K / 4K のデスクトップでは余白とウィンドウの大きさを調整しました。

**信頼できる LAN 内でのみお使いください。** HTTP 通信は暗号化されず、接続した端末はギャラリーの変更や有料枠の利用ができます。QR コードやペアリングコードは共有しないでください。コードをリセットすると全端末の接続が解除されます。使用後は PC でサービスを停止するかアプリを終了してください。HTTP ではホーム画面にショートカットしか追加できない場合があります。PWA の単独インストールには HTTPS と対応ブラウザーが必要です。

## English

### NovelAI-Shang Studio · Windows + Android

**SHANG 2.0.141 · Studio White / Obsidian Darkroom**

The header shows the current model and balance. Swipe between Create, Palette, Gallery and Edit. Turn off blur in Settings.

- **NovelAI V5.** New drafts start with V5 Full. Both Full and Curated support 22 characters (six on earlier models), precise references, inpainting and PNG metadata. Paid base estimates use a 1.5× multiplier with a 2 Anlas minimum. With an available Opus V5 allowance, text-to-image up to 1 MP and 28 steps has no base charge. Unknown allowance shows the paid ceiling. References cost extra; edits scale with strength.
- **QuickTag.** From Create or Palette → Styles, select an example or entry to save it or attach it to an AI draft without sending it. Prompts are saved before fetching the WebP cover (up to 480 px). In a browser, open the site separately and paste an example link or copied entry. Catalog lookup requires internet access.

- **[Offline tag suggestions](../mobile/docs/previews/13-tags-light.png).** Search 623 Chinese–English entries in eight categories across positive, negative and character prompts. Tap a tag to adjust its weight, swap it at the same weight, edit, mute or reorder it.
- **[AI model switcher](../mobile/docs/previews/14-model-switcher-dark.png).** Tap the model name to search, filter, pin or refresh. Recall the last five models with their thinking and effort settings. Coral highlights the AI action on style cards and in the mixer. Thin outlines separate the five Create shortcuts.
- **Styles and mixer.** Start with 10 presets, organize styles by category, search, edit, save favorites or import and export JSON. Mix 2–5 styles with weights from 0.10 to 2.50. Lock individual slots and shuffle the rest. **Block artist collaboration ×2** keeps both copies of the suppression tag. Apply a mix to your draft, give it to the prompt assistant or save it as a favorite.
- **V5 / V4.5 Precise Reference.** Choose up to four images from your photos, saved references, starred artwork or the last 12 references. Select character, style or both and adjust strength and fidelity per image. The text-to-image estimate adds 5 Anlas for each enabled image and excludes paused images. Export saved references separately as JSON with the original images and settings. Importing this file does not activate any references.
- **Gallery and Edit.** Swipe through full-size images and pull down to close. Save an artwork as a style or reference, or open it in Edit for inpainting, Img2img, six Director Tools or 2× / 4× upscaling. Gallery loads 24 thumbnails at a time and reads originals on demand. Styles and references are stored locally in IndexedDB.

Page transitions and sliding indicators use a 220 ms spring curve and animate only `transform` and `opacity`. Actual frame rates depend on your device and WebView. Blur is limited to the top and bottom bars and can be disabled in Settings.

**Studio feature overview**

- **💬 Add bubbles.** Drag a bubble on the main preview and double-click to edit its text. Save a new gallery image at the original resolution without overwriting the source. The first page template preserves the aspect ratio. Insert any of 12 sound effects in Japanese, Chinese or Japanese with a Chinese gloss.
- **Leave room for dialogue.** Pick a balloon area and request text-free art, empty V5 balloons or a multi-panel layout. **✨ AI dialogue** sends a thumbnail of the image or current panel (up to 448 px on the long edge) to your vision model and places editable balloons. AI charges may apply.
- **🎯 Positions.** Open the canvas from the Characters section, Simple mode or Manga Flow. If there are no characters, the app creates the first one. Drag markers on the preview, use the dashed balloon guides or choose one of eight layouts.
- **🎭 Cast lock (Cast Bible).** Extract appearance, clothing and style tags from a draft or gallery image and carry them across panels. Check for drift and realign prompts across the page without redrawing existing images. Cast references are off by default. Enabling them for the current panel costs 5 extra credits per distinct reference image per generation.
- **Assistant and themes.** Frequent actions stay visible, tools expand upward and the option to delete the previous chat stays beside Send. Drag the handle above the input to resize it from 56 to 130 px. Warm ivory and obsidian themes use amber switches with white knobs.
- **Standalone Android app.** The APK uses `versionName` `2.0.141` and `versionCode` `200141`. Sideload it on your phone without a PC or a pairing code. Image generation and cloud AI still require internet access.

On Windows, close the previous version and back up your active data folder. Extract the ZIP to a new folder and run `NovelAI-Shang.exe`. Before installing either package, compare its SHA-256 with the matching line in `SHA256SUMS.txt`.

Android 8.0 or later: install the APK and tap settings, the balance or **+ Connect** in the model sheet. Paste your NovelAI token, then save and test to see your Anlas balance. For the optional AI assistant, choose one of 21 presets, paste your API key and test the connection to activate it. This sends one short request that your provider may bill. For a custom relay, enter the URL and model under advanced settings. You can also change the protocol and headers there.

Credentials stay in memory unless you opt to save them in plain text. This APK is debug-signed. A different signature prevents an in-place update, so export your style JSON, save your artwork and keep the source files for your references before uninstalling. Uninstalling removes the local gallery and libraries.

### Windows walkthrough: from inpainting to a finished comic page

Choose **English** from the **简体中文** menu at the top right.

- **Paint on the preview.** Press `Alt+E` → **Edit a region**. The preview and full-screen canvas share one mask. Undo or redo up to 40 edits and press `H` to check the original. For Img2Img and Inpaint, you can cap output at 1 MP and 28 steps. Leaving edit mode restores the previous settings.
- **Check costs.** Director Tools display estimates on each card. The default caps the image at 1 MP; the higher-resolution option allows up to 3 MP. Background removal costs extra. It saves one transparent cutout by default, with an option to keep the mask and auxiliary layer too.
- **Plan the composition.** Add references from a saved artist card to the assistant without sending a message. Open the details to copy or apply prompts to the draft. Overlay the preview on a canvas matching the draft’s aspect ratio, drag character markers and hold `Shift` for fine adjustments. Eight preset layouts are available.
- **Review images.** Filter the large gallery by time or status and orientation, then group by date. In review mode, use `←` / `→` to browse, `F` to toggle a star, `M` to move and `X` to mark or unmark a reject without deleting it. Compare two images side by side with linked zoom and pan, generation settings and highlighted prompt differences.
- **Try a four-panel strip.** Open the manga page canvas, choose the vertical four-panel template and drag in gallery images. If you need more artwork, select an empty panel and choose the NovelAI V5 action to return to the shot editor. The default economy setting caps output at 1 MP and 28 steps. Generation still requires your confirmation. Back on the canvas, double-click a balloon to edit the dialogue, then choose an export scale and save the PNG.

### Optional browser access to the PC gallery (separate from the APK)

Enable LAN access from the top bar on the PC and leave NovelAI-Shang running. Scan the QR code, or open the displayed address and enter the six-digit code. Phones support photo import and provide four bottom tabs for prompts, AI, the gallery and editing. Tablets use two panes. Spacing and dialog sizes adjust for 2K and 4K desktops.

**Use only on a trusted LAN.** HTTP traffic is unencrypted. Paired devices can change the gallery and spend credits. Do not share the QR code or pairing code. Resetting the code disconnects all devices. Stop the service or quit NovelAI-Shang to close access. Over HTTP, adding to the home screen may create only a shortcut. Standalone PWA installation requires HTTPS and a compatible browser.

**隐私 / プライバシー / Privacy**：本机 CLI 仍会发送资料，分享 PNG 前请检查元数据。ローカル CLI でも資料はモデルの提供元に送信されます。PNG の共有前にメタデータをご確認ください。Local CLIs still send inputs to the model service. Check embedded metadata before sharing a PNG. [详细说明 / 詳細 / Details](https://github.com/Mizifelix/NovelAI-Shang/blob/v2.0.141-public.1/docs/PRIVACY.md)
