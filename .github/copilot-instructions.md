# إرشادات تأليف محتوى الفيديو لـ GitHub Copilot (`video-template`)

هذا الملف هو المرجع الإلزامي لـ GitHub Copilot وأي مساعد ذكي عند إنشاء أو تعديل ملفات محتوى الفيديو (`content/<clip>.json`) داخل مستودع **قالب شام الريادة (`video-template`)**.

---

## 1. مصدر الحقيقة الوحيد وبنية الملف

- ملف `content/<clip>.json` هو **مصدر الحقيقة الوحيد** لكل فيديو؛ المحرر الحي والتصدير يقرآن منه مباشرة.
- **ابدأ دائماً كل ملف محتوى** بحقل `$schema` لتفعيل الإكمال التلقائي والتحقق الفوري في المحرر:
  ```json
  {
    "$schema": "../schema/content.schema.json",
    "version": 1,
    "meta": {
      "title": "عنوان الفيديو",
      "theme": "sham-riyada",
      "fps": 30,
      "duration": 20,
      "aspectRatio": "9:16"
    },
    "brand": {
      "cardTitle": "العنوان الرئيسي للبطاقة",
      "cardSubtitle": "العنوان الفرعي"
    },
    "media": {},
    "scenes": []
  }
  ```
- جميع المعرّفات (`id` في المشاهد والعناصر) اختيارية لكن يُنصح بأن تكون ثابتة وفريدة وتطابق `/^[a-zA-Z0-9_-]+$/`.
- كل معرّف وسيط يُستخدم في `footage` أو `image` أو `medallion` يجب أن يكون معرّفاً في قسم `media` (أو مساراً مباشراً ينتهي بامتداد وسيط مدعوم).
- لا تضع `out < at` لأي عنصر، ولا `to <= from` لأي مشهد، ولا `breakAt < at` في عنصر `shatter`.

---

## 2. القواعد التحريرية والهوية البصرية (إلزامي)

1. **الالتزام الصارم برموز الهوية (Theme Tokens):**
   - **يُمنع منعاً باتاً** كتابة ألوان سداسية ثابتة (مثل `#ffffff` أو `#f8b425`) داخل ملفات المحتوى أو المكونات.
   - استخدم **فقط** رموز الألوان المعتمدة (`THEME_COLOR_TOKENS`) في JSON، ومتغيرات CSS (`--c-*` و`--f-*`) في الأنماط.
   - استخدم **فقط** أدوار الخطوط المعتمدة (`FONT_ROLES`): `display`، `body`، `verse`، `kufi`.
2. **دعم الهويتين معاً:**
   - الهويات المدعومة في `meta.theme`:
     - `sham-riyada` (مدارس شام الريادة — الافتراضية)
     - `ababil` (أبابيل)
   - أي رمز لون أو خط جديد يُضاف للمشروع يجب أن يتوفر في الملفين معاً: `themes/sham-riyada/theme.json` و`themes/ababil/theme.json`.
3. **نِسَب الأبعاد المدعومة (`meta.aspectRatio`):**
   - `9:16` (عمودي: `1080 × 1920` — الافتراضي)
   - `16:9` (أفقي: `1920 × 1080`)
4. **رموز الألوان الأكثر استخداماً (`THEME_COLOR_TOKENS`):**
   - أساسية وخلفيات: `bg`، `bgGlow1`، `bgGlow2`، `bgDark`، `primary`، `primary2`، `primaryBright`، `primaryDeep`، `panelDark`، `glass`
   - نصوص وإبراز: `text`، `textSoft`، `ink`، `cream`، `accent`، `accent2`، `danger`، `danger2`، `frame`، `frameGlow`، `quoteText`
   - بطاقات وتعليقات: `tagA`، `tagA2`، `tagB`، `tagB2`، `capMint`، `capCream`، `titleBar`، `titleBarText`، `badgeBg`، `badgeBg2`، `badgeText`
   - عبارات وآيات: `phraseGold`، `phraseGold2`، `phraseGlow`، `phrasePink`، `phraseEcho`، `phraseYellow`، `verseText`، `verseRef`، `verseGlow`، `verseBand`، `highlight`، `highlightMark`
   - رسوم وملاحظات: `noteBox`، `notePlate`، `noteBar`، `noteBarText`، `noteTile`، `noteText`، `dot`، `rule`، `arc`، `connector`، `line`، `lineGlow`
   - أنماط تدرج `kineticPhrase` الجاهزة (`KINETIC_COLOR_PRESETS`): `gold`، `cream`، `pink`، `mint`.
5. **خيارات التخطيط والطبقات والانتقالات:**
   - تخطيط المشهد (`scene.layout`): `card` | `full`
   - الانتقالات (`scene.transitionIn`): `cut` | `flash` | `whiteFrame` | `lightLeak` | `blurLift`
   - الطبقات (`item.layer`): `underCard` | `card` | `cardTop` | `stage` | `overlay` | `full`
   - المواضع الجاهزة (`item.slot`): `underCard` | `underCard2` | `underCard3` | `bottom` | `top` | `center` | `inCard` | `inCardLow`
   - قوالب مربع الفيديو (`mediaBox[].box`): `full` | `inset` | `insetSmall` | `insetTall` | `wide` | `top` (أو مستطيل `[x, y, w, h]`).

