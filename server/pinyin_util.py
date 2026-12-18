"""Zero-dependency Chinese Pinyin & fuzzy matching helpers for Asterism Studio.

Uses the GB2312 Level-1 canonical Pinyin-sorted byte-range table (3,755 common
Simplified Chinese characters) plus a curated override map for common anime/tag
Level-2 & Kanji characters. Zero external pip dependencies.
"""

from __future__ import annotations

import bisect
from functools import lru_cache

# GB2312 Level-1 exact syllable start boundaries (first char of each syllable in GBK order)
_GB2312_L1_SYLLABLE_STARTS: list[tuple[str, str]] = [
    ("啊", "a"), ("哎", "ai"), ("安", "an"), ("肮", "ang"), ("凹", "ao"),
    ("八", "ba"), ("白", "bai"), ("班", "ban"), ("邦", "bang"), ("包", "bao"),
    ("卑", "bei"), ("奔", "ben"), ("崩", "beng"), ("逼", "bi"), ("边", "bian"),
    ("标", "biao"), ("憋", "bie"), ("宾", "bin"), ("冰", "bing"), ("拨", "bo"),
    ("不", "bu"),
    ("擦", "ca"), ("猜", "cai"), ("餐", "can"), ("仓", "cang"), ("操", "cao"),
    ("厕", "ce"), ("曾", "ceng"), ("叉", "cha"), ("拆", "chai"), ("搀", "chan"),
    ("昌", "chang"), ("抄", "chao"), ("车", "che"), ("郴", "chen"), ("撑", "cheng"),
    ("吃", "chi"), ("充", "chong"), ("抽", "chou"), ("初", "chu"), ("揣", "chuai"),
    ("川", "chuan"), ("窗", "chuang"), ("吹", "chui"), ("春", "chun"), ("戳", "chuo"),
    ("疵", "ci"), ("聪", "cong"), ("凑", "cou"), ("粗", "cu"), ("蹿", "cuan"),
    ("崔", "cui"), ("村", "cun"), ("搓", "cuo"),
    ("搭", "da"), ("呆", "dai"), ("丹", "dan"), ("当", "dang"), ("刀", "dao"),
    ("得", "de"), ("灯", "deng"), ("低", "di"), ("颠", "dian"), ("刁", "diao"),
    ("爹", "die"), ("丁", "ding"), ("丢", "diu"), ("东", "dong"), ("兜", "dou"),
    ("督", "du"), ("端", "duan"), ("堆", "dui"), ("吨", "dun"), ("多", "duo"),
    ("阿", "e"), ("恩", "en"), ("而", "er"),
    ("发", "fa"), ("帆", "fan"), ("方", "fang"), ("飞", "fei"), ("分", "fen"),
    ("丰", "feng"), ("佛", "fo"), ("否", "fou"), ("夫", "fu"),
    ("噶", "ga"), ("该", "gai"), ("干", "gan"), ("冈", "gang"), ("皋", "gao"),
    ("戈", "ge"), ("给", "gei"), ("根", "gen"), ("更", "geng"), ("工", "gong"),
    ("勾", "gou"), ("估", "gu"), ("瓜", "gua"), ("乖", "guai"), ("关", "guan"),
    ("光", "guang"), ("归", "gui"), ("辊", "gun"), ("郭", "guo"),
    ("哈", "ha"), ("孩", "hai"), ("酣", "han"), ("夯", "hang"), ("蒿", "hao"),
    ("呵", "he"), ("黑", "hei"), ("痕", "hen"), ("亨", "heng"), ("轰", "hong"),
    ("侯", "hou"), ("呼", "hu"), ("花", "hua"), ("怀", "huai"), ("欢", "huan"),
    ("慌", "huang"), ("灰", "hui"), ("昏", "hun"), ("豁", "huo"),
    ("击", "ji"), ("加", "jia"), ("尖", "jian"), ("江", "jiang"), ("交", "jiao"),
    ("阶", "jie"), ("巾", "jin"), ("茎", "jing"), ("炯", "jiong"), ("揪", "jiu"),
    ("拘", "ju"), ("捐", "juan"), ("撅", "jue"), ("军", "jun"),
    ("喀", "ka"), ("开", "kai"), ("刊", "kan"), ("康", "kang"), ("尻", "kao"),
    ("苛", "ke"), ("肯", "ken"), ("坑", "keng"), ("空", "kong"), ("抠", "kou"),
    ("枯", "ku"), ("夸", "kua"), ("块", "kuai"), ("宽", "kuan"), ("筐", "kuang"),
    ("亏", "kui"), ("坤", "kun"), ("扩", "kuo"),
    ("垃", "la"), ("来", "lai"), ("蓝", "lan"), ("狼", "lang"), ("捞", "lao"),
    ("勒", "le"), ("雷", "lei"), ("棱", "leng"), ("厘", "li"), ("俩", "lia"),
    ("连", "lian"), ("良", "liang"), ("撩", "liao"), ("列", "lie"), ("拎", "lin"),
    ("伶", "ling"), ("溜", "liu"), ("龙", "long"), ("娄", "lou"), ("卢", "lu"),
    ("驴", "lv"), ("挛", "luan"), ("掠", "lue"), ("抡", "lun"), ("罗", "luo"),
    ("妈", "ma"), ("埋", "mai"), ("蛮", "man"), ("芒", "mang"), ("猫", "mao"),
    ("么", "me"), ("没", "mei"), ("闷", "men"), ("萌", "meng"), ("眯", "mi"),
    ("棉", "mian"), ("苗", "miao"), ("灭", "mie"), ("民", "min"), ("名", "ming"),
    ("谬", "miu"), ("摸", "mo"), ("谋", "mou"), ("母", "mu"),
    ("拿", "na"), ("乃", "nai"), ("南", "nan"), ("囊", "nang"), ("挠", "nao"),
    ("呢", "ne"), ("内", "nei"), ("嫩", "nen"), ("能", "neng"), ("妮", "ni"),
    ("拈", "nian"), ("娘", "niang"), ("鸟", "niao"), ("捏", "nie"), ("您", "nin"),
    ("宁", "ning"), ("牛", "niu"), ("农", "nong"), ("奴", "nu"), ("女", "nv"),
    ("暖", "nuan"), ("虐", "nue"), ("挪", "nuo"),
    ("哦", "o"), ("欧", "ou"),
    ("趴", "pa"), ("拍", "pai"), ("潘", "pan"), ("乓", "pang"), ("抛", "pao"),
    ("胚", "pei"), ("喷", "pen"), ("烹", "peng"), ("批", "pi"), ("篇", "pian"),
    ("飘", "piao"), ("撇", "pie"), ("拼", "pin"), ("乒", "ping"), ("坡", "po"),
    ("剖", "pou"), ("扑", "pu"),
    ("七", "qi"), ("掐", "qia"), ("千", "qian"), ("枪", "qiang"), ("敲", "qiao"),
    ("切", "qie"), ("亲", "qin"), ("青", "qing"), ("穷", "qiong"), ("丘", "qiu"),
    ("趋", "qu"), ("圈", "quan"), ("缺", "que"), ("裙", "qun"),
    ("然", "ran"), ("瓤", "rang"), ("饶", "rao"), ("惹", "re"), ("人", "ren"),
    ("扔", "reng"), ("日", "ri"), ("戎", "rong"), ("揉", "rou"), ("如", "ru"),
    ("软", "ruan"), ("蕊", "rui"), ("闰", "run"), ("若", "ruo"),
    ("撒", "sa"), ("腮", "sai"), ("三", "san"), ("桑", "sang"), ("搔", "sao"),
    ("色", "se"), ("森", "sen"), ("僧", "seng"), ("杀", "sha"), ("筛", "shai"),
    ("山", "shan"), ("伤", "shang"), ("梢", "shao"), ("奢", "she"), ("申", "shen"),
    ("升", "sheng"), ("尸", "shi"), ("收", "shou"), ("书", "shu"), ("刷", "shua"),
    ("衰", "shuai"), ("拴", "shuan"), ("霜", "shuang"), ("谁", "shui"), ("吮", "shun"),
    ("说", "shuo"), ("丝", "si"), ("松", "song"), ("搜", "sou"), ("苏", "su"),
    ("酸", "suan"), ("虽", "sui"), ("孙", "sun"), ("唆", "suo"),
    ("他", "ta"), ("胎", "tai"), ("坍", "tan"), ("汤", "tang"), ("掏", "tao"),
    ("特", "te"), ("疼", "teng"), ("梯", "ti"), ("天", "tian"), ("挑", "tiao"),
    ("贴", "tie"), ("厅", "ting"), ("通", "tong"), ("偷", "tou"), ("凸", "tu"),
    ("湍", "tuan"), ("推", "tui"), ("吞", "tun"), ("托", "tuo"),
    ("挖", "wa"), ("歪", "wai"), ("弯", "wan"), ("汪", "wang"), ("危", "wei"),
    ("温", "wen"), ("翁", "weng"), ("挝", "wo"), ("乌", "wu"),
    ("夕", "xi"), ("瞎", "xia"), ("仙", "xian"), ("乡", "xiang"), ("削", "xiao"),
    ("些", "xie"), ("心", "xin"), ("星", "xing"), ("凶", "xiong"), ("休", "xiu"),
    ("墟", "xu"), ("宣", "xuan"), ("靴", "xue"), ("熏", "xun"),
    ("压", "ya"), ("咽", "yan"), ("央", "yang"), ("邀", "yao"), ("耶", "ye"),
    ("一", "yi"), ("因", "yin"), ("应", "ying"), ("哟", "yo"), ("拥", "yong"),
    ("优", "you"), ("迂", "yu"), ("冤", "yuan"), ("曰", "yue"), ("晕", "yun"),
    ("匝", "za"), ("栽", "zai"), ("咱", "zan"), ("赃", "zang"), ("遭", "zao"),
    ("则", "ze"), ("贼", "zei"), ("怎", "zen"), ("增", "zeng"), ("扎", "zha"),
    ("摘", "zhai"), ("沾", "zhan"), ("张", "zhang"), ("招", "zhao"), ("遮", "zhe"),
    ("珍", "zhen"), ("争", "zheng"), ("之", "zhi"), ("中", "zhong"), ("州", "zhou"),
    ("朱", "zhu"), ("抓", "zhua"), ("拽", "zhuai"), ("专", "zhuan"), ("装", "zhuang"),
    ("追", "zhui"), ("谆", "zhun"), ("捉", "zhuo"), ("兹", "zi"), ("宗", "zong"),
    ("邹", "zou"), ("租", "zu"), ("钻", "zuan"), ("嘴", "zui"), ("尊", "zun"),
    ("作", "zuo"),
]

