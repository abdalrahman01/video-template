#!/usr/bin/env python3
"""quran_lookup.py — Verified local Quran reference lookup tool.

Usage:
  python3 tools/quran_lookup.py <surah> <ayah-or-range> [--json]
  python3 tools/quran_lookup.py <surah>:<ayah-or-range> [--json]

Examples:
  python3 tools/quran_lookup.py 1 1-7
  python3 tools/quran_lookup.py 3 179
  python3 tools/quran_lookup.py 1:1-7 --json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

REVIEW_NOTICE = "تنبيه: تخضع الآيات القرآنية والأحاديث لمراجعة بشرية إلزامية قبل النشر."
ARABIC_INDIC_DIGITS = str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩")
DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "quran" / "surahs_sample.json"


def to_arabic_digits(value: int) -> str:
    return str(value).translate(ARABIC_INDIC_DIGITS)


def parse_reference(args: list[str]) -> tuple[int, int, int]:
    """Parse either ['1', '1-7'], ['3', '179'], or ['1:1-7'] into (surah, start, end)."""
    if len(args) == 1 and ":" in args[0]:
        surah_part, ayah_part = args[0].split(":", 1)
    elif len(args) == 2:
        surah_part, ayah_part = args[0], args[1]
    else:
        raise ValueError(
            "صيغة الاستعلام غير صالحة. استخدم: python3 tools/quran_lookup.py <السورة> <الآية أو النطاق> "
            "(مثل: 1 1-7 أو 3 179 أو 1:1-7)."
        )

    try:
        surah_num = int(surah_part.strip())
    except ValueError as exc:
        raise ValueError(f"رقم السورة غير صالح: «{surah_part}».") from exc

    if surah_num < 1 or surah_num > 114:
        raise ValueError(f"رقم السورة ({surah_num}) يجب أن يكون بين 1 و 114.")

    ayah_spec = ayah_part.strip()
    if "-" in ayah_spec:
        parts = ayah_spec.split("-", 1)
        try:
            start = int(parts[0].strip())
            end = int(parts[1].strip())
        except ValueError as exc:
            raise ValueError(f"نطاق الآيات غير صالح: «{ayah_spec}».") from exc
    else:
        try:
            start = int(ayah_spec)
            end = start
        except ValueError as exc:
            raise ValueError(f"رقم الآية غير صالح: «{ayah_spec}».") from exc

    if start < 1 or end < 1:
        raise ValueError("أرقام الآيات يجب أن تكون أعداداً صحيحة موجبة.")
    if end < start:
        raise ValueError(f"نهاية النطاق ({end}) أصغر من بدايته ({start}).")

    return surah_num, start, end


def load_quran_data(path: Path = DATA_PATH) -> dict[str, Any]:
    if not path.is_file():
        raise FileNotFoundError(
            f"تعذّر العثور على ملف المرجع المحلي للقرآن الكريم: {path}"
        )
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def lookup_ayahs(surah_num: int, start: int, end: int, data: dict[str, Any]) -> dict[str, Any]:
    surahs = data.get("surahs", {})
    surah_entry = surahs.get(str(surah_num))
    if not surah_entry:
        available = ", ".join(
            f"{k} ({v.get('name', '')})" for k, v in sorted(surahs.items(), key=lambda kv: int(kv[0]))
        )
        raise LookupError(
            f"السورة رقم {surah_num} غير متوفرة في المرجع المحلي حالياً. "
            f"السور المتاحة: {available}. "
            "يُمنع توليد الآيات من الذاكرة؛ أضفها من مصدر مصحف موثوق أولاً."
        )

    surah_name: str = surah_entry["name"]
    ayahs_map: dict[str, str] = surah_entry.get("ayahs", {})
    missing: list[int] = []
    found_ayahs: list[dict[str, Any]] = []

    for ayah_num in range(start, end + 1):
        text = ayahs_map.get(str(ayah_num))
        if text is None:
            missing.append(ayah_num)
        else:
            found_ayahs.append({"number": ayah_num, "text": text})

    if missing:
        available_ayahs = ", ".join(
            str(n) for n in sorted(int(k) for k in ayahs_map.keys())
        )
        missing_str = ", ".join(str(n) for n in missing)
        raise LookupError(
            f"الآية/الآيات ({missing_str}) من سورة {surah_name} غير متوفرة في المرجع المحلي. "
            f"الآيات المتاحة لهذه السورة: [{available_ayahs}]. "
            "يُمنع كتابة الآيات من الذاكرة؛ أضفها من مصدر مصحف موثوق أولاً."
        )

    if len(found_ayahs) == 1:
        ayah = found_ayahs[0]
        formatted = f"﴿{ayah['text']}﴾"
        reference = f"({to_arabic_digits(ayah['number'])}) سورة {surah_name}"
        range_label = f"{surah_num}:{start}"
    else:
        joined = " ".join(
            f"{entry['text']} ({to_arabic_digits(entry['number'])})"
            for entry in found_ayahs
        )
        formatted = f"﴿{joined}﴾"
        reference = (
            f"({to_arabic_digits(start)}–{to_arabic_digits(end)}) سورة {surah_name}"
        )
        range_label = f"{surah_num}:{start}-{end}"

    return {
        "surah": surah_num,
        "surahName": surah_name,
        "startAyah": start,
        "endAyah": end,
        "key": range_label,
        "ayahs": found_ayahs,
        "formatted": formatted,
        "reference": reference,
        "requiresHumanReview": True,
        "reviewNotice": REVIEW_NOTICE,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="جلب الآيات القرآنية المضبوطة من المرجع المحلي الموثق."
    )
    parser.add_argument(
        "ref",
        nargs="+",
        help="رقم السورة والآية أو النطاق (مثل: 1 1-7 أو 3 179 أو 1:1-7)",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="إخراج النتيجة بصيغة JSON منظّمة",
    )
    parsed = parser.parse_args(argv)

    try:
        surah_num, start, end = parse_reference(parsed.ref)
        data = load_quran_data()
        result = lookup_ayahs(surah_num, start, end, data)
    except (ValueError, FileNotFoundError, LookupError) as err:
        print(f"خطأ: {err}", file=sys.stderr)
        return 1

    if parsed.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(result["formatted"])
        print(result["reference"])
        print(result["reviewNotice"])

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
