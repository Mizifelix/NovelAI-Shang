"""Public UI catalogues: complete guide text and matching interpolation slots."""
from html import unescape
import json
from pathlib import Path
import re
import subprocess
import unittest


UI = Path(__file__).parent / 'ui'


class LocaleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.messages = {}
        for marker, name in json.loads((UI / 'ui-manifest.json').read_text('utf-8'))['scripts']:
            if marker.startswith('LOCALE_') and name != 'locale.js':
                content = (UI / name).read_text('utf-8').strip()
                cls.messages.update(json.loads(content.removeprefix('DeskI18n.add(').removesuffix(');')))

    def test_language_pairs_and_slots(self):
        for source, translations in self.messages.items():
            self.assertEqual(len(translations), 2, source)
            slots = set(re.findall(r'\{\d+\}', source))
            for text in translations:
                self.assertTrue(text.strip(), source)
                self.assertEqual(set(re.findall(r'\{\d+\}', text)), slots, source)

    def test_shang_catalogue(self):
        from ai_providers import PRESETS
        from public_identity import APP_TITLES

        self.assertEqual(self.messages[APP_TITLES['zh-CN']], [APP_TITLES['en'], APP_TITLES['ja']])
        self.assertEqual(len(PRESETS), 21)
        labels = [p['label'] for p in PRESETS.values() if re.search('[一-鿿]', p['label'])]
        for key in labels + [
            '快速预设', '国际官方', '国内主流', '本地与自定义服务', '高级设置 · 协议与自定义请求头',
            '请求协议', '自动识别', '自定义请求头 · JSON 对象', '本机服务无鉴权时可留空',
            '自定义请求头名称不能重复', '已保存请求头。留空保留，填写 {} 清空。',
            '按平台或使用记录筛选', '★ 收藏', '最近', '未拉取 / 空平台 ({0})',
            '透明格', '纯白', '纯黑', '柔灰', '＋ 输入词，逗号或回车成块', '禁用',
            '提示词模式只传精简正面线索；看图模式发送最长边 448 px 的 JPEG 副本。命名与归档优先关闭或降低思考，不改变聊天设置。',
        ]:
            with self.subTest(source=key):
                en, ja = self.messages[key]
                self.assertNotRegex(en, '[一-鿿]')
                self.assertNotEqual(ja, key)

    def test_guide_catalogue(self):
        # Read the JS values after string concatenation, not isolated source lines.
        code = (UI / 'app-guide.js').read_text('utf-8') + '\nconsole.log(JSON.stringify(APP_GUIDE_ITEMS));'
        result = subprocess.run(['node', '-'], input=code, capture_output=True, encoding='utf-8', check=True)
        for item in json.loads(result.stdout):
            for key in ('title', 'where', 'groupLabel', 'text'):
                value = item[key]
                if value not in self.messages:
                    for line in value.splitlines():
                        self.assertTrue(line in self.messages, f'{item["title"]}: {line}')

    def test_prompt_and_reference_messages(self):
        self.assertEqual(self.messages['专注执行'], ['Strict', '指示厳守'])
        self.assertEqual(self.messages['自由释放'], ['Free Release', 'フリー解放'])
        for key in ('切换至专注执行模式（不自由发挥）', '切换至提示词模式', '切换至自由释放模式',
                    '已将全部参考强度复位为 1.0', '已对齐底图比例 {0} × {1}', '已恢复默认改图参数',
                    '画师串 / 引用资料卡', '已读取本机 CLI 看图模型；登录状态：{0}；额度概览：{1}',
                    '本机 Antigravity 已不再列出「{0}」，已切换至「{1}」，可在模型列表中改选。'):
            self.assertTrue(key in self.messages, key)

    def test_edit_and_studio_catalogue(self):
        for key in (
            '来源：当前预览图', '来源：图库其他图', '来源：本地导入图', '＋ 同步为参考图',
            '🖌 涂哪改哪', '🎨 整图微调 / 换风格', '✂ 一键抠图 / 换表情', '✨ 让 AI 帮我改这张图',
            '进阶细调', '边缘精准', '快速微调正面词', '快速微调本镜场景正面词', '写下想画的内容…',
            '底图与画稿不同，可载入底图词', '当前生图设置', '已涂 {0}%', '调参考',
            '精确参考 ×{0}（+{1}点）', '精确参考 ×{0}（{1}）', '精确参考 ×{0}（本次不使用）',
            '当前预览图按类型快挂', '当前画稿正面词 + {0} 个角色将与参考图共同生效',
            '✨ AI 写图生图词', '✨ AI 写局部重绘词', '✨ AI 配合参考改词', '编辑提示词 ↗',
            'AI 看改图底图', '当前模型不支持看图，仍会同步改图文字上下文',
            'AI 已更新提示词，可点击「{0}」', '改图底图须为 20 MB 以内的图片', '精确参考联动信息无效',
            '让 AI 写改图/重绘提示词', '让 AI 配合参考图改词', '快速切换 AI 模型（Alt+M）',
            '搜索模型、平台或账号 · ↑ ↓ 选择，Enter 切换', '★ 常用', '最近使用', '当前模型档位',
            '常用模型最多 12 套', '常用模型名称或标识无效，请勿填写密钥',
            '命名/整理 · F2 改名', '{0} · 点此改名（F2）', '复制图片文件', '复制图片文件失败：{0}',
            '已复制图片文件，可直接 Ctrl+V 粘贴到聊天或文件夹', '原图不存在，无法导出图片文件',
            '整理逗号、空格和重复短词，保留权重组 · Ctrl+Z 撤回', '再点清空', '只清空文字，保留附件',
            '例图下载超时，完整提示词已保存。', '例图下载超时，完整提示词已保留。',
        ):
            with self.subTest(source=key):
                en, ja = self.messages[key]
                self.assertNotRegex(en, r'[一-鿿]')
                self.assertNotEqual(ja, key)
        self.assertEqual(self.messages['推理档位 高'], ['High', '高'])
        self.assertEqual(self.messages['推理档位 关闭'], ['Off', 'オフ'])

    def test_review_manga_and_mobile_catalogue(self):
        for key in (
            'AI 填入', '直接引用全部正负面、角色词与可用例图给 AI 参考，不自动发送',
            '直接涂抹', '↩ 撤回', '↪ 重做', '👁 显隐', '⤢ 大画布', '重做 · Ctrl+Y / Ctrl+Shift+Z',
            '⚡ 省点（≤1MP·28步）', '省点档：Opus 5 项工具 0 点免费', '去背景立省 {0} 点',
            '仅保存 1 张透明抠图成品', '保留全部 3 层', '原图高清档（≤3MP）', '0 点免费',
            '站位：{0}人 ({1})', '叠加当前预览图作参考', '拖动角色锚点调整站位，按住 Shift 精调',
            '前景+远景', '左主右辅', '上下对峙', '按日期分组', '全选本组', '⚡ 极速挑图',
            '清理 {0} 张废片', '筛选外另 {0} 张不清理', '⚖ 并排对比', '留左删右', '留右删左',
            '滚轮同步缩放 · 拖动同步平移 · 高亮仅此图含有的提示词', '原图缺失，无法对比',
            '打开漫画与分镜预览工坊', '📖 拼成漫画', '拖动调整分镜顺序', '＋ 椭圆对白',
            '＋ 方形旁白', '＋ 尖刺喊话', '你好！', '这一天……', '等等！', '💾 导出高清 PNG',
            '📥 一键存入图库', '漫画拼页已存入图库', '漫画拼页不能超过 4000 万像素',
            '开启/管理手机与安卓端扫码直连', '📱 手机端', '📱 手机与平板直连', '扫码直连工作台',
            '重置配对码', '已开启 · 已配对 {0} 台', '所有已配对设备将立即失效', '已复制链接 · 仍须输入配对码',
            '配对已失效，请在电脑上查看新的配对码并重新输入。', 'HTTP 传输未加密。配对后可查看、修改图库并使用付费额度。',
            '✨ 写词', '🖼 图库', '🎨 改图', '手机工作区', '在图片上单指涂抹，完成后点「改图」调整参数',
        ):
            with self.subTest(source=key):
                en, ja = self.messages[key]
                self.assertNotRegex(en, r'[一-鿿]')
                self.assertNotEqual(ja, key)

    def test_manga_templates_and_position_presets(self):
        manga = (UI / 'manga-studio.js').read_text('utf-8')
        workflow = (UI / 'workflow.js').read_text('utf-8')
        html = (UI / 'index.html').read_text('utf-8')
        templates = re.findall(r"\w+:\['([^']+)',\d{3,4},", manga)
        bubbles = re.findall(r":\['\w+','([^']+)',\d+,\d+,'([^']+)'\]", manga)
        sounds = re.findall(r"^  \['[^']+','[^']+','([^']+)'\]", manga, re.M)
        styles = re.findall(r"^  \w+:\['([^']+)',", workflow.split('const mangaNoText')[0], re.M)
        options = html.split('<select id="mangaStrategy">')[1].split('</select>')[0]
        strategies = re.findall(r'>([^<]+)</option>', options)
        clothes = manga.split('const mangaClothes={')[1].split('};')[0]
        outfits = re.findall(r"'([^':\n]+):[^']+'", clothes)
        grid = html.split('<div class="coords-presets">')[1].split('</div>')[0]
        presets = re.findall(r'data-layout="[^"]+"[^>]*>([^<]+)</button>', grid)
        titles = re.findall(r'data-layout="[^"]+" title="([^"]+)"', html)
        self.assertEqual(len(templates), 42)
        self.assertEqual(len(outfits), 96)
        self.assertEqual(len(bubbles), 11)
        self.assertEqual(len(sounds), 12)
        self.assertEqual(len(styles), 5)
        self.assertEqual(len(strategies), 3)
        self.assertEqual(len(presets), 8)
        self.assertEqual(self.messages['漫画流'], ['Manga Flow', 'マンガ流'])
        labels = templates + sounds + styles + strategies + outfits + presets + ['微调 · 左主右辅']
        # The coordinates after the separator are data, shared by all languages.
        labels.extend(title.split(' · ')[0] for title in titles)
        for label, hint in bubbles:
            labels.extend((label, f'{label}（{hint}）'))
        for key in labels:
            with self.subTest(source=key):
                en, ja = self.messages[key]
                self.assertNotRegex(en, r'[一-鿿]')
                self.assertNotEqual(ja, key)

    def test_public_studio_controls(self):
        html = (UI / 'index.html').read_text('utf-8')
        studio = html.split('id="liveMangaBoard"', 1)[1].split('id="mangaPromptSave"', 1)
        controls = studio[0] + studio[1].split('</dialog>', 1)[0]
        self.assertEqual(controls.count('name="mangaDirectorStyle"'), 5)
        self.assertEqual(html.count('data-stage-action='), 6)
        labels = re.findall(r'>([^<>]*[一-鿿][^<>]*)<', controls)
        labels += re.findall(r'(?:title|aria-label|placeholder|alt)="([^"]*[一-鿿][^"]*)"', controls)
        labels += [
            '暖亮', '暖暗', '任务提醒中心', '已接入平台', '一键智能识别粘贴',
            '⚡ 快删', '🙈 隐漫画', '漫画/分镜素材', '漫画/成品页', '🧹 清理 ▾',
            '🪄 按图自动适配框', '📌 借图跑图', 'T 纯文字', '🛡 自动质检重画',
            '漫画一致性系统指令', '🎬 V5 自然语言 + 丰富细节', '⚡ 精简标签',
        ]
        manga = (UI / 'manga-studio.js').read_text('utf-8')
        effects = re.findall(r"\w+:\['([^']+)'", manga.split('const fxKinds={')[1].split('};')[0])
        self.assertEqual(len(effects), 6)
        for key in {text.strip() for text in labels + effects}:
            with self.subTest(source=key):
                en, ja = self.messages[key]
                self.assertNotRegex(en, r'[一-鿿]')
                self.assertNotEqual(ja, key)

    def test_manga_dialogue_and_cast(self):
        for key in (
            '💬 本图加气泡', '✨ AI 配台词气泡', '🎯 人物站位', '🎭 漫画角色锁档案',
            '日文 + 中文小注', '纯日文', '纯中文', '中文旁注 / 副标题（可选）',
            '💬 气泡留白区', '📍 在主图上直接拖站位', '【漫画跨格连贯】',
            '⚠ 特征漂移（缺 {0} 项）', '✅ 角色一致', '角色 {0} 名称', '冲突：{0}',
            '开启后最多 +{0} 点/张', '已启用 · +{0} 点/张', '已对齐 {0} 格角色与画风',
            'AI 配台词失败：{0}', 'AI 配台词须返回 1–3 个气泡', 'AI 气泡回复不完整，未重发或贴入',
            '请先在 AI 助手选择看图模型', '当前模型不支持图片，请换用看图模型',
            '角色参考：{0}', '角色参考需要 V4.5 或 V5 模型', '漫画角色参考绑定无效',
        ):
            with self.subTest(source=key):
                en, ja = self.messages[key]
                self.assertNotRegex(en, r'[一-鿿]')
                self.assertNotEqual(ja, key)

    def test_relay_catalogue(self):
        self.assertEqual(self.messages['Shang 云端'], ['Shang Cloud', 'Shang クラウド'])
        self.assertEqual(self.messages['自定义服务'], ['Custom Endpoint', 'カスタム接続'])
        self.assertEqual(self.messages['官方账号'], ['Official Account', '公式アカウント'])
        self.assertEqual(self.messages['🔒 Shang 云端（默认）'], ['🔒 Shang Cloud (Default)', '🔒 Shang クラウド（デフォルト）'])
        dialog = (UI / 'index.html').read_text('utf-8').split('id="accountDialog"')[1].split('</dialog>')[0]
        labels = re.findall(r'>([^<>]*[一-鿿][^<>]*)<', dialog)
        labels += re.findall(r'(?:title|aria-label|placeholder|alt)="([^"]*[一-鿿][^"]*)"', dialog)
        relay = (UI / 'app.js').read_text('utf-8').split('function thirdBaseURL')[1].split('function bindV2EditorFocus')[0]
        labels += re.findall(r"(?:throw Error\(|return |notice\(|DeskI18n.translate\()'([^'\n]*[一-鿿][^'\n]*)'[;),]", relay)
        backend = (UI.parent / 'relay_client.py').read_text('utf-8')
        probe = backend.split('def _third_probe(')[1].split('def _subscription(')[0]
        labels += re.findall(r"'([^'\n]*[一-鿿][^'\n]*)'", probe)
        labels += re.findall(r"'(?:MAIL_FAILED|RESEND_NOT_CONFIGURED)': '([^']+)'", backend)
        labels += [
            '＋ 新建档案', '仍然保存', '地址已更改，请重新输入密钥', '上次检测：{0}', '正在验证查询接口…',
            'JSON 格式有误，请检查后重试', '未提供查询接口，无法验证密钥。如需继续，请选择「仍然保存」',
            '自定义服务地址必须指向公网，不能使用本机、内网或保留地址', '生图通道或档案已变化，请重新确认',
            '生图通道已切换，请重新刷新余额', '自定义服务 · 尚积分，实际费用以服务商结算为准',
            '收起地址', '会员套餐', '正在加载套餐…', '套餐或渠道已变化，请重新选择', '暂时无法读取费率，仍可购买',
            '隐藏密钥', '每日和累计积分上限必须是非负整数，0 表示不限', '已创建密钥，请手动复制并妥善保存。',
        ]
        for key in {unescape(text.strip()) for text in labels}:
            with self.subTest(source=key):
                en, ja = self.messages[key]
                self.assertNotRegex(en, r'[一-鿿]')
                self.assertNotEqual(ja, key)

    def test_relay_dynamic_messages(self):
        # Exercise the actual pattern precedence and nested errors, not just catalogue entries.
        samples = [
            'Shang 云端 · 积分计费', 'Shang 云端 · 15 积分', '当前 · 官方账号', '当前 · 自定义服务',
            'Shang 云端 · host.example', '已连接 · Shang 云端', '已退出 Shang 云端',
            '优惠额度已用完，请稍后重试或重新确认报价（409 ECONOMY_POOL_EXHAUSTED）',
            '已选 Starter · ¥9.00 · 爱发电。登录或注册成功后将自动创建订单。',
            '已选 Starter · ¥9.00 · 易支付。登录或注册成功后将自动创建订单。',
            '已选 Starter · ¥9.00 · 微信支付。登录或注册成功后将自动创建订单。',
            '已选 Starter · ¥9.00 · 支付宝。登录或注册成功后将自动创建订单。',
            '支持微信 / 支付宝 · 前往官网额度中心自助开通（到账即时生效）',
            '1,500 Anlas/月 · 满池 75 Full · 24h 恢复 15 Full · V4.5 标准图 24h 200 张',
            '打开收银台 ↗', '请选择微信支付或支付宝', '请输入用户名或注册邮箱和密码', '用户名、注册邮箱或密码不正确',
            '请间隔 4 秒再核验订单。', '已打开收银台 · 等待到账，可随时手动核验。',
            '已选 Starter · ¥9.00 · 人工。登录或注册成功后将自动创建订单。',
            '套餐加载失败：服务请求失败（503 SERVER_ERROR）',
            'API Key 无效，请检查密钥（HTTP 401）', '自定义服务未提供查询接口，无法验证密钥（HTTP 404）',
            'V4.5 约 1,200 张 · V5 约 360 张',
            'Studio · 使用中', '🌐 自定义服务 · Studio · 余额待刷新', '当前 · 🌐 自定义服务 · Studio',
            '已保存并启用 🌐 自定义服务 · Studio', '已启用 🌐 自定义服务 · Studio，可手动刷新余额。',
            '🌐 自定义服务 · Studio · 431 尚积分', '🌐 自定义服务 · Studio · 尚积分余额未知',
            '查询接口验证通过，未发起生图 · 431 尚积分', '余额 431 尚积分 · 以服务商结算为准',
            '预计 30 点/张 · 60 点/2 张 · 自定义服务 · 尚积分，实际费用以服务商结算为准',
            '每日上限 20 · 累计 5 / 不限', '每日上限 不限 · 累计 10 / 120',
        ]
        code = """
        const MutationObserver = class { disconnect() {} observe() {} };
        const Node = {TEXT_NODE: 3, ELEMENT_NODE: 1};
        const document = {documentElement: {}, body: {}, getElementById: () => ({}), dispatchEvent() {}};
        """ + (UI / 'locale.js').read_text('utf-8') + '\nDeskI18n.add(' + json.dumps(self.messages) + ');\n'
        code += 'const samples = ' + json.dumps(samples) + """;
        for (const lang of ['en', 'ja', 'zh-CN']) {
          DeskI18n.init(lang);
          console.log(JSON.stringify(samples.map(DeskI18n.translate)));
        }
        """
        output = subprocess.run(['node', '-'], input=code, capture_output=True, encoding='utf-8', check=True)
        english, japanese, chinese = map(json.loads, output.stdout.splitlines())
        self.assertEqual(chinese, samples)
        for source, en, ja in zip(samples, english, japanese, strict=True):
            with self.subTest(source=source):
                self.assertNotRegex(en, r'[一-鿿]')
                self.assertNotEqual(ja, source)
                for name in re.findall(r'Studio|Starter|SERVER_ERROR|HTTP|\d+', source):
                    self.assertIn(name, en)
                    self.assertIn(name, ja)

    def test_atlas_parameter_route_and_all_walkthrough_rows(self):
        from quicktag import ARTIST_SITES

        for site in ARTIST_SITES:
            for i, key in enumerate(('name', 'description')):
                if site[key] != 'PromptVault':
                    self.assertEqual(self.messages[site[key]], [site['en'][i], site['ja'][i]])
        guide = (UI / 'app-guide.js').read_text('utf-8')
        result = subprocess.run(['node', '-'], input=guide + '\nconsole.log(JSON.stringify(walkthroughSteps));',
                                capture_output=True, encoding='utf-8', check=True)
        walkthrough = json.loads(result.stdout)
        self.assertEqual(len(walkthrough), 13)
        labels = ['⭐ 仅看收藏', '5 站', '标星收藏', '取消收藏', '✦ 法典图鉴', '只看已标星的本地画师串']
        for title, *rows in walkthrough:
            self.assertEqual(len(rows), 3)
            labels.append(title)
            for label, text in rows:
                self.assertTrue(label and text)
                labels.extend([label, text])
        route = guide.split('    params:[', 1)[1].split(']]],', 1)[0]
        labels.extend(re.findall(r"'([^'\n]+)'", route))
        page = (UI / 'index.html').read_text('utf-8')
        for control in ('model', 'size', 'steps', 'scale', 'seed', 'sampler', 'noise_schedule', 'noiseSchedule',
                        'artistSitePicker', 'artistQuicktag'):
            labels.append(re.search(fr'id="{control}"[^>]*title="([^"]+)"', page)[1])
        for label in labels:
            if re.search('[一-鿿]', label):
                with self.subTest(label=label):
                    en, ja = self.messages[label]
                    self.assertNotRegex(en, '[一-鿿]')
                    self.assertRegex(ja, '[ぁ-んァ-ヿ一-鿿]')