# Build sorted numeric GBK boundary list once at import time
_BOUNDARY_CODES: list[int] = []
_BOUNDARY_PYS: list[str] = []
for _ch, _py in _GB2312_L1_SYLLABLE_STARTS:
    _code = int.from_bytes(_ch.encode("gbk"), "big")
    _BOUNDARY_CODES.append(_code)
    _BOUNDARY_PYS.append(_py)

# Ensure strictly sorted in case any char has unexpected order
_PAIRED = sorted(zip(_BOUNDARY_CODES, _BOUNDARY_PYS), key=lambda x: x[0])
_BOUNDARY_CODES = [c for c, _ in _PAIRED]
_BOUNDARY_PYS = [p for _, p in _PAIRED]

# Common Level-2, anime-tag, garment, & Kanji overrides
_EXTRA_PINYIN: dict[str, str] = {
    "褶": "zhe", "裆": "dang", "坂": "ban", "踝": "huai", "髻": "ji",
    "宮": "gong", "魅": "mei", "镯": "zhuo", "姫": "ji", "铛": "dang",
    "咲": "xiao", "铐": "kao", "蝙": "bian", "蝠": "fu", "娅": "ya",
    "绫": "ling", "島": "dao", "愛": "ai", "掰": "bai", "癖": "pi",
    "瀬": "lai", "風": "feng", "痣": "zhi", "骷": "ku", "髅": "lou",
    "鲨": "sha", "莓": "mei", "嘟": "du", "伽": "jia", "無": "wu",
    "黛": "dai", "衩": "cha", "鬓": "bin", "蜷": "quan", "浣": "huan",
    "檐": "yan", "瑠": "liu", "鈴": "ling", "戦": "zhan", "瑜": "yu",
    "蹙": "cu", "薇": "wei", "橄": "gan", "榄": "lan", "麗": "li",
    "剣": "jian", "茜": "qian", "間": "jian", "塚": "zhong", "岡": "gang",
    "屐": "ji", "尴": "gan", "尬": "ga", "榻": "ta", "珀": "po",
    "绛": "jiang", "琪": "qi", "濑": "lai", "戸": "hu", "東": "dong",
    "鶴": "he", "鳥": "niao", "柚": "you", "夢": "meng", "黒": "hei",
    "優": "you", "園": "yuan", "恵": "hui", "笠": "li", "町": "ting",
    "鳍": "qi", "渲": "xuan", "胫": "jing", "咚": "dong", "饪": "ren",
    "眸": "mou", "咧": "lie", "琥": "hu", "鲑": "gui", "匕": "bi",
    "陽": "yang", "氷": "bing", "雛": "chu", "沢": "ze", "響": "xiang",
    "辺": "bian", "銀": "yin", "樹": "shu", "桜": "ying", "雲": "yun",
    "璐": "lu", "馬": "ma", "亜": "ya", "倫": "lun", "連": "lian",
    "倉": "cang", "橘": "ju", "巻": "juan", "歳": "sui", "槌": "chui",
    "亵": "xie", "髋": "kuan", "绯": "fei", "漩": "xuan", "瘀": "yu",
    "冥": "ming", "铠": "kai", "睑": "jian", "啜": "chuo", "鼬": "you",
    "咪": "mi", "嬉": "xi", "斓": "lan", "瑙": "nao", "钴": "gu",
    "瞳": "tong", "曦": "xi", "晞": "xi", "翎": "ling", "穹": "qiong",
    "喵": "miao", "飒": "sa", "镰": "lian", "蕾": "lei", "萝": "luo",
    "莉": "li", "辫": "bian", "钗": "chai", "簪": "zan", "缎": "duan",
    "绸": "chou", "绒": "rong", "纱": "sha", "铠": "kai", "盔": "kui",
    "鞘": "qiao", "杖": "zhang", "伞": "san", "扇": "shan", "笛": "di",
    "筝": "zheng", "琴": "qin", "琵": "pi", "琶": "pa", "箫": "xiao",
    "筝": "zheng", "猫": "mao", "狐": "hu", "狼": "lang", "兔": "tu",
    "鹿": "lu", "蝶": "die", "萤": "ying", "霓": "ni", "虹": "hong",
    "雾": "wu", "霭": "ai", "霜": "shuang", "雪": "xue", "枫": "feng",
    "樱": "ying", "莲": "lian", "荷": "he", "菊": "ju", "梅": "mei",
    "竹": "zhu", "松": "song", "柏": "bai", "藤": "teng", "蔓": "man",
    "曜": "yao", "瑾": "jin", "璃": "li", "琉": "liu", "翡": "fei",
    "翠": "cui", "碧": "bi", "绯": "fei", "绛": "jiang", "黛": "dai",
    "靛": "dian", "褐": "he", "杏": "xing", "栗": "li", "驼": "tuo",
    "呆": "dai", "傲": "ao", "娇": "jiao", "萌": "meng", "御": "yu",
    "魅": "mei", "惑": "huo", "慵": "yong", "懒": "lan", "倦": "juan",
    "怯": "qie", "羞": "xiu", "恬": "tian", "凛": "lin", "冽": "lie",
    # Common polyphone fixes for tag semantics
    "发": "fa", "长": "chang", "重": "zhong", "露": "lu", "藏": "cang",
    "乐": "yue", "调": "diao", "着": "zhuo", "角": "jiao", "晕": "yun",
}


