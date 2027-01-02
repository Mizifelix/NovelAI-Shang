# NovelAI-Shang 2.0.178-public.1

[简体中文](#简体中文) · [日本語](#日本語) · [English](#english)

Windows 10 / 11 x64 · WebView2 · `NovelAI-Shang-2.0.178-public.1-win-x64.zip`

Android 8.0+ · `NovelAI-Shang-2.0.178-public.1-android.apk`

SHA-256 · `SHA256SUMS.txt` · [下载中心 / ダウンロード / Downloads](https://nai.shangworlds.com/)

## 简体中文

`2.0.178-public.1` 正式转型为**纯本地开源工作台（MIT）**：完全移除内置云端中转、云端登录与在线充值入口，所有生图与 AI 写词均由用户直接在本地接入自己的 **NovelAI 官方账号**、**第三方兼容接口** 或 **自有大模型 API / 本机 CLI**，凭据仅保留在你的设备上。

### 纯本地连接架构

- **双端默认纯本地接入**：桌面端与 Android 独立版默认使用「官方 NovelAI 账号」或「自定义服务（兼容 `/nai`）」，旧版保存的云端配置会自动回退为本地模式，不产生后台云端轮询或托管请求。
- **独立 AI 写词配置**：支持 DeepSeek / OpenAI / Gemini / Claude 等 21 个平台与本机 Codex / Antigravity CLI，内置「提示词」「专注执行」「自由释放」三种写词模式与 DeepSeek 专属优化路由。
- **热更新与安全**：仍保留公开版只读 Ed25519 签名静态 UI 热更新检查（桌面端支持自动应用并重启，Android 支持 A/B 双槽校验与自动回退），下载站仅提供安装包与静态界面更新。

### Android 手机端首页升级（OTA `#14`）

- **首页正/负面词一键切换**：画布页输入框上方新增 `正面词 / 负面词 / AI 写词` 三联切换，无需跳转即可在首页直接编辑负面词，并与完整编辑器及词块视图实时双向同步。
- **首页快捷参数条**：首页直接集成模型快选、常用尺寸与横竖屏切换、常用步数（`23 / 28 / 35 / 50`）与 CFG（`4.5 / 5 / 6 / 7`）一键胶囊，点击即时同步「参数」页全部选项，全部保持 44px 触控区域。
- **干净的空画布入口**：空画布直接提供「官方 Token」「自定义服务」「+ 导入参考/底图」三个本地入口。

### Windows 桌面端近期增强

- 支持热更新自动应用并重启、标签页快捷关闭、图片快捷改名、大画廊极速挑图与 A/B 并排对比、漫画创作台（42 套版式 / 破框画笔 / 矢量气泡）与多开源画师图鉴自动收藏。

## 日本語

`2.0.178-public.1` は **完全ローカル・オープンソース版（MIT）** へと刷新されました。内蔵クラウド中継・クラウドログイン・オンライン課金導線をすべて廃止し、画像生成と AI プロンプト作成はユーザー自身の **NovelAI 公式アカウント**、**カスタム接続（`/nai` 互換）**、または **独自 AI API / ローカル CLI** へ端末から直接接続します。

### 完全ローカル接続アーキテクチャ

- **PC・Android 共通のローカル既定**：既定の接続先を「公式 NovelAI アカウント」および「カスタム接続」に統一しました。旧設定が残っている場合も自動でローカル接続へ切り替わり、クラウド側の認証や課金通信は一切行いません。
- **AI アシスタント**：DeepSeek / OpenAI / Gemini / Claude など 21 種のプロバイダーおよびローカル Codex / Antigravity CLI に対応。「プロンプト」「指示厳守」「自由表現」の 3 モードを備えています。
- **安全な UI 更新**：Ed25519 署名検証付きの静的 UI 更新チェック（Windows の自動再起動適用、Android の A/B スロット検証と自動ロールバック）のみを維持しています。

### Android ホーム画面アップグレード（OTA `#14`）

- **ホーム画面でポジティブ／ネガティブ／AI を即切替**：キャンバス入力欄に「ネガティブ」タブを追加し、画面を離れずネガティブプロンプトを直接編集・同期できます。
- **ホーム クイックパラメーターバー**：モデル、サイズ／縦横切替、ステップ数（`23 / 28 / 35 / 50`）、CFG（`4.5 / 5 / 6 / 7`）をホーム画面からワンタップで変更でき、パラメーター画面と双方向同期します。
- **ローカル接続の空キャンバス導線**：空キャンバスに「公式 Token」「カスタム接続」「参照／元画像を読み込む」を配置しました。

### Windows デスクトップ版の改善

- UI 更新の自動適用・再起動、タブの即時クローズ、画像のクイック改名、大型ギャラリーの高速選別・A/B 比較、マンガ制作スタジオ、各種オープンソース作家タグ図鑑の自動保存に対応しています。

## English

`2.0.178-public.1` transitions **NovelAI-Shang** to a **pure local open-source workbench (MIT)**. Built-in cloud relay, cloud sign-in, hosted AI, and billing portals have been removed. All image generation and AI prompt workflows connect directly from your device using your own **NovelAI official account**, **custom `/nai`-compatible endpoint**, or **BYO AI API / local CLI**.

### Pure Local Architecture

- **Local-only connections on Windows & Android:** Defaults to Official NovelAI or Custom Endpoint. Any legacy relay setting automatically falls back to official mode with zero background relay requests.
- **Independent AI Assistant:** Supports 21 AI provider presets (DeepSeek, OpenAI, Gemini, Claude, etc.) plus local Codex and Antigravity CLIs, with Prompt, Strict, and Free Release modes.
- **Signed static UI updates:** Retains read-only Ed25519-verified static UI updates (auto-restart on Windows; A/B slot verification and rollback on Android). The website serves client downloads and static update bundles only.

### Android Home Upgrade (OTA `#14`)

- **Positive / Negative / AI composer tabs on Home:** Edit both positive and negative prompts directly on the home canvas with live two-way sync to the full editor and tag chips.
- **Home Quick-Params Bar:** 1-tap pills for Model, Size & Orientation Swap, Steps (`23 / 28 / 35 / 50`), and CFG (`4.5 / 5 / 6 / 7`), bidirectionally synced with the full Parameters tab with full 44px touch targets.
- **Clean local empty-canvas actions:** Direct **Official Token**, **Custom Endpoint**, and **+ Import Reference/Base** buttons.

### Windows Desktop Highlights

- One-click UI update with automatic restart, tab close fixes, quick image renaming, large gallery fast review & A/B comparison, Manga Studio (42 layouts, pop-out brush, vector speech bubbles), and multi-site open-source artist library auto-bookmarking.
