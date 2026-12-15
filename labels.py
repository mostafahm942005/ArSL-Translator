"""Published AASL class names and their written forms."""
LABELS = dict(zip(
    "Alef Beh Teh Theh Jeem Hah Khah Dal Thal Reh Zain Seen Sheen Sad Dad Tah Zah Ain Ghain Feh Qaf Kaf Lam Meem Noon Heh Waw Yeh Teh_Marbuta Al Laa".split(),
    [*'ابتثجحخدذرزسشصضطظعغفقكلمنهوي', 'ة', 'ال', 'لا'],
    strict=True,
))
def folder_key(name):
    return ''.join(c for c in name.casefold().strip() if c.isalpha())
BY_FOLDER = {folder_key(k): v for k, v in LABELS.items()}
BY_FOLDER.update({v: v for v in LABELS.values()})
