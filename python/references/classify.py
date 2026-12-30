import json, re, sys, os
from collections import defaultdict, Counter

# 用法：python3 classify.py [input_raw.json] [output_grouped.json]
# 默认：脚本同级 state/raw.json -> state/grouped.json（不存在则退回到 /tmp）
HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.path.join(HERE, "..", "state")
def _default(p):
    return p if os.path.exists(p) else "/tmp/" + os.path.basename(p)
IN = sys.argv[1] if len(sys.argv) > 1 else _default(os.path.join(STATE, "raw.json"))
OUT = sys.argv[2] if len(sys.argv) > 2 else _default(os.path.join(STATE, "grouped.json"))

data = json.load(open(IN, encoding="utf-8"))
songs = data["songs"]

# ---------- 语种判定（仅作小标签，不再作为分组维度）----------
def has_hangul(s): return re.search(r'[\uac00-\ud7a3]', s)
def has_kana(s):   return re.search(r'[\u3040-\u30ff]', s)
def has_hanzi(s):  return re.search(r'[\u4e00-\u9fff]', s)

LANG_FORCE_KR = {'BLACKPINK','BIGBANG','EXO','iKON','G-DRAGON','BTS','TWICE','Red Velvet',
    '(G)I-DLE','Stray Kids','ITZY','AESPA','SEVENTEEN','NCT','TXT','ENHYPEN','ATEEZ','WINNER',
    'Wanna One','EXID','MAMAMOO','Oh My Girl','NUEST','THE BOYZ','TREASURE','LE SSERAFIM',
    'NewJeans','IVE','NiziU','JO1','2NE1','Super Junior','SHINee','f(x)','T-ara','CNBLUE','FTIsland'}
LANG_FORCE_JP = {'RADWIMPS','YOASOBI','LiSA','Aimer','米津玄师','中岛美嘉','蓝井エイル','Kalafina',
    '菅田将晖','星野源','宇多田ヒカル','椎名林檎','乃木坂46','King Gnu','Official髭男dism','あいみょん',
    'Eve','BUMP OF CHICKEN','Mr.Children','西野カナ','倖田來未','浜崎あゆみ','生物股长','スピッツ',
    'Reol','DECO*27','Hachi','流星P','supercell','Wowaka'}
LANG_FORCE_HUA = {'GALA','Dance Flow'}

def detect_lang(artists):
    for a in artists:
        if has_hangul(a) or has_kana(a): return '日韩'
        if a in LANG_FORCE_KR or a in LANG_FORCE_JP: return '日韩'
        if a in LANG_FORCE_HUA: return '华语'
    for a in artists:
        if has_hanzi(a): return '华语'
    return '欧美'

# ---------- 歌手 -> 曲风 词典（非“流行”的明确风格，跨语种）----------
ARTIST_STYLE = {}
def add(style, *names):
    for n in names: ARTIST_STYLE[n] = style

add('摇滚', '逃跑计划','声音玩具','草东没有派对','回春丹','棱镜乐队','棱镜','万能青年旅店','痛仰',
    '新裤子','反光镜乐队','反光镜','刺猬乐队','刺猬','旅行团','惘闻','海龟先生','盘尼西林',
    '夏日入侵企划','霓虹花园','达达乐队','达达','假假條','Chinese Football','递减','动物园钉子户',
    '参差不齐','老王乐队','后海大鲨鱼','重塑雕像的权利','靴腿','不熟的朋友','霓虹','鹿先森乐队','鹿先森',
    '五月天','许巍','华晨宇','梁博','歌之初乐队','岛屿心情','声音碎片乐队','声音碎片','银河快递','落日飞车',
    '超级市场','新学校合唱团','GALA','Mother Mother',
    'Coldplay','Imagine Dragons','OneRepublic','Maroon 5','Michael Learns To Rock',
    'Queen','The Beatles','Linkin Park','One Direction','Green Day','Guns N Roses','BON JOVI',
    'U2','The Rolling Stones','AC/DC','Nirvana','Red Hot Chili Peppers','Foo Fighters','Arctic Monkeys',
    'The Killers','Fall Out Boy','Panic! At The Disco','Twenty One Pilots','The 1975','Incubus',
    "L'Arc~en~Ciel",'X Japan','BUCK-TICK','GLAY','彩虹乐队','Dir En Grey',"B'z",'SPITZ')

