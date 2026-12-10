# Günlük notlar

Her sabah 07:00'de (İstanbul) kendi kendine çalışır. Bu çalışmada App Store ve Google Play'i tarar; yeni çıkan, soft launch'a giren ve global'e çıkan puzzle/casual oyunları bir galeri sayfasında gösterir.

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
- Süre freni: normal günlerde en fazla 40 dakika, ilk taramada 110 dakika (`ayarlar` içinde). Gizli depoda aylık ücretsiz sınır 2000 dakika.