---

## 3. ضبط المحتوى الشرعي (قاعدة صارمة لا استثناء فيها)

- **يُمنع منعاً باتاً كتابة الآيات القرآنية من ذاكرة النموذج.**
- لجلب أي آية قرآنية مضبوطة بالتشكيل الصحيح، استخدم دائماً أداة المصحف المحلية المعتمدة داخل المشروع:
  ```bash
  python3 tools/quran_lookup.py <رقم_السورة> <رقم_الآية_أو_النطاق>
  ```
  أمثلة:
  ```bash
  python3 tools/quran_lookup.py 1 1-7
  python3 tools/quran_lookup.py 3 179
  python3 tools/quran_lookup.py 27:65 --json
  ```
- إذا لم تكن السورة أو الآية موجودة في المرجع المحلي (`data/quran/surahs_sample.json`)، توقّف واطلب من المستخدم إضافتها من مصدر مصحف موثوق بدلاً من توليدها من الذاكرة.
- **مراجعة بشرية إلزامية:** كل عنصر `verseBlock` (آية قرآنية) أو `hadithPanel` (حديث شريف) يخضع لمراجعة بشرية إلزامية للضبط والتخريج قبل النشر.

---

## 4. كتالوج المكونات البصرية (22 مكوناً في 4 فئات)

### الحقول المشتركة بين جميع المكونات
| الحقل | النوع | الوصف |
| --- | --- | --- |
| `id` | `string` (اختياري) | معرّف فريد ثابت (`[a-zA-Z0-9_-]+`) |
| `at` | `number >= 0` (**مطلوب**) | وقت ظهور العنصر بالثواني |
| `out` | `number \| null` (اختياري) | وقت الاختفاء بالثواني (`null` للبقاء حتى نهاية المشهد) |
| `wordRef` | `{ wordIndex, offset? }` | ربط توقيت العنصر بكلمة من ملف التفريغ الصوتي |
| `layer` | `LayerName` | طبقة العرض داخل المشهد |
| `slot` | `SlotName` | موضع جاهز من الهوية |
| `move` | `[{ at, x?, y?, dur?, ease? }]` | مفاتيح حركة لنقل العنصر عبر الزمن |
| `style` | `Record<string, string \| number>` | أنماط إضافية (باستخدام متغيرات CSS فقط) |

---

### الفئة 1: نصوص أساسية (`core_text` — 3 مكونات)

| النوع (`type`) | التسمية العربية | الطبقة الافتراضية | الحقول الأساسية (`*` = مطلوب) |
| --- | --- | --- | --- |
| `hookPill` | شريط خطّاف | `underCard` | `text`*, `at`*, `variant` (`pill`\|`gold`), `color` (`danger`), `x`, `y`, `size`, `pad`, `dur`, `swoosh` |
| `tagPair` | بطاقتان متقابلتان | `underCard` | `at`*, `right` (`{text, image?}`), `left` (`{text, image?}`), `center` (`{small?, big?}`), `y`, `hub` (`[x,y]`), `colorRight` (`tagA`), `colorLeft` (`tagB`), `size` — يتطلب `right` أو `left` أو `center` على الأقل |
| `captionLines` | أسطر تعليق | `underCard` | `lines`* (`[{text, at?, size?, from?, to?, role?, weight?, x?, y?, mode?, dur?, times?, wordGap?}]`), `at`*, `mode` (`softWipe`\|`words`\|`clip`), `x`, `y`, `dur`, `gap`, `stagger`, `lag`, `glow` |

---

### الفئة 2: عبارات وشرائط (`phrases` — 7 مكونات)

| النوع (`type`) | التسمية العربية | الطبقة الافتراضية | الحقول الأساسية (`*` = مطلوب) |
| --- | --- | --- | --- |
| `kineticPhrase` | عبارة حركية | `underCard` | `text`*, `at`*, `color` (`gold`\|`cream`\|`pink`\|`mint` أو رمز لون), `x`, `y`, `size`, `drift` (`{x?, y?, scale?}`), `echoes` (`number[]`), `maxWidth`, `hold` |
| `risePhrase` | عبارة صاعدة | `stage` | `text`*, `at`*, `color` (`phrasePink`), `x`, `y`, `size`, `echo`, `echoDy`, `scaleX`, `scaleY`, `maxWidth` |
| `cardWords` | كلمات البطاقة | `card` | `words`* (`[{text, at?, x?, y?, size?}]`), `at`*, `color` (`text`), `size`, `gap`, `dur`, `rise` |
| `wordFade` | تلاشي الكلمات | `stage` | `at`*, `text` أو `groups` (`[{text, at}]`), `stagger`, `x`, `y`, `size`, `color` (`text`), `dur`, `dx`, `shadow`, `scaleX`, `scaleY`, `maxWidth` |
| `labelBand` | شريط عنوان | `underCard` | `text`*, `at`*, `box` (`[x,y,w,h]`), `color` (`danger`), `textColor` (`text`), `variant` (`reveal`\|`center`), `role` (`display`), `size`, `weight`, `dur` |
| `captionRow` | سطر بنقطة وخط | `stage` | `text`*, `at`*, `y`, `side` (`right`\|`left`), `x0`, `x1`, `size`, `dur`, `dot` (`dot`), `rule` (`rule`), `color`, `petals`, `fit` |
| `openBox` | صندوق متفتح | `stage` | `text`*, `at`*, `x`, `y`, `h`, `width`, `size`, `color` (`accent`), `textColor` (`ink`), `dur`, `lead`, `scaleX` |