add('民谣', '徐秉龙','沈以诚','房东的猫','陈鸿宇','赵雷','宋冬野','李志','马頔','陈粒','程璧',
    '好妹妹乐队','好妹妹','陈婧霏','张玮玮','万晓利','钟立风','丢火车乐队','丢火车','花粥',
    '邵帅','解忧邵帅','廖俊涛','隔壁老樊','柏松','孙盛希','等什么君',
    '毛不易','李健','枯木逢春','徐泽（要不要买菜）','陈绮贞','蔡健雅','张悬','魏如萱','莫西子诗',
    '阿肆','刘瑞琦','曾雪雅','小娟','老狼','朴树',
    'Ed Sheeran','Simon & Garfunkel','Jack Johnson','Jason Mraz','The Civil Wars','Tamas Wells',
    'Álvaro Soler','Don Williams','The Lumineers','Vance Joy','Passenger','Cat Stevens',
    'Bob Dylan','José González','Novo Amor','Sufjan Stevens','Iron & Wine','Bon Iver','The Paper Kites',
    'Gregory Alan Isakov','Mumford & Sons','James Taylor','Paul Simon','John Denver','Christopher Cross')

add('说唱', '法老','蛋堡','GAI','Higher Brothers','谢帝','幼稚园杀手','Key.L','C-BLOCK','满舒克',
    'Jony J','Tizzy T','VaVa','那吾克热','艾福杰尼','BRIDGE','功夫胖','连麻Swimming',
    'Eminem','Flo Rida','Wiz Khalifa','G-DRAGON','Drake','Kanye West','Snoop Dogg',
    'Ice Cube','Tupac','The Notorious B.I.G.','Jay-Z','Kendrick Lamar','Nicki Minaj','Cardi B',
    'Post Malone','Travis Scott','Lil Nas X','Machine Gun Kelly','Logic','G-Eazy','A$AP Rocky')

add('电子', 'The Chainsmokers','Avicii','Deadmau5','Alan Walker','Marshmello','Calvin Harris',
    'Flume','Owl City','Kygo','DJ Snake','Martin Garrix',
    '徐梦圆','王绎龙','DJ 阿智','侯磊','尚雯婕','李斯丹妮','MiFaSho','音阙诗听',
    'David Guetta','Skrillex','Zedd','Tiësto','Alesso','R3HAB','Lost Frequencies','Galantis',
    'ODESZA','Madeon','Porter Robinson','Daft Punk')

add('R&B', '方大同','陶喆','杜星萤','袁娅维','常石磊','胡彦斌','黄宣','王力宏','余佳运',
    '周笔畅','riria','单依纯','杨丞琳','黄小琥',
    'Bruno Mars','Justin Bieber','Charlie Puth','The Weeknd','Alicia Keys','John Legend','Usher',
    'Chris Brown','Ne-Yo','Miguel','Frank Ocean','SZA','Daniel Caesar','Khalid','H.E.R.',
    'Michael Jackson','Stevie Wonder','Marvin Gaye','Earth Wind & Fire','Cody Fry','Tinashe')

add('古风·国风', '河图','银临','双笙','不才','HITA','阿杰','音频怪物','董真','李常超',
    '等什么君','伦桑','音阙诗听','司南','匀子','RaJor','tacke竹桑','排骨教主','萧忆情','以冬',
    '黄诗扶','戴荃','李玉刚','霍尊','张晓涵','Akie秋绘','流浪的蛙蛙','绯村柯北','紫红色')

add('爵士', '小野丽莎','王若琳','知晓','Hadise','Harry Connick Jr.','Michael Bublé','Norah Jones',
    'Diana Krall','Frank Sinatra','Ella Fitzgerald','Louis Armstrong','Chet Baker')

add('轻音乐·纯音乐', '赵海洋','李闰珉','Yiruma','坂本龙一','久石让','宗次郎','班得瑞','Kevin Kern',
    'Secret Garden','Bandari','George Winston','Brian Crain','Teresa Wong','朱云雁','罗熙杰',
    '猪闪','块然','仕宗')

# ---------- “流行”组内部的曲风细分词典 ----------
# 流行·动感（舞曲 / 节奏流行）
POP_DANCE_ARTISTS = {'Shakira','P!nk','Avril Lavigne','Katy Perry','Dua Lipa','Lady Gaga',
    '蔡依林','萧敬腾','鹿晗','蔡徐坤','张艺兴','王一博','李宇春','大张伟','温岚','谢娜','王蓉',
    '凤凰传奇','筷子兄弟','花儿乐队','萧亚轩','郑秀文','张惠妹','李玟','孙燕姿','Ariana Grande',
    'Britney Spears','Jessie J','Meghan Trainor','Fergie','Ciara','Jason Derulo','Pitbull',
    'Usher','will.i.am','Calvin Harris','David Guetta'}
