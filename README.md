# Trading Analiz (PWA) v3.0

## v3.0 — Ticarət, Backtest, Təhlükəsizlik
- **Ticarət tabı:** Kağız (virtual), Binance Testnet və Binance REAL rejimləri. Rejim hər açılışda kağıza qayıdır.
- **Kağız ticarət:** siqnalla virtual əməliyyat açılır; TP1-də 50% bağlanır, stop girişə çəkilir, qalan TP2-yə gedir. Eyni şamda stop və hədəf toxunarsa stop sayılır.
- **Təhlükəsizlik limitləri:** günlük max itki %, max açıq mövqe, max əməliyyat/gün, mövqe dəyəri limiti (kapitalın %-i; aşılarsa mövqe kiçildilir), "Hamısını dayandır və bağla" düyməsi.
- **Avtomatik skan:** seçilmiş aktivləri aralıqla yoxlayır, yalnız tam siqnalda açır. Səhifə açıq və ekran oyaq olmalıdır (Wake Lock). Hər açılışda söndürülür. Testnet/Real rejimdə təsdiqsiz açılış ayrıca `AVTO` yazıb təsdiqlənir.
- **Binance qoşulması (Spot, yalnız AL):** API açarı AES-GCM ilə şifrələnir (parol + PBKDF2), hər sessiyada kilid açılır. Market alış + OCO (stop-loss + take-profit) Binance-də qoyulur. OCO alınmasa, mövqe dərhal bazar qiymətindən bağlanır. REAL rejim `REAL` yazaraq aktivləşir, hər əməliyyat təsdiq pəncərəsi göstərir.
- **Backtest:** eyni qaydanı keçmiş datada sınayır (əməliyyat sayı, qazanma faizi, cəmi R, profit faktoru, max geriləmə, kapital əyrisi).
- **Qrafik:** analiz nəticəsində giriş, SL, TP1, TP2 xətləri ilə şam qrafiki.

## Məhdudiyyətlər
- Binance Spot-da short yoxdur: SAT siqnalları yalnız kağız rejimdə açılır.
- XM və MetaTrader üçün açıq API yoxdur, ora qoşulma yoxdur.
- Avtomatik rejim brauzerdə işlədiyi üçün səhifə bağlananda dayanır. Həmişə işləməsi üçün server lazımdır.
- Binance API sorğuları brauzerdən göndərilir. Şəbəkə, bölgə və ya CORS məhdudiyyəti ola bilər. Əvvəlcə Testnet ilə yoxla.
- Backtest və kağız nəticələrdə komissiya, spred və sürüşmə yoxdur.
- Maliyyə məsləhəti deyil. İtki mümkündür.

## Əvvəlki yeniliklər (v2.0)

## Yeniliklər (v2.0)
- **API bölməsi (menyu):** Binance (açarsız), Twelve Data (qızıl XAU/USD, forex, səhm; pulsuz açar), TradingView (yalnız rəsmi widget qrafiki), CSV. Açarlar yalnız istifadəçinin brauzerində (localStorage) saxlanır, repo-ya yazılmır.
- **Qızıl və forex:** Twelve Data ilə XAU/USD, XAG/USD, EUR/USD, USD/JPY və s. Həcm olmayan datada həcm şərti çıxarılır və bal 6 şərt üzrə hesablanır.
- **Risk kartı:** maksimum itki, TP1/TP2 qazancı, stop məsafəsi, R/G, risk səviyyəsi (Aşağı/Orta/Yüksək), təxmini lot (qızıl 1 lot = 100 unce, forex 1 lot = 100 000).
- **Niyə bu nəticə:** ödənən və ödənməyən şərtlər, GÖZLƏ halında çatışmayanlar.
- **Jurnal:** hər əməliyyata nəticə (TP1/TP2/SL/Ləğv) qeyd olunur; qazanma faizi və cəmi R hesablanır.
- **TradingView:** TradingView ictimai data API-si vermir; yalnız pulsuz embed widget (qrafik + texniki təhlil) göstərilir.
- Data köhnədirsə (bazar bağlıdır) xəbərdarlıq göstərilir.


Binance datası (və ya yapışdırılmış CSV) əsasında AL / SAT / GÖZLƏ siqnalı, giriş, stop-loss, take-profit və mövqe ölçüsü hesablayan veb tətbiq. Təhsil məqsədlidir, maliyyə məsləhəti deyil. Əməliyyatı özün icra edirsən.

## Məntiq
7 şərt yoxlanır: böyük çərçivə trendi (EMA 20/50/200), dəstək/müqavimət zonası, şam təsdiqi, RSI+MACD, həcm, xəbər filtri, risk/gəlir ≥ 1:2.
- 6-7 bal: tam risk. 5 bal: yarım risk. 4 və az: GÖZLƏ.
- Stop = 1.5 x ATR, TP1 = 2R, TP2 = 3R və ya yaxın səviyyə.
- Mövqe ölçüsü = (Kapital x Risk%) / (Giriş - Stop).

| Tərz | Trend çərçivəsi | Giriş çərçivəsi |
|---|---|---|
| Scalping | 1s | 5d |
| Günlük | 4s | 15d |
| Swing | 1g | 4s |

Binance yalnız kripto üçündür. Səhm/forex üçün CSV rejimini işlət (open,high,low,close,volume).

## Lokal işlətmək
```
python3 -m http.server 8000
```
Brauzerdə `http://localhost:8000` aç. (Service worker üçün `file://` yox, http lazımdır.)

## GitHub-a yükləmək
1. github.com-da yeni repo yarat (məs. `trading-analiz`).
2. Bu qovluğun içindəkiləri repoya yüklə (Add file > Upload files) və ya:
   `git init && git add . && git commit -m "init" && git branch -M main && git remote add origin <repo-url> && git push -u origin main`
3. Repo > Settings > Pages > Source: `Deploy from a branch`, Branch: `main` / `(root)` > Save.
4. 1-2 dəqiqədən sonra link hazır olur: `https://<istifadəçi>.github.io/trading-analiz/`

## Web APK etmək (Android)
1. https://www.pwabuilder.com aç, GitHub Pages linkini yapışdır > Start.
2. Manifest və service worker yoxlamasından keçməlidir (hazırdır).
3. Package for stores > Android > Generate. Zip-i yüklə.
4. Zip-in içində `.apk` (telefona birbaşa quraşdırmaq üçün) və `.aab` (Play Store üçün) olur. Telefonda "naməlum mənbələrdən quraşdırma"ya icazə ver.
- Alternativ: Chrome-da sayt linkini aç > menyu > "Ana ekrana əlavə et" (APK-sız).

## Qeydlər
- Risk: hər əməliyyatda kapitalın 1-2%-i, mütləq stop-loss. Əvvəlcə demo və ya çox kiçik məbləğlə yoxla.
- Mühərrik sadə qaydalara əsaslanır, gəlir zəmanəti yoxdur. Nəticələri jurnalda izlə.