@lru_cache(maxsize=8192)
def char_to_pinyin(ch: str) -> str:
    """Convert a single CJK character to lowercase Pinyin syllable (empty if unknown)."""
    if ch in _EXTRA_PINYIN:
        return _EXTRA_PINYIN[ch]
    if not ("\u4e00" <= ch <= "\u9fff"):
        return ""
    try:
        raw = ch.encode("gbk")
    except UnicodeEncodeError:
        return ""
    if len(raw) != 2:
        return ""
    code = int.from_bytes(raw, "big")
    if code < 0xB0A1 or code > 0xD7F9:
        return ""
    idx = bisect.bisect_right(_BOUNDARY_CODES, code) - 1
    if 0 <= idx < len(_BOUNDARY_PYS):
        return _BOUNDARY_PYS[idx]
    return ""


def text_to_pinyin(text: str) -> tuple[str, str]:
    """Return `(full_pinyin, initials)` for all CJK characters in `text`."""
    if not text:
        return "", ""
    full_parts: list[str] = []
    init_parts: list[str] = []
    for ch in text:
        if "\u4e00" <= ch <= "\u9fff":
            py = char_to_pinyin(ch)
            if py:
                full_parts.append(py)
                init_parts.append(py[0])
        elif "a" <= ch.lower() <= "z" or "0" <= ch <= "9":
            low = ch.lower()
            full_parts.append(low)
    return "".join(full_parts), "".join(init_parts)


def is_subsequence(needle: str, haystack: str) -> bool:
    """Return True if all characters of `needle` appear in `haystack` in order."""
    if not needle:
        return True
    if len(needle) > len(haystack):
        return False
    it = iter(haystack)
    return all(ch in it for ch in needle)
