# NovelAI-Shang 2.0.162-public.1

[简体中文](#简体中文) · [日本語](#日本語) · [English](#english)

Windows 10 / 11 x64 · WebView2 · `NovelAI-Shang-2.0.162-public.1-win-x64.zip`

Android 8.0+ · `NovelAI-Shang-2.0.162-public.1-android.apk`

SHA-256 · `SHA256SUMS.txt` · [Shang 下载 / ダウンロード / Downloads](https://nai.shangworlds.com/downloads/)

## 简体中文

Windows `2.0.162-public.1` 与独立 Android `2.0.162`（`versionCode = 200162`）支持两种接入方式：把第三方服务接入工作台，或让其他工具使用尚账号的开放 API。Android 无需电脑或扫码配对。

### 连接与按量计费

- 两端统一使用「Shang 云端」「自定义服务」「官方账号」。默认线路在桌面显示「🔒 Shang 云端（默认）」，在手机显示「Shang 云端（默认）」，地址栏留空。仅在输入非默认 HTTPS 地址后显示自建域名，清空即可恢复默认。
- Shang 云端生图、改图、放大和导演工具均发送 `pool_mode: "auto"`。标准小图自动享受优惠价，高清、超步数、重绘等按报价处理，无需手动切换。

### Android 界面热更新（L1）

点「检查热更新」，就绪后按提示重启。APK 默认用内置公钥在本机验证移动端清单原始字节的 Ed25519 签名，只接受适配当前 APK 且序号递增的稳定版。下载到备用槽后，逐文件核对大小和 SHA-256，全部通过才原子写入 A/B 启动状态。新界面确认就绪后才成为稳定版；若连续两次启动未确认，下次启动自动回到前一稳定槽或 APK 内置界面。浏览器只检查更新，不安装。

### 接入自定义服务

1. 粘贴网址、密钥或整段 JSON / `.env` 配置。应用只在本机解析，保留 `/nai` 路径；遇到多个地址或密钥时不会猜测配对。换站后需重新输入密钥。
2. 核对站点后测试连接。测试向该站点发送密钥，只读查询 `GET /user/subscription`，仅在 404 时尝试 `GET /user/data`，不发起生图。若两者都返回 404，密钥未验证，必须手动选择「仍然保存」。
3. 保存并启用档案。顶栏显示当前档案名；删除使用中的档案前请先换档案或通道。Windows 加密保存。Android 关闭「本机明文记住凭据」后，已持久化的第三方档案与凭据会被清除，仅在本次会话中可用。

第三方请求仅连接公网 HTTPS 地址，检查解析后的 IP，不跟随重定向。测通限制为 10 秒、256 KiB，返回 HTML 即使状态为 200 也不算成功。识别到 `shang_relay` 时显示尚积分，与官方 Anlas 区分；第三方订阅等级不代表官方免费额度，实际费用以服务商结算为准。

### 在其他工具中使用尚 API

只要已登录 [Shang 云端](https://nai.shangworlds.com)，使用其他生图通道时也能管理密钥。复制当前站点的 `/nai` 兼容地址，为每把密钥设置每日和累计积分上限（两项分别设为 0 表示该项不限）。一次性配置卡默认隐藏密钥，可手动显示、单独复制密钥或复制包含 `BASE_URL` 与 `API_KEY` 的整段配置。关闭卡片、吊销密钥或换站都会清空卡片中的明文。复制后请妥善保管剪贴板内容。

### 快捷充值

桌面端默认折叠服务器地址，登录前即可查看五档充值卡。可生成张数按当前费率估算，不计入 V5 Medium。两端在登录或注册后都会重新核对所选站点、套餐、价格与支付渠道，匹配才自动创建订单；也可提前取消选择。验证码邮件发送失败和服务器未配置邮件服务会分别提示。[计费说明](https://nai.shangworlds.com/pricing)

## 日本語

Windows `2.0.162-public.1` と Android 単体版 `2.0.162`（`versionCode = 200162`）では、外部の画像生成サービスを接続することも、他のツールから Shang の公開 API を利用することもできます。Android では PC やペアリングは不要です。

### 接続先と従量課金

- 両端末の接続先を「Shang クラウド」「カスタム接続」「公式アカウント」に統一しました。既定の接続先ではアドレス欄は空です。独自の HTTPS アドレスを入力したときだけドメインが表示され、消すと既定の接続先に戻ります。
- Shang クラウドの画像生成、編集、拡大、ディレクターツールはすべて `pool_mode: "auto"` を送信します。標準の小サイズ画像には自動で割引を適用し、高解像度、ステップ数の超過、再描画などは見積もりに応じて処理します。手動での切り替えは不要です。

### Android の画面更新（L1）

更新を確認し、準備ができたら案内に従って再起動してください。APK は既定で内蔵の公開鍵を使い、受信したモバイル用マニフェストの Ed25519 署名を端末内で検証します。現在の APK に対応し、連番が増えている安定版だけが対象です。予備スロットにダウンロードし、全ファイルのサイズと SHA-256 が一致した時点で A/B の起動設定を一括で切り替えます。新しい画面の起動完了を確認してから安定版として確定します。2 回続けて確認できなければ、次の起動時に前の安定版か APK 内蔵の画面に戻ります。ブラウザーでは更新の確認のみ行います。

### カスタム接続を設定する

1. URL、キー、JSON または `.env` の設定一式を貼り付けます。解析は端末内のみで行い、`/nai` は保持します。URL やキーが複数あるときに組み合わせを推測することはありません。サイトを変えた場合はキーを再入力してください。
2. 送信先を確認してから接続テストを行います。テストはそのサイトにキーを送信して `GET /user/subscription` を照会し、404 の場合のみ `GET /user/data` を試します。画像は生成しません。両方とも 404 の場合、キーは未検証のままです。保存するには明示的な操作が必要です。
3. プロファイルを保存して有効にすると、使用中の名前が上部に表示されます。削除する前に別のプロファイルか画像生成先に切り替えてください。Windows では暗号化して保存します。Android で認証情報の平文保存をオフにすると、保存済みのカスタム接続のプロファイルと認証情報を削除し、今回のセッションでのみ使用します。

カスタム接続では名前解決後の IP を検証し、公開 HTTPS アドレスのみ許可します。リダイレクトは行いません。接続テストの上限は 10 秒、256 KiB です。HTML の応答は 200 でも無効です。`shang_relay` を検出すると公式 Anlas と区別して Shang ポイントを表示します。外部の契約ランクでは公式の無料枠を判定しません。料金は接続先の請求に従います。

### 他のツールで Shang API を使う

[Shang クラウド](https://nai.shangworlds.com)にログイン中なら、他の画像生成先を使っているときもキーを管理できます。現在のサイトの `/nai` 互換 URL をコピーし、キーごとに 1 日と累計のポイント上限を設定します。それぞれ 0 で無制限です。一度限りの設定カードではキーを初期状態で隠しています。手動で表示し、キーだけ、または `BASE_URL` と `API_KEY` を含む設定一式をコピーできます。カードを閉じる、キーを失効させる、サイトを変更する、いずれの場合もカードからキーが消去されます。コピー後はクリップボードの内容を安全に管理してください。

### クイックチャージ

PC 版ではサーバー URL を初期状態で折りたたみ、ログイン前から 5 種類のチャージカードを表示します。生成可能な枚数は V5 Medium を除く現行料金で見積もります。どちらの端末でもログインまたは新規登録後にサイト・プラン・金額・支払い方法が一致した場合のみ自動で注文します。事前に選択を解除することもできます。認証メールの送信失敗とサーバーの未設定は別々に案内します。[料金案内](https://nai.shangworlds.com/pricing)

## English

Windows `2.0.162-public.1` and standalone Android `2.0.162` (`versionCode = 200162`) support two workflows: connect a third-party image provider to the app or use the Shang API in another tool. Android requires no PC or pairing code.

### Connections and usage-based pricing

- Both apps now use Shang Cloud, Custom Endpoint and Official Account. The default connection leaves the address field empty. The app shows a domain only when you enter a different HTTPS address. Clear it to restore the default.
- Shang Cloud sends `pool_mode: "auto"` for generation, editing, upscaling and Director Tools. Standard small images get the discounted rate automatically. High-resolution images, extra steps and redraws follow the quote. No manual switching is required.

### Android UI updates (L1)

Check for updates and restart when prompted. By default, the APK uses its built-in public key to verify the Ed25519 signature over the exact mobile manifest bytes on the device. It accepts only compatible stable releases with a higher sequence number. It downloads files to the inactive slot and checks each size and SHA-256 before updating the A/B startup state atomically. The new UI becomes stable only after confirming it is ready. If two consecutive starts go unconfirmed, the next launch restores the previous stable slot or the UI bundled in the APK. Browsers check for updates without installing them.

### Configure a Custom Endpoint

1. Paste a URL, a key or a full JSON or `.env` configuration. Parsing runs locally and preserves `/nai`. The app won’t guess which URL and key belong together if there are several. Enter a new key when changing sites.
2. Check the destination before testing. The test sends your key to that site and reads `GET /user/subscription`, trying `GET /user/data` only after a 404. It generates no images. If both endpoints return 404, the key remains unverified. Select **Save anyway** to keep the profile.
3. Save and activate the profile. Its name appears in the header. Switch profiles or channels before deleting the active profile. Windows encrypts profiles locally. Turning off plain-text storage on Android removes saved third-party profiles and credentials from device storage and keeps them only for the current session.

Third-party connections require public HTTPS destinations. The app checks resolved IP addresses and rejects redirects. The test has a 10-second timeout and a 256 KiB response limit. HTML is rejected even with HTTP 200. Responses containing `shang_relay` show Shang credits separately from official Anlas. A third-party subscription tier does not establish eligibility for free official generation. Provider rates apply.

### Use the Shang API in another tool

While signed in to [Shang Cloud](https://nai.shangworlds.com), you can manage keys even if another image generation channel is active. Copy the current site’s compatible `/nai` URL. Set daily and total credit limits per key; zero disables that particular limit. The one-time configuration card masks the key by default. Reveal it, copy only the key or copy both `BASE_URL` and `API_KEY` manually. Closing the card, revoking a key or changing sites clears the plain-text key from the card. Protect any copies on your clipboard.

### Quick top-ups

Windows collapses the server address by default and shows five top-up cards before sign-in. Image count estimates use current rates and exclude V5 Medium. After sign-in or registration, both apps place an order automatically only if the site, plan, price and payment method still match. You can cancel your selection beforehand. Separate messages distinguish email delivery failures from unconfigured verification email services. [Pricing](https://nai.shangworlds.com/pricing)
