# NovelAI-Shang 2.0.160-public.1

[简体中文](#简体中文) · [日本語](#日本語) · [English](#english)

Windows 10 / 11 x64 · WebView2 · `NovelAI-Shang-2.0.160-public.1-win-x64.zip`

Android 8.0+ · `NovelAI-Shang-2.0.160-public.1-android.apk`

SHA-256 · `SHA256SUMS.txt` · [Shang 下载 / ダウンロード / Downloads](https://nai.shangworlds.com/downloads/)

## 简体中文

### Windows 桌面端

- **漫画分辨率（2.0.153）**：四种模式可选，设置随漫画本保存。可自动适配画框，选择省点（≤1 MP）或高清（约 1.6 MP）；也可锁定 6 档标准预设之一，或自定义宽高（64–2048 px，按 64 px 对齐）。一键互换横竖或让画框贴合分辨率，生成前逐格核对尺寸和预计点数。
- **三种生图通道（2.0.154–2.0.156）**：官方直连、第三方兼容中转、[尚中转站](https://nai.shangworlds.com) 分开管理，连接配置在本机加密保存。中转任务按 SHA-256 去重上传大素材，下载中断后可用 HTTP Range（206）续领。
- **账号与云端**：在账号窗口充值、直达爱发电、对待付订单手动「检测支付到账」、兑换 CDK 或管理个人下游 API 密钥。可增量同步云端推荐画师串，直达[计费说明](https://nai.shangworlds.com/pricing)和[画风图鉴](https://nai.shangworlds.com/gallery/)。L1 热更新仅更新界面，校验 Ed25519 签名、文件清单与摘要，可回退至内置界面。
- **13 项稳定性修复（2.0.157）**：删除回滚失败时保留备份；中转下载与本地归档分离，归档失败可重试，无需重新提交付费任务。防止双击重复发起批量任务，修正取消、重试和计费状态。漫画本与书架一起保存，导出原子写入。退出等待上限为 20 秒，热更新分别为启动和初始化预留 30 秒、180 秒，减少误回退。
- **可选内置 AI 写词（2.0.158–2.0.159）**：选择 DeepSeek Flash 或 DeepSeek V4 Pro，按模型支持情况开关深度思考。仅扣充值本金，不使用赠点；结算后单行显示实扣点数与本金余额。原有 21 个平台的自有 API 接入继续可用，不消耗中转 AI 积分。
- **充值与启用（2.0.160）**：暖金卡片随窗口宽度排布，按当前经济池费率估算张数并标注限购次数。服务器地址可一键恢复默认。爱发电订单前 30 秒每 6 秒、之后每 15 秒查一次，最多自动核验 2 分钟，之后仍可手动查。到账后自动启用经济池；付款期间切换过通道则保留选择。符合条件时提示启用内置 AI，不替换已配置的助手。

### 独立 Android 端 · 2.0.160（200160）

无需电脑或配对。手机端同样支持三通道、暖金充值卡、爱发电支付与到账核验、经济池自动启用、CDK 和个人密钥管理、云端画师串及双模型内置写词与深度思考。回到前台可核验订单。应用保留本地图库、收藏、连续出图与断点续跑、局部重绘及 2× 放大。移动端仅校验签名更新清单，不安装远程界面。打包时会逐字节同步移动端网页资源。

## 日本語

### Windows デスクトップ版

- **マンガの解像度（2.0.153）**：作品ごとに 4 つのモードから選べます。コマ枠に合わせる場合は節約（1 MP 以下）または高画質（約 1.6 MP）を選択。ほかに 6 種類の固定サイズと、幅・高さを指定するカスタム設定（64～2048 px、64 px 単位）があります。縦横の入れ替えや、解像度に合わせたコマ枠の調整も可能です。生成前にコマごとのサイズと見積もりを確認できます。
- **画像生成の接続先（2.0.154～2.0.156）**：公式への直接接続、外部の互換プロキシ、[Shang 中継サーバー](https://nai.shangworlds.com) を個別に管理し、接続設定は端末内で暗号化して保存します。中継経由では大きな素材を SHA-256 で照合して重複送信を避け、ダウンロードは HTTP Range（206）で途中から再開できます。
- **アカウントとクラウド**：アカウント画面からチャージ、愛発電での支払い、未払い注文の入金確認、CDK の引き換え、外部アプリ用の個人 API キー管理ができます。おすすめの画風タグを差分同期し、[料金案内](https://nai.shangworlds.com/pricing)や[画風図鑑](https://nai.shangworlds.com/gallery/)を開けます。L1 更新は UI のみが対象です。Ed25519 署名、ファイル一覧、ハッシュを検証し、内蔵 UI に戻せます。
- **安定性に関する 13 件の修正（2.0.157）**：削除の取り消しに失敗してもバックアップを残します。中継結果の取得と端末への保存を分け、保存だけをやり直せるようにしました。ダブルクリックによる一括処理の重複を防ぎ、キャンセル、再試行、課金状態の扱いを修正しました。マンガ本と本棚は同時に保存し、書き出しでは書き込みが完了した時点でファイルを確定します。終了時の待ち時間は最大 20 秒。更新後は起動に 30 秒、初期化に 180 秒の猶予を設け、不要な巻き戻しを減らします。
- **内蔵 AI によるプロンプト作成（任意、2.0.158～2.0.159）**：DeepSeek Flash と DeepSeek V4 Pro を選べます。対応モデルでは深い思考のオン・オフを切り替えられます。消費するのはチャージ分のみで、ボーナスは使いません。確定した消費ポイントと残高が 1 行で表示されます。従来の 21 サービスにご自身の API で接続する場合、中継の AI ポイントは消費しません。
- **チャージ後の設定（2.0.160）**：画面幅に応じて並ぶゴールドのカードに、エコノミーの現行料金で生成できる枚数の目安と購入回数の上限を表示します。サーバー URL はワンクリックで初期値に戻せます。愛発電の入金を最初の 30 秒は 6 秒ごと、その後は 15 秒ごとに、合計で最大 2 分間確認します。以降は手動で確認できます。入金後はエコノミーに自動で切り替わりますが、支払い中に変更した接続先は維持します。条件を満たす場合にのみ内蔵 AI の利用を提案し、設定済みのアシスタントは変更しません。

### Android 単体版 · 2.0.160（200160）

PC やペアリングは不要です。3 種類の接続先、チャージカード、愛発電での支払いと入金確認、エコノミーへの自動切替、CDK、個人キー管理、クラウドの画風タグに対応します。内蔵 AI の 2 モデルと深い思考も利用できます。アプリに戻ったときにも注文を確認します。端末のギャラリーやお気に入り、連続生成と途中再開、部分修正、2 倍拡大はそのまま使えます。更新は署名付きマニフェストの検証のみで、リモート UI はインストールしません。ビルド時にモバイル版の Web ファイルをバイト単位で APK にコピーします。

## English

### Windows desktop

- **Manga resolution (2.0.153).** Save one of four modes per book. Fit each panel automatically at up to 1 MP to save credits or at about 1.6 MP for more detail. Alternatively, lock one of six presets or set custom dimensions (64–2048 px in steps of 64). Swap width and height or fit the frame to the resolution. Review dimensions and estimated credits for each panel before generating.
- **Three image connections (2.0.154–2.0.156).** Keep NovelAI direct, a compatible third-party proxy and the [Shang relay](https://nai.shangworlds.com) separate. The desktop app encrypts saved connection settings locally. Relay jobs deduplicate large uploads by SHA-256 and resume interrupted downloads with HTTP Range (206).
- **Account and cloud.** Top up, open Afdian checkout, check payment on a pending order, redeem a CDK or manage personal API keys for other clients. Sync changes to recommended style tags and open [pricing](https://nai.shangworlds.com/pricing) or the [style gallery](https://nai.shangworlds.com/gallery/). L1 updates affect only the UI. They verify the Ed25519 signature, file list and hashes and allow a return to the bundled UI.
- **13 stability fixes (2.0.157).** Keep a backup if a deletion cannot be rolled back. Retry local archiving separately from downloading a relay result, without resubmitting a paid job. Prevent duplicate batches on double-click and fix cancellation, retry and billing states. Manga books and the shelf now save together; exports are written atomically. Closing waits up to 20 seconds. Updated UIs have 30 seconds to start and 180 seconds to initialize, reducing unnecessary rollbacks.
- **Optional built-in prompt writing (2.0.158–2.0.159).** Choose DeepSeek Flash or DeepSeek V4 Pro and toggle deep thinking where supported. Only purchased credits are charged, not bonuses. A one-line receipt shows the actual charge and remaining paid balance. Using your own API with any of the existing 21 providers does not spend relay AI credits.
- **Top-ups and activation (2.0.160).** Responsive gold cards show purchase limits and estimated image counts at current economy rates. Reset the server URL in one click. Afdian payment checks run every 6 seconds for the first 30 seconds, then every 15 seconds for up to 2 minutes total. Manual checks remain available. Payment activates the economy pool unless you changed connections during checkout. An optional prompt offers built-in AI when eligible without replacing a configured assistant.

### Standalone Android · 2.0.160 (200160)

No PC or pairing is required. Android also supports all three connections, top-up cards, Afdian checkout and payment checks, automatic economy activation, CDK redemption, personal keys, cloud style tags and both built-in AI models with optional deep thinking. Returning to the app can trigger a payment check. The local gallery, favorites, resumable batches, inpainting and 2× upscaling remain available. Android verifies signed update manifests only; it does not install a remote UI. The build copies the mobile web files byte for byte into the APK.
