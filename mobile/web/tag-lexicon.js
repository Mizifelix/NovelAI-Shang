// en|zh|optional aliases. Blank lines separate families of interchangeable tags.
// The most common alternatives come first within each family.
const categories = {
  style: `
watercolor (medium)|水彩|watercolor|水彩画|水彩风
oil painting (medium)|油画|oil painting|油画风
impasto|厚涂|厚涂画
acrylic paint (medium)|丙烯画|acrylic paint
gouache (medium)|水粉画|gouache
pastel (medium)|粉彩画|pastel
colored pencil (medium)|彩铅|colored pencil
pencil sketch|铅笔素描
marker (medium)|马克笔|marker
crayon (medium)|蜡笔画|crayon
traditional media|手绘|传统媒材

ukiyo-e|浮世绘|日式浮世绘
sumi-e|日式水墨|墨绘
ink wash|水墨|水墨画|ink painting
chinese ink painting|国画|中国水墨
calligraphy|书法
woodblock print|木版画
washi paper texture|和纸纹理
stained glass|彩绘玻璃
paper cutout|剪纸

anime coloring|动漫上色|二次元
cel shading|赛璐璐|赛璐璐上色
flat color|平涂|flat colors
soft shading|柔和上色
painterly|绘画感
lineless|无描线
lineart|线稿|line art
crisp lineart|清晰线稿
delicate lineart|细腻线稿
sketch|草图|素描
crosshatching|交叉排线
rich brush strokes|厚重笔触
wet-on-wet|湿画法
soft edges|柔边

illustration|插画
fantasy illustration|奇幻插画
concept art|概念设计
character design|角色设计
digital painting|数字绘画|板绘
realistic|写实|写实风
photorealistic|照片级写实
semi-realistic|半写实
3d|三维渲染|3d render
pixel art|像素画|像素风
chibi|Q版|萌版
minimalism|极简主义|极简风

manga (medium)|漫画|manga
shoujo manga|少女漫画|少女漫
shounen manga|少年漫画|少年漫
retro artstyle|复古画风|复古|怀旧
1990s (style)|九十年代风|90年代风
1980s (style)|八十年代风|80年代风
anime screencap|动画截图
game cg|游戏插画
official art|官方插画|官绘

fantasy|奇幻|幻想
dark fantasy|暗黑奇幻
science fiction|科幻|sci-fi
cyberpunk|赛博朋克
steampunk|蒸汽朋克
gothic|哥特风
art nouveau|新艺术风
art deco|装饰艺术
surreal|超现实|超现实主义

artist:katsushika hokusai|葛饰北斋|hokusai|北斋
artist:utagawa hiroshige|歌川广重|hiroshige|广重
artist:alphonse mucha|穆夏|mucha|阿尔丰斯穆夏
artist:vincent van gogh|梵高|van gogh
artist:claude monet|莫奈|monet
artist:gustav klimt|克里姆特|klimt
artist:john singer sargent|萨金特|sargent
artist collaboration|画师合作|画师联动`,
  camera: `
from below|仰视|低角度|仰拍|low angle|虫视
from above|俯视|俯拍|高角度|high angle
from behind|背面|背视|背影|后视|from back
from side|侧面|侧视|from the side
front view|正面|正视|from front
profile|侧脸|侧颜
three-quarter view|四分之三侧面|3/4侧面
bird's-eye view|鸟瞰|鸟瞰图|bird's eye view
over-the-shoulder shot|过肩镜头|过肩
dutch angle|倾斜镜头|荷兰角
dynamic angle|动态视角
upside-down|倒置|倒过来

portrait|肖像|肖像画
close-up|特写|close up|closeup
extreme close-up|大特写
face focus|面部特写|脸部特写
upper body|上半身|半身
cowboy shot|大腿以上|牛仔镜头
full body|全身|全身像
lower body|下半身
medium shot|中景
wide shot|远景|广景
very wide shot|大远景
establishing shot|场景全景
panorama|全景|全景图

pov|第一人称|主观视角
selfie|自拍
mirror selfie|对镜自拍
fisheye|鱼眼镜头|鱼眼
wide-angle lens|广角镜头|广角
telephoto lens|长焦镜头|长焦
macro|微距
orthographic|正交视图
isometric|等距视角|等轴测
perspective|透视
foreshortening|透视缩短|近大远小
vanishing point|消失点

centered composition|居中构图|居中
symmetry|对称构图|对称
asymmetrical composition|非对称构图
rule of thirds|三分构图|三分法
diagonal composition|对角线构图
triangular composition|三角构图
leading lines|引导线
framing|框景|框架构图
negative space|留白
detailed background|精细背景|背景细节
scenery|风景|景色
landscape|横构图|横幅
vertical composition|竖构图|竖幅
widescreen|宽银幕

depth of field|景深
shallow depth of field|浅景深
bokeh|散景|焦外光斑
soft focus|柔焦
blurry foreground|前景虚化
blurry background|背景虚化
motion blur|动态模糊|运动模糊
lens flare|镜头光晕|镜头炫光
chromatic aberration|色差|色散
vignette|暗角

solo|单人|独自
solo focus|单人聚焦
multiple views|多视图|多角度
character sheet|角色设定图|人设图
reference sheet|参考设定图
turnaround|转面图|三视图
expression chart|表情差分|表情集
split screen|分屏
inset|画中画
out of frame|出框|画外`,
  lighting: `
backlighting|逆光|背光|逆光照明|backlight
rim lighting|轮廓光|边缘光|rim light
soft lighting|柔光|柔和光线|soft light
cinematic lighting|电影光效|电影感光影
dramatic lighting|戏剧光|戏剧性光影
volumetric light|体积光|volumetric lighting|丁达尔效应
ambient lighting|环境光
natural lighting|自然光
studio lighting|棚拍光
side lighting|侧光
spotlight|聚光灯
underlighting|底光
diffused lighting|漫射光
high key|高调光
low key|低调光

sunlight|阳光|日光
sunbeam|光束|阳光束|sunbeams
light rays|光线|光芒
god rays|耶稣光|云隙光
dappled sunlight|斑驳阳光|树隙光
golden hour|黄金时刻|黄金光
blue hour|蓝调时刻|蓝调
moonlight|月光
starlight|星光
candlelight|烛光
firelight|火光
neon lighting|霓虹光|霓虹灯光
bioluminescence|生物发光
light leak|漏光

shadow|阴影|影子
long shadows|长影|长阴影
cast shadow|投影
soft shadows|柔和阴影
hard shadows|硬阴影
dramatic chiaroscuro|明暗对照|chiaroscuro
silhouette|剪影
reflection|倒影|反射
colorful reflections|彩色倒影
caustics|焦散|水波光纹

glowing|发光
soft glow|柔和微光|微光
bloom|辉光|泛光
glowing particles|发光粒子
light particles|光粒|光粒子
dust motes|浮尘|尘埃
lens dust|镜头尘点
floating petals|飘浮花瓣|飞花
fireflies|萤火虫
aurora|极光

pastel colors|柔和粉彩|pastel palette|马卡龙色
translucent color|透明色|通透色
muted colors|低饱和|柔和色
faded colors|褪色
vibrant colors|鲜艳色彩|高饱和
warm colors|暖色调|暖色
cool colors|冷色调|冷色
limited palette|限定色板
gradient|渐变|渐变色
high contrast|高对比
low contrast|低对比
colorful|多彩|色彩丰富

dreamlike|梦幻|梦境
ethereal|空灵
serene|宁静
cozy|温馨
romantic|浪漫
melancholic|忧郁氛围
mysterious|神秘
ominous|不祥氛围
eerie|诡异`,
  hair_eye: `
silver hair|银发|银色头发|银白发
white hair|白发|白色头发
black hair|黑发|黑色头发
blonde hair|金发|金色头发|blond hair
brown hair|棕发|茶发|褐发
grey hair|灰发|灰色头发|gray hair
red hair|红发|红色头发
blue hair|蓝发|蓝色头发
pink hair|粉发|粉色头发
purple hair|紫发|紫色头发
green hair|绿发|绿色头发
orange hair|橙发|橘发
aqua hair|水蓝发|青发
light blue hair|浅蓝发|天蓝发
multicolored hair|多色发
two-tone hair|双色发
gradient hair|渐变发|渐变发色
streaked hair|挑染

long hair|长发
short hair|短发
medium hair|中长发
very long hair|超长发
straight hair|直发
wavy hair|波浪发
curly hair|卷发
messy hair|凌乱发
fluffy hair|蓬松发
floating hair|飘发|头发飘起
wet hair|湿发
bob cut|波波头
hime cut|姬发式|公主切

ponytail|马尾|单马尾
high ponytail|高马尾
low ponytail|低马尾
side ponytail|侧马尾
twintails|双马尾|twin tails
low twintails|低双马尾
braid|辫子|编发
single braid|单辫
twin braids|双辫
side braid|侧辫
hair bun|丸子头|发髻
double bun|双丸子头
half updo|半束发
hair down|披发

bangs|刘海
blunt bangs|齐刘海
parted bangs|分刘海
swept bangs|斜刘海
hair over one eye|单眼遮发|刘海遮一眼
hair over eyes|遮眼发
sidelocks|鬓发
ahoge|呆毛

blue eyes|蓝瞳|蓝眼|蓝色眼睛
red eyes|红瞳|红眼|红色眼睛
green eyes|绿瞳|绿眼|碧眼
yellow eyes|金瞳|黄瞳|金眼|golden eyes
purple eyes|紫瞳|紫眼|violet eyes
pink eyes|粉瞳|粉眼
brown eyes|棕瞳|棕眼|褐瞳
grey eyes|灰瞳|灰眼|gray eyes
black eyes|黑瞳|黑眼
aqua eyes|水蓝瞳|青瞳
orange eyes|橙瞳|橙眼
white eyes|白瞳
silver eyes|银瞳|银眼
heterochromia|异色瞳|双色瞳
multicolored eyes|多色瞳
gradient eyes|渐变瞳

glowing eyes|发光眼|发光瞳
sparkling eyes|闪亮眼睛|星星眼
star-shaped pupils|星形瞳|星瞳
heart-shaped pupils|爱心瞳|心形瞳
slit pupils|竖瞳
empty eyes|空洞眼神
long eyelashes|长睫毛
tsurime|吊梢眼|上挑眼
tareme|下垂眼`,
  pose: `
1girl|一个女孩|一名女性|单女|女孩
1boy|一个男孩|一名男性|单男|男孩
2girls|两个女孩|双女
2boys|两个男孩|双男
multiple girls|多名女性|多个女孩
multiple boys|多名男性|多个男孩
group|群像|多人
no humans|无人|无人物

smile|微笑|笑
gentle smile|浅笑|温柔微笑
grin|咧嘴笑
laughing|大笑
smirk|坏笑|得意笑
blush|脸红|害羞
embarrassed|尴尬
excited|兴奋
happy|开心|快乐
playful|俏皮

expressionless|面无表情|无表情
serious|严肃|认真
angry|生气|愤怒
pout|嘟嘴
frown|皱眉
sad|悲伤|难过
crying|哭泣
tears|泪水|眼泪
surprised|惊讶|吃惊
scared|害怕
confused|困惑
sleepy|困倦

looking at viewer|看向观者|看镜头|直视镜头|看向镜头
looking away|移开视线|看向别处
looking back|回眸|回头
looking to the side|侧目|看向侧面
looking up|抬头看|向上看
looking down|低头看|向下看
looking at another|对视|互相看
closed eyes|闭眼
one eye closed|眨眼|单眼闭合|wink
half-closed eyes|半闭眼|眯眼
wide-eyed|睁大眼睛
open mouth|张嘴
closed mouth|闭嘴
parted lips|微张嘴

standing|站立|站姿
sitting|坐着|坐姿
kneeling|跪姿|跪坐
squatting|蹲姿|蹲下
lying|躺着|躺姿
on back|仰卧
on side|侧卧
on stomach|俯卧
leaning forward|身体前倾
leaning back|身体后仰
crossed legs|翘腿|交叉腿
head tilt|歪头
facing viewer|面向观者

walking|行走|走路
running|奔跑|跑步
jumping|跳跃
dancing|跳舞
flying|飞行
floating|漂浮
falling|坠落
dynamic pose|动态姿势|动感姿势
battle stance|战斗姿势
reading|阅读|看书
eating|吃东西
sleeping|睡觉

arms up|举起双手|双臂上举
arm up|单手举起
crossed arms|抱臂
arms behind back|双手背后
hand on hip|叉腰
hand on own cheek|托腮|手贴脸颊
hand in hair|撩发
reaching out|伸手
waving|挥手
v|剪刀手|胜利手势|peace sign
finger to mouth|手指抵唇
holding hands|牵手
hug|拥抱|拥抱姿势
holding flower|手持花朵`,
  outfit: `
maid|女仆|女仆装|女佣|maid outfit
maid apron|女仆围裙
maid headdress|女仆头饰|女仆发箍
school uniform|校服|学生制服
sailor collar|水手领
serafuku|水手服|水手校服
military uniform|军装|军服
waitress|女服务生
nurse|护士
idol|偶像
witch|魔女|女巫
armor|盔甲|铠甲

dress|连衣裙|长裙
white dress|白裙|白色连衣裙
black dress|黑裙|黑色连衣裙
sundress|夏日吊带裙
wedding dress|婚纱
evening gown|晚礼服
frilled dress|荷叶边裙
lolita fashion|洛丽塔服饰|洛丽塔
gothic fashion|哥特服饰
gothic lolita|哥特洛丽塔
kimono|和服
yukata|浴衣
hakama|袴
miko|巫女
chinese clothes|中式服饰
hanfu|汉服
china dress|旗袍|qipao|cheongsam

shirt|衬衫
white shirt|白衬衫
blouse|女式衬衫
t-shirt|T恤
sweater|毛衣
turtleneck|高领衫
hoodie|连帽衫|卫衣
cardigan|开衫
jacket|夹克
coat|外套|大衣
trench coat|风衣
cape|披风|斗篷
suit|西装
vest|马甲
long sleeves|长袖
short sleeves|短袖
puffy sleeves|泡泡袖

skirt|裙子|半身裙
pleated skirt|百褶裙
long skirt|长款半身裙
pants|长裤|裤子
jeans|牛仔裤
shorts|短裤
socks|袜子
knee socks|及膝袜
thighhighs|过膝袜|长筒袜
pantyhose|连裤袜
boots|靴子
high heels|高跟鞋
sneakers|运动鞋
loafers|乐福鞋

hair ornament|发饰
hair ribbon|发带|发丝带
hairclip|发夹|hair clip
hair flower|发花|头花
hair bow|蝴蝶结发饰
headband|发箍
hat|帽子
beret|贝雷帽
straw hat|草帽
witch hat|魔女帽
crown|王冠|皇冠
cat ears|猫耳|nekomimi
rabbit ears|兔耳
fox ears|狐耳

glasses|眼镜
sunglasses|墨镜|太阳镜
earrings|耳环
necklace|项链
choker|颈环|颈圈
ribbon|丝带
bow|蝴蝶结
necktie|领带
bowtie|领结|bow tie
scarf|围巾
gloves|手套
bag|包
umbrella|雨伞|伞

lace|蕾丝
layered lace|多层蕾丝
frills|荷叶边
velvet|天鹅绒
silk|丝绸
satin|缎面
ornate embroidery|华丽刺绣|刺绣
rose ornament|玫瑰装饰`,
  scene: `
outdoors|户外|室外
sky|天空
blue sky|蓝天
clear sky|晴空
clouds|云朵|云
cloudy sky|多云天空|阴天
glowing clouds|发光云霞
sun|太阳
moon|月亮
full moon|满月
crescent moon|新月
starry sky|星空|星夜
shooting star|流星
milky way|银河
space|宇宙|太空

day|白天
morning|清晨|早晨
sunrise|日出
sunset|日落|夕阳
twilight|暮色|黄昏|dusk
night|夜晚|夜
rain|下雨|雨天
snow|雪|积雪
snowing|下雪|飘雪
fog|雾|迷雾
haze|薄雾|雾霭
wind|风|起风
rainbow|彩虹
lightning|闪电

forest|森林|树林
tree|树|树木
nature|自然
mountain|山|山脉
grass|草地
field|田野
flower field|花海|花田
garden|花园|庭院
flowers|花朵|花|flower
cherry blossoms|樱花|樱花树|sakura
rose|玫瑰
autumn leaves|秋叶|红叶
petals|花瓣
bamboo forest|竹林

ocean|海洋|大海|sea
beach|海滩|沙滩
waves|海浪
lake|湖泊|湖
river|河流|河
water|水面|水
waterfall|瀑布
underwater|水下|水中

city|城市
cityscape|城市景观|城市全景
night city|城市夜景|夜景
street|街道
rainy street|雨中街道
alley|小巷
rooftop|屋顶|天台
bridge|桥梁|桥
train station|车站|火车站
shrine|神社
torii|鸟居
castle|城堡
ruins|废墟|遗迹
fireworks|烟花|烟火

indoors|室内
bedroom|卧室
living room|客厅
classroom|教室
library|图书馆
cafe|咖啡馆
window|窗户
curtains|窗帘
chair|椅子
desk|书桌

simple background|简单背景|纯色背景
white background|白色背景|白底
black background|黑色背景|黑底
grey background|灰色背景|灰底|gray background
blue background|蓝色背景|蓝底
pink background|粉色背景|粉底背景
gradient background|渐变背景
transparent background|透明背景
floral background|花卉背景`,
  effect: `
masterpiece|杰作|大师之作
best quality|最佳质量|最高质量|最佳画质
amazing quality|惊艳画质|惊艳质量
very aesthetic|极具美感|极美
absurdres|超高分辨率|超高画质
incredibly absurdres|极高分辨率|incrediblyabsurdres
highres|高分辨率|高清
high quality|高质量|高画质
great quality|优秀画质
aesthetic|美感|唯美
detailed|细致
highly detailed|丰富细节|精细细节
extremely detailed|极致细节|超精细
fine details|细节刻画
sharp focus|清晰对焦
no text|无文字|无字

lowres|低分辨率|低清
bad quality|差画质
worst quality|最差质量|最差画质
low quality|低质量|低画质
normal quality|普通质量
very displeasing|极不美观
displeasing|不美观
blurry|模糊|blur
jpeg artifacts|压缩噪点|JPEG伪影
noise|噪点|噪声
pixelated|像素化
overexposure|过曝
underexposure|欠曝

bad anatomy|人体错误|结构错误|身体结构错误
bad hands|手部错误|坏手
bad proportions|比例失调
poorly drawn face|面部崩坏|崩脸
extra fingers|多指|多余手指
missing fingers|缺指|缺少手指
fused fingers|手指粘连
extra limbs|多余肢体
missing limbs|缺失肢体
deformed|变形
duplicate|重复

text|文字
watermark|水印
signature|签名
artist name|画师名
username|用户名
logo|标志
copyright name|版权名
english text|英文文字
japanese text|日文文字

monochrome|单色|黑白
greyscale|灰度|grayscale
sepia|棕褐色|怀旧棕
film grain|胶片颗粒
halftone|半调网点
screentones|漫画网点|网点|screentone
speed lines|速度线
emphasis lines|强调线
motion lines|动作线
sparkles|闪光|闪闪发光
floral border|花卉边框
white border|白色边框
black border|黑色边框

comic|连环漫画
4koma|四格漫画|四格
multiple panels|多格漫画|多格分镜
speech bubble|对话气泡|对白框
thought bubble|内心气泡
sound effects|拟声词|音效字
onomatopoeia|象声词
borderless|无边框`
}

