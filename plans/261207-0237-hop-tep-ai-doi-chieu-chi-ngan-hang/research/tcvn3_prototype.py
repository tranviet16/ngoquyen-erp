# TCVN3 (ABC) -> Unicode map for .Vn fonts (lowercase in .VnTime; uppercase letters in .VnTimeH share codes)
TCVN3 = "¸µ¶·¹¨¾»¼½Æ©ÊÇÈÉË®ÐÌÎÏÑªÕÒÓÔÖÝ×ØÜÞãßáâä«èåæçé¬íêëìîóïñòô­øõö÷ùýúûüþ¡¢§£¤¥¦"
UNI   = "áàảãạăắằẳẵặâấầẩẫậđéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵĂÂĐÊÔƠƯ"
M = dict(zip(TCVN3, UNI))
def conv(s):
    return "".join(M.get(c, c) for c in s) if isinstance(s, str) else s