# 流行·独立（独立流行）
POP_INDIE_ARTISTS = {'夏日入侵企画','帆布小镇','海底时光机','脆莓(Brickleberry)','麻园诗人','黑屋乐队',
    '康姆士','蛙池','椅子乐团','柏林护士','Deca Joins','橘子海','告五人','棱镜','霓虹花园',
    'A公馆','桃德李Todd Li','陈壹千','陈默之','颜人中','化石派','柏林乐团'}
# 流行·经典（经典老歌 / 华语黄金年代 / 欧美 evergreen）
POP_CLASSIC_ARTISTS = {'邓丽君','张学友','刘德华','周华健','迈克尔·杰克逊','猫王','披头士','Backstreet Boys',
    'Take That','西城男孩','卡朋特','凤飞飞','费玉清','蔡琴','童安格','姜育恒','伍佰','动力火车',
    '王菲','莫文蔚','林志炫','林忆莲','李宗盛','罗大佑','陈淑桦','高胜美','韩宝仪','卓依婷','杨钰莹',
    '毛宁','孙楠','那英','田震','满文军','刀郎','庞龙','BEE GEES','ABBA','Wham!','George Michael',
    'Madonna','Whitney Houston','Celine Dion','Mariah Carey','Eagles','Elton John','Rod Stewart',
    'Andy Williams','Engelbert Humperdinck','Julio Iglesias','Roxette','a-ha','The Cranberries',
    '金喜善','李娜','千百惠','高胜美','孟庭苇','陈慧娴','关淑怡','周慧敏','黎明','郭富城','张学友'}

# ---------- 标题关键词 -> 曲风（OST 优先）----------
TITLE_STYLE = [
    (r'影视|主题曲|插曲|片头|片尾|ost|原声|动画|动漫|游戏|配乐|预告|片花', '影视·游戏原声'),
    (r'说唱|饶舌|\brap\b|hiphop|hip-hop', '说唱'),
    (r'摇滚|rock|乐队', '摇滚'),
    (r'民谣|folk', '民谣'),
    (r'电音|edm|remix|\bdj\b|舞曲|电子', '电子'),
    (r'\br&b\b|rnb', 'R&B'),
    (r'爵士|jazz', '爵士'),
    (r'古风|国风|戏腔|戏曲|江湖|剑三|长安|谪仙|琵琶行', '古风·国风'),
    (r'纯音乐|instrumental|伴奏|钢琴|小提琴|大提琴|吉他纯|间奏|八音盒', '轻音乐·纯音乐'),
]

POP_DANCE_KW = r'舞|跳|party|dance|动感|节奏|摇摆|蹦|嗨|热舞|disco|funk|节拍'
POP_BALLED_KW = r'情|爱|想|念|恋|伤|哭|心|温柔|遗憾|孤单|等你|陪|拥抱|想念|喜欢|爱恋|爱过|注定|唯一|专属|告白|求婚|婚礼'

def pop_substyle(song):
    name = song['name'].lower()
    for a in song['artists']:
        if a in POP_CLASSIC_ARTISTS: return '流行·经典'
    for a in song['artists']:
        if a in POP_INDIE_ARTISTS: return '流行·独立'
    for a in song['artists']:
        if a in POP_DANCE_ARTISTS: return '流行·动感'
    if re.search(POP_DANCE_KW, name): return '流行·动感'
    # 默认兜底：流行中绝大多数是抒情慢歌，故 流行·抒情 作为默认
    return '流行·抒情'

def style_of(song):
    name = song['name'].lower()
    for pat, st in TITLE_STYLE:
        if re.search(pat, name):
            return st
    for a in song['artists']:
        if a in ARTIST_STYLE:
            return ARTIST_STYLE[a]
    return pop_substyle(song)

# ---------- 执行：扁平一级分组 ----------
groups = defaultdict(list)
for sid, s in songs.items():
    lang = detect_lang(s['artists'])
    st = style_of(s)
    if lang == '日韩':
        key = '日韩'   # 日韩保持独立一级组（不创造二级）
    else:
        key = st       # 直接以曲风作为唯一一级标题
    s2 = dict(s)
    s2['lang'] = lang
    groups[key].append(s2)

for cat in groups:
    groups[cat].sort(key=lambda x: (','.join(x['artists']), x['name']))

STYLE_ORDER = ['流行·抒情','流行·动感','流行·独立','流行·经典','摇滚','民谣','R&B','电子',
               '古风·国风','轻音乐·纯音乐','说唱','影视·游戏原声','日韩']
cats = sorted(groups.keys(), key=lambda k: STYLE_ORDER.index(k) if k in STYLE_ORDER else 99)

print("=== 分类分布（扁平一级 · 流行已细分）===")
for c in cats:
    print(f"    {c}: {len(groups[c])}")

json.dump({c: groups[c] for c in cats}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("\nsaved", OUT)