export const LEXICON = []
const normalize = word => word.trim().toLowerCase().replace(/[_\s]+/g, ' ')
const byWord = new Map()
const families = new Map()
const search = []

for (const [cat, text] of Object.entries(categories)) {
  for (const block of text.trim().split('\n\n')) {
    const family = []
    for (const row of block.split('\n')) {
      const [en, zh, ...aliases] = row.split('|')
      const entry = { en, zh, cat }
      if (aliases.length) entry.aliases = aliases
      family.push(entry)
      families.set(entry, family)
      LEXICON.push(entry)
      const keys = [en, zh, ...aliases].map(normalize)
      for (const key of keys) byWord.set(key, entry)
      search.push({ entry, keys })
    }
  }
}

export function lookup(tag) {
  return byWord.get(normalize(tag))
}

export function suggest(query, limit = 10) {
  const q = normalize(query)
  if (!q) return []
  const exact = byWord.get(q)
  const matches = exact ? [exact] : []
  const partial = []
  for (const { entry, keys } of search) {
    if (matches.length >= limit) break
    if (entry === exact) continue
    if (keys.some(key => key.startsWith(q))) matches.push(entry)
    else if (partial.length < limit && keys.some(key => key.includes(q))) partial.push(entry)
  }
  return matches.concat(partial).slice(0, limit)
}

export function related(tag, limit = 6) {
  const current = lookup(tag)
  if (!current) return []
  return families.get(current).filter(entry => entry !== current).slice(0, limit)
}
