# Günlük notlar

Her sabah 07:17'de (İstanbul) kendi kendine çalışır. Bu çalışmada App Store ve Google Play'i tarar; yeni çıkan, soft launch'a giren ve global'e çıkan puzzle/casual oyunları bir galeri sayfasında gösterir.

## Dosyalar
| Dosya | Ne işe yarar |
|---|---|
| `takip_listesi.json` | **Düzenleyeceğin tek dosya.** Yayıncılar, anahtar kelimeler, ülkeler, tür kelimeleri, güncelleme filtreleri, "Diğer radarlar" butonları. |
| `data/oyunlar.json` | Radarın hafızası (her oyunun ilk görüldüğü tarih, ülkeleri, sürüm geçmişi). Program yazar, elle dokunma. |
| `docs/` | Galeri sayfası (Cloudflare Pages buradan yayınlar; arama motorlarına kapalı). |
| `src/topla.mjs` | Veri toplayan program. |
| `.github/workflows/radar.yml` | Her sabahki otomatik çalışma. |

## Kurallar
- **İlk çalışma = başlangıç kaydı.** O gün bulunan bütün oyunlar hafızaya alınır, hiçbiri "yeni" gösterilmez.
- Sonraki günlerde radarda görünenler:
  - **Soft launch:** O gün ilk kez bulunan, mağazaya en fazla 30 gün önce çıkmış ve az ülkede olan oyunlar.
  - **Doğrudan global:** O gün ilk kez bulunan, mağazaya en fazla 30 gün önce çıkmış ve ilk görüldüğünde zaten çok ülkede olan oyunlar.
  - **Global'e çıktı:** Daha önce soft launch olan ve artık çok ülkede olan oyunlar.
- **Global sayılma şartı:** Oyun kontrol edilen 10 ülkenin en az 7'sinde olmalı ve US de bunların arasında bulunmalı. Bu değerler `ayarlar` içinden değiştirilebilir.
- **Güncellemeler** yalnızca Güncellemeler sekmesinde görünür. Sadece takip listesindeki yayıncıların güncellemeleri gösterilir. Notu sadece "bug fixes" gibi rutin ifadelerden oluşan güncellemeler gizlenir.

## Elle çalıştırma
GitHub'da depo → **Actions** → **Gunluk** → **Run workflow**.

## Gizlilik
- Depo gizli. Galeri Cloudflare Pages'te yayınlanıyor ve arama motorlarına kapalı (`noindex` etiketi, `robots.txt`, `X-Robots-Tag` başlığı).
- Depoya kişisel bilgi, e-posta ya da anahtar yazılmaz. İleride eklenecek her kimlik ve anahtar (örneğin Google Sheets) **GitHub Secrets**'ta tutulur, dosyalara yazılmaz.

## Dakika bütçesi (gizli depoda ücretsiz sınır: ayda 2000 dk)
- Günlük tarama en fazla **28 dakika** sürer (`ayarlar > en_fazla_dakika`). Süre dolunca mağazalara yeni istek gitmez, eldeki sonuçlar kaydedilir.
- Yarım kalan iş ertesi gün **kaldığı yerden** sürer: kalınan adım ve öğe (`data/oyunlar.json > imlec`), detayı alınamayan Google oyunları (`bekleyen_android`) ve sorulan ülkeler hatırlanır.
- Güvenlik ağları: bir istek takılırsa program 3 dk sonra zorla kaydedip çıkar; GitHub tarama adımını 34 dk'da, işin tamamını 40 dk'da durdurur; kayıt adımı her durumda çalışır.
- Son 30 günün toplamı **1500 dk**'yı aşacaksa (`ayarlar > son_30_gun_en_fazla_dakika`) o günün taraması hiç başlamaz.