---

### الفئة 3: محتوى شرعي ووثائق (`islamic` — 3 مكونات)

| النوع (`type`) | التسمية العربية | الطبقة الافتراضية | الحقول الأساسية (`*` = مطلوب) |
| --- | --- | --- | --- |
| `verseBlock` | آية قرآنية | `card` | `lines`* (`[{text, kind?: 'ayah'\|'ref', at?, wordGap?, x?, y?}]`), `at`*, `x`, `y`, `size`, `refSize`, `lineGap`, `wordGap`, `maxWidth`, `highlights` (`[{line?, at, dur?, ease?}]`) |
| `hadithPanel` | لوحة حديث شريف | `stage` | `lines`* (`string[]` أو `{text, at?, x?}[]`), `at`*, `medallion`, `label` (`محمد ﷺ`), `top`, `size`, `band` (`{line?, at, dur?}`), `exit` (`slide`\|`fade`), `wordGap`, `lineGap` |
| `documentCard` | بطاقة وثيقة | `card` | `image`*, `at`*, `box` (`[x,y,w,h]`), `entry` (`fly`\|`flip`), `exit` (`left`\|`fade`), `highlight` (`{at, dur?, y?, h?, from?, to?, ease?}`) |

---

### الفئة 4: أشكال ورسوم وبطاقات (`diagrams` — 9 مكونات)

| النوع (`type`) | التسمية العربية | الطبقة الافتراضية | الحقول الأساسية (`*` = مطلوب) |
| --- | --- | --- | --- |
| `arcWords` | كلمات حول قوس | `underCard` | `at`*, `center` (`[x,y]`), `rx`, `ry`, `span`, `dur`, `words` (`[{text, x?, y?, size?, at?}]`), `dot` |
| `dashedConnector` | رابط متقطع | `stage` | `points`* (`[x,y][]` بنقطتين على الأقل), `at`*, `color` (`connector`), `width`, `dash`, `dur`, `ends`, `ease` |
| `noteCard` | بطاقة ملاحظة | `stage` | `at`*, `heading` (`string[]`), `bar`, `tiles` (`string[]` بحد أقصى 3), `box` (`[x,y,w,h]`) |
| `windowOutline` | إطار نافذة | `stage` | `at`*, `x0`, `x1`, `top`, `legEnd`, `radius`, `color` (`accent`), `width`, `dur` |
| `glassPanel` | لوح زجاجي | `stage` | `at`*, `box` (`[x,y,w,h]`), `blur`, `line` (`line`), `drawDur`, `eraseDur` |
| `spinner` | عنصر دوّار | `stage` | `image`*, `at`*, `x`, `y`, `size`, `speed`, `angle`, `fade`, `flicker`, `glow` |
| `shatter` | تحطّم متساقط | `stage` | `at`*, `breakAt`* (`>= at`), `text` أو `image`, `x`, `y`, `size`, `w`, `h`, `color` (`text`), `slices`, `seed`, `fadeIn` |
| `calloutPill` | كبسولة نداء | `stage` | `text`*, `at`*, `box` (`[x,y,w,h]`), `size`, `color` (`tagA`), `dur` |
| `pictureCard` | بطاقة صورة | `stage` | `image`*, `at`*, `box` (`[x,y,w,h]`), `entry` (`slideDown`\|`fade`\|`zoom`), `dur`, `radius` |

---

## 5. الملفات المرجعية في المستودع

- `content/sample.json` — العينة المرجعية الكاملة لبنية الفيديو والمشاهد والعناصر والآيات.
- `schema/content.schema.json` — مخطط JSON Schema المولّد تلقائياً من Zod للإكمال التلقائي والتحقق.
- `themes/sham-riyada/theme.json` — رموز الألوان والخطوط والمواضع لهوية مدارس شام الريادة.
- `themes/ababil/theme.json` — رموز الألوان والخطوط والمواضع لهوية أبابيل.
- `data/quran/surahs_sample.json` و`tools/quran_lookup.py` — المرجع المحلي الموثق لجلب الآيات القرآنية.

---

## 6. أوامر التحقق والمعاينة

بعد تعديل أي ملف محتوى أو كود، نفّذ الأوامر التالية للتأكد من السلامة:

```bash
# التحقق من الأنواع والاختبارات
npm run typecheck
npm test

# بناء صفحة العرض الذاتية للمقطع
python3 tools/build.py content/<clip>.json

# أخذ لقطات معاينة عند أزمنة محددة بالثواني
python3 tools/snap.py out/<clip>.html 0.5,3.5,8.0,15.0
```
