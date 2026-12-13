// Puzzle Radar — günlük veri toplayıcı.
// Çalıştırma:  node src/topla.mjs          (tam tarama)
//              node src/topla.mjs --site   (sadece galeri verisini yeniden üret, mağazaya gitme)
//              node src/topla.mjs --hizli  (deneme: az yayıncı, az istek)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import gplay from 'google-play-scraper';

const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_YOLU = path.join(KOK, 'data', 'oyunlar.json');
const SITE_VERI = path.join(KOK, 'docs', 'data.json');
const ARGS = new Set(process.argv.slice(2));
const SADECE_SITE = ARGS.has('--site');
const HIZLI = ARGS.has('--hizli');

const cfg = JSON.parse(fs.readFileSync(path.join(KOK, 'takip_listesi.json'), 'utf8'));
const A = cfg.ayarlar;
// RADAR_TARIH ortam değişkeni sadece deneme içindir (örn. "yarın" gibi davranmak için).
const BUGUN = process.env.RADAR_TARIH || new Date().toISOString().slice(0, 10);
const BASLANGIC = Date.now();

// ---------------------------------------------------------------- yardımcılar
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...x) => console.log(`[${((Date.now() - BASLANGIC) / 1000).toFixed(0).padStart(5)}s]`, ...x);
const gunFarki = (a, b = BUGUN) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const tarih = (x) => {
  if (!x) return null;
  const d = typeof x === 'number' ? new Date(x) : new Date(x);
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
};
const kucuk = (s) => (s || '').toLowerCase();
const normAd = (s) =>
  kucuk(s).split(/\s[-–—|:]\s|:\s|\s[-–—]\s?/)[0].normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
const normYayinci = (s) =>
  kucuk(s).normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\b(ltd|limited|llc|inc|games?|studios?|a s|as|sirketi|co|corp|gmbh|fz|plus)\b/g, ' ')
    .replace(/\s+/g, '');
function ilkCumle(metin) {
  if (!metin) return '';
  const temiz = metin.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const m = temiz.match(/^(.{20,260}?[.!?])(\s|$)/);
  let c = m ? m[1] : temiz.slice(0, 220);
  if (!m && temiz.length > 220) c += '…';
  return c;
}
function turBul(...metinler) {
  for (const m of metinler) {
    const t = kucuk(m);
    if (!t) continue;
    for (const [tur, kelimeler] of Object.entries(cfg.turler)) {
      for (const k of kelimeler) if (new RegExp(`\\b${k}\\b`, 'i').test(t)) return tur;
    }
  }
  return 'Diğer';
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------- hafıza
let db = fs.existsSync(DB_YOLU)
  ? JSON.parse(fs.readFileSync(DB_YOLU, 'utf8'))
  : { surum: 1, son_calisma: null, oyunlar: {}, guncellemeler: [], reddedilen: {}, calismalar: [] };
const HAFIZA_BOS = Object.keys(db.oyunlar).length === 0;
// İlk çalışma (başlangıç kaydı). Önceki başlangıç taraması yarım kaldıysa bu çalışma da başlangıç sayılır.
const ILK_CALISMA = HAFIZA_BOS || !!db.baslangic_suruyor;
// Süre sınırı: GitHub Actions dakikalarını korumak için. Süre dolunca hiçbir mağazaya yeni istek gitmez;
// eldeki sonuçlar kaydedilir, yarım kalan işler ertesi gün kaldığı yerden devam eder (db.imlec, db.bekleyen_android).
const SURE_SINIRI_DK = Number(process.env.RADAR_SINIR_DK) || A.en_fazla_dakika || 28;
const BEKCI_SN = Number(process.env.RADAR_BEKCI_SN) || 180; // sınırdan sonra takılan bir istek olursa zorla kaydet ve çık
db.imlec ||= {};
db.bekleyen_android ||= {};
// Her "kelime + ülke" ikilisinin ilk arandığı gün. Bir ikili ilk kez arandığında bulunanlar sessizce hafızaya alınır
// (radara düşmez); böylece listeye eklenen yeni kelimeler/ülkeler ilk gün radarı eski oyunlarla doldurmaz.
if (!db.kelime_ilk) {
  db.kelime_ilk = {};
  // Genişletmeden önce zaten aranan ikililer (9 kelime × us, ph) eski sayılır.
  if (!HAFIZA_BOS) for (const k of ['sort', 'jam', 'screw', 'escape', 'away', 'out', 'match 3D', 'block puzzle', 'merge'])
    for (const u of ['us', 'ph']) for (const p of ['a', 'g']) db.kelime_ilk[`${p}|${kucuk(k)}|${u}`] = '2026-12-10';
}
const yeniCiftMi = (p, k, ulke) => {
  const anahtar = `${p}|${kucuk(k)}|${ulke}`;
  db.kelime_ilk[anahtar] ||= BUGUN;
  return db.kelime_ilk[anahtar] === BUGUN;
};
const sessizGoogle = new Set(); // yalnızca ilk kez aranan ikililerde görülen Google uygulamaları
let sureDolduMu = false;
const sureDoldu = () => {
  if (!sureDolduMu && (Date.now() - BASLANGIC) / 60000 > SURE_SINIRI_DK) { sureDolduMu = true; log(`!! Süre sınırı (${SURE_SINIRI_DK} dk) doldu, kalan işler yarına bırakılıyor.`); }
  return sureDolduMu;
};

// indeksler
const idx = { ios: new Map(), and: new Map(), paket: new Map(), ad: new Map() };
function indeksle(o) {
  if (o.ios) idx.ios.set(String(o.ios.id), o.key);
  if (o.android) idx.and.set(o.android.id, o.key);
  for (const p of [o.ios?.paket, o.android?.id]) if (p) idx.paket.set(kucuk(p), o.key);
  idx.ad.set(adAnahtari(o.ad, o.takip || o.yayinci), o.key);
}
const adAnahtari = (ad, grup) => normAd(ad) + '|' + (grup && cfg.yayincilar.some((y) => y.ad === grup) ? grup : normYayinci(grup));
for (const o of Object.values(db.oyunlar)) indeksle(o);

function oyunBul({ iosId, andId, paket, ad, grup }) {
  if (iosId && idx.ios.has(String(iosId))) return db.oyunlar[idx.ios.get(String(iosId))];
  if (andId && idx.and.has(andId)) return db.oyunlar[idx.and.get(andId)];
  if (paket && idx.paket.has(kucuk(paket))) return db.oyunlar[idx.paket.get(kucuk(paket))];
  const k = adAnahtari(ad, grup);
  if (ad && idx.ad.has(k)) return db.oyunlar[idx.ad.get(k)];
  return null;
}
const yeniOyunlar = new Set(); // bu çalışmada ilk kez görülenler
function oyunAlYaDaOlustur(bilgi) {
  let o = oyunBul(bilgi);
  if (!o) {
    const key = bilgi.iosId ? `ios:${bilgi.iosId}` : `and:${bilgi.andId}`;
    o = db.oyunlar[key] = {
      key, ad: bilgi.ad, yayinci: bilgi.yayinci, takip: bilgi.takip || null, kaynak: bilgi.kaynak,
      ilk_gorulme: BUGUN, baslangic_kaydi: ILK_CALISMA, asama: null, ilk_asama: null, global_tarihi: null, olay_tarihi: null,
      ulke_gecmis: [], surumler: [],
    };
    yeniOyunlar.add(key);
  }
  if (bilgi.takip && !o.takip) { o.takip = bilgi.takip; o.kaynak = 'yayinci'; }
  return o;
}

// yayıncı adı -> takip listesindeki ad
const takipApple = new Map(); // artistId -> ad
const takipGoogle = new Map(); // normYayinci(google adı) -> ad
for (const y of cfg.yayincilar) for (const g of y.google || []) takipGoogle.set(normYayinci(g), y.ad);

// ---------------------------------------------------------------- ağ
const hata = { apple: 0, google: 0 };
const atlandi = { apple: false, google: false };
const istatistik = { apple_istek: 0, google_istek: 0, apple_hata: 0, google_hata: 0, apple_yavaslatildi: false, google_engel: null, google_sinir_doldu: false };
// Apple: resmi sınır dakikada ~20 istek. Normalde 3 sn'de 1 istek; "çok hızlı" (403/429) gelirse 60 sn bekle,
// sonra bu çalışmanın geri kalanında 5 sn'de 1 isteğe yavaşla.
let appleAralik = A.apple_bekleme_ms || 3000;

async function apple(url) {
  if (atlandi.apple || sureDoldu()) return null;
  for (let deneme = 0; deneme < 3; deneme++) {
    if (sureDoldu()) return null;
    await bekle(appleAralik);
    istatistik.apple_istek++;
    try {
      const r = process.env.RADAR_APPLE_403_TEST && istatistik.apple_istek === Number(process.env.RADAR_APPLE_403_TEST)
        ? { status: 403 } // yalnızca yerel deneme için: belirtilen istekte "çok hızlı" yanıtı taklit edilir
        : await fetch(url, { headers: { 'User-Agent': 'puzzle-radar/1.0' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 403 || r.status === 429) {
        if (sureDoldu()) return null;
        const yavas = A.apple_yavas_bekleme_ms || 5000;
        if (appleAralik < yavas) { appleAralik = yavas; istatistik.apple_yavaslatildi = true; }
        log(`Apple ${r.status} (çok hızlı), 60 sn bekleniyor; bundan sonra ${appleAralik / 1000} sn'de 1 istek`);
        await bekle(Number(process.env.RADAR_APPLE_CEZA_MS) || 60000);
        continue;
      }
      if (r.status >= 500) {
        if (sureDoldu()) return null;
        log(`Apple ${r.status}, ${deneme === 0 ? 60 : 120} sn bekleniyor`);
        await bekle(deneme === 0 ? 60000 : 120000);
        continue;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      hata.apple = 0;
      return j.results || [];
    } catch (e) {
      log('Apple hata:', e.message);
      await bekle(5000);
    }
  }
  istatistik.apple_hata++;
  if (++hata.apple >= 6) { atlandi.apple = true; log('!! Apple üst üste hata verdi, bu çalışmada Apple atlanıyor.'); }
  return null;
}

// Google Play resmi bir API değil. Korumalar:
//  - istekler arasında 2 sn + 0–1 sn rastgele bekleme,
//  - günlük istek üst sınırı (google_gunluk_en_fazla_istek),
//  - 429 / 403 / 503 ya da bot kontrolü (captcha, "unusual traffic") görülürse Google o gün için hemen durur.
//    Program çökmez: o ana kadarki Apple ve Google sonuçları kaydedilir, kalan Google işi ertesi güne kalır.
const GOOGLE_GUNLUK_SINIR = Number(process.env.RADAR_GOOGLE_SINIR) || A.google_gunluk_en_fazla_istek || 2000;
const engelMi = (e) => [403, 429, 503].includes(e.status) ||
  /\b(403|429|503)\b|captcha|unusual traffic|sorry\/index|automated (queries|requests)/i.test(e.message || '');
function googleDurdur(neden) {
  if (atlandi.google) return;
  atlandi.google = true;
  log(`!! Google Play durduruldu (${neden}). Bugünkü sonuçlar kaydedilecek, kalan Google işi yarına bırakılıyor.`);
}
async function google(fn, args) {
  if (atlandi.google || sureDoldu()) return null;
  for (let deneme = 0; deneme < 2; deneme++) {
    if (sureDoldu() || atlandi.google) return null;
    if (istatistik.google_istek >= GOOGLE_GUNLUK_SINIR) {
      istatistik.google_sinir_doldu = true;
      googleDurdur(`günlük ${GOOGLE_GUNLUK_SINIR} istek sınırı doldu`);
      return null;
    }
    await bekle((A.google_bekleme_ms ?? 2000) + Math.random() * (A.google_rastgele_ms ?? 1000));
    istatistik.google_istek++;
    try {
      if (process.env.RADAR_GOOGLE_ENGEL_TEST && istatistik.google_istek === Number(process.env.RADAR_GOOGLE_ENGEL_TEST)) {
        const e = new Error('Error requesting Google Play:Response code 429 (Too Many Requests)'); e.status = 429; throw e; // yalnızca yerel deneme
      }
      const r = await Promise.race([
        gplay[fn]({ ...args }),
        new Promise((_, red) => setTimeout(() => red(new Error('zaman aşımı (30 sn)')), 30000)),
      ]);
      hata.google = 0;
      return r;
    } catch (e) {
      if (engelMi(e)) {
        istatistik.google_engel = `${fn}: ${(e.message || '').slice(0, 100)}`;
        googleDurdur(`engel: ${e.status || ''} ${(e.message || '').slice(0, 80)}`);
        return null;
      }
      if (/404|not found/i.test(e.message)) return 'yok';
      log(`Google hata (${fn}):`, e.message.slice(0, 120));
      await bekle(deneme === 0 ? 15000 : 30000);
    }
  }
  istatistik.google_hata++;
  if (++hata.google >= 8) googleDurdur('üst üste 8 hata');
  return null;
}

// Bir iş listesini dünkü kaldığı yerden başlayarak işler; süre dolarsa yarım kalan öğeyi hatırlar.
async function sirayla(ad, liste, fn) {
  const n = liste.length;
  if (!n) return;
  const bas = (db.imlec[ad] || 0) % n;
  if (bas) log(`  (${ad}: dün kalınan yerden, ${bas + 1}. öğeden devam)`);
  // Dün yarım kaldıysa sadece kalan öğeler işlenir (dün bitenler tekrarlanmaz); adım bitince imleç sıfırlanır.
  // Mağaza bu çalışmada durdurulduysa (engel / günlük sınır) yapılamayan öğe ve sonrası yarına kalır.
  const durdu = () => sureDolduMu || (ad.startsWith('google') ? atlandi.google : atlandi.apple);
  for (let j = bas; j < n; j++) {
    if (sureDoldu() || durdu()) { db.imlec[ad] = j; log(`  ${ad}: ${j}/${n} tamam, kalan yarın`); return; }
    await fn(liste[j]);
    if (durdu()) { db.imlec[ad] = j; log(`  ${ad}: ${j}/${n} tamam, kalan yarın`); return; }
  }
  db.imlec[ad] = 0;
}

// ---------------------------------------------------------------- sürüm / güncelleme
const surumDegisti = [];
function surumKaydet(o, p, { surum, surum_tarihi, yenilikler }) {
  const pl = o[p];
  if (!surum) return;
  const eski = pl.surum;
  if (eski && eski !== surum) {
    surumDegisti.push({ o, p, eski, yeni: surum, surum_tarihi, yenilikler: yenilikler || '' });
  }
  if (!eski || eski !== surum) {
    o.surumler.unshift({ p, v: surum, t: surum_tarihi, not: (yenilikler || '').slice(0, 800), goruldu: BUGUN });
    o.surumler = o.surumler.slice(0, 12);
  }
  pl.surum = surum;
  pl.surum_tarihi = surum_tarihi;
  pl.yenilikler = (yenilikler || '').slice(0, 3000);
}

function notSinifi(not) {
  const t = kucuk(not);
  const F = cfg.guncelleme_filtreleri;
  for (const k of F.onemli_ifadeler) if (new RegExp(`\\b${escRe(k)}\\b`, 'i').test(t)) return 'onemli';
  let kalan = t;
  for (const k of [...F.rutin_ifadeler].sort((a, b) => b.length - a.length)) kalan = kalan.replace(new RegExp(`\\b${escRe(k)}\\b`, 'gi'), ' ');
  const dolgu = /\b(and|the|a|an|of|for|to|in|on|with|we|our|have|has|made|some|various|this|version|app|game|is|are|you|your|it|more|other|now|also|new|latest|fixes?|fixed|bugs?|minor|small|improved|improve|stability|smoother|better|general|several|thanks|thank|playing|v?\d[\d.]*)\b/g;
  const kelimeler = kalan.replace(dolgu, ' ').replace(/[^\p{L}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return kelimeler.length <= 3 ? 'rutin' : 'normal';
}

// ---------------------------------------------------------------- APPLE
function iosBilgi(a) {
  return {
    id: a.trackId,
    url: (a.trackViewUrl || '').split('?')[0],
    paket: a.bundleId,
    cikis: tarih(a.releaseDate),
    ekran: (a.screenshotUrls && a.screenshotUrls[0]) || (a.ipadScreenshotUrls && a.ipadScreenshotUrls[0]) || a.artworkUrl512,
    ikon: a.artworkUrl100,
    aciklama: ilkCumle(a.description),
    tur_adi: a.primaryGenreName,
    alt_tur: (a.genres || []).filter((g) => g !== 'Games').join(', '),
    pc: (a.genreIds || []).some((g) => g === '7012' || g === '7003'), // Puzzle ya da Casual
    artist: a.artistId,
  };
}
const oyunMu = (a) => a.wrapperType === 'software' && (a.genreIds || []).includes('6014');
const puzzleCasualMi = (a) => (a.genreIds || []).some((g) => g === '7012' || g === '7003');
// Oyun kaydı Puzzle/Casual mı? (eski kayıtlarda pc alanı yoksa tür adından çıkar)
const PC_AD = /\b(puzzle|casual)\b/i;
function pcMi(o) {
  if (o.ios?.pc || o.android?.pc) return true;
  if (o.ios?.pc === false && o.android?.pc === false) return false;
  return PC_AD.test(`${o.ios?.alt_tur || ''} ${o.ios?.tur_adi || ''} ${o.android?.tur_adi || ''}`);
}

const iosUlke = new Map(); // trackId -> Set(ülke)  (bu çalışmadaki kesin bilgi)
const iosKesinYok = new Map(); // trackId -> Set(ülke) (o ülkede kesin olmadığı biliniyor)
const iosTam = new Set(); // bu çalışmada bütün ülkeleri başarıyla sorgulanan trackId'ler
function iosUygula(a, ulke, ekBilgi) {
  const yayinci = a.artistName;
  const o = oyunAlYaDaOlustur({ iosId: a.trackId, paket: a.bundleId, ad: a.trackName, grup: ekBilgi.takip || yayinci, yayinci, takip: ekBilgi.takip, kaynak: ekBilgi.kaynak });
  const ilk = !o.ios;
  const bilgi = iosBilgi(a);
  o.ios = { ...(o.ios || {}), ...bilgi };
  if (ilk) indeksle(o);
  if (!o.ad) o.ad = a.trackName;
  if (!o.yayinci) o.yayinci = yayinci;
  if (!iosUlke.has(a.trackId)) iosUlke.set(a.trackId, new Set());
  iosUlke.get(a.trackId).add(ulke);
  // Sürüm bilgisini US'den (yoksa ilk görülen ülkeden) al
  if (ulke === 'us' || !o._iosSurumAlindi) {
    o._iosSurumAlindi = true;
    surumKaydet(o, 'ios', { surum: a.version, surum_tarihi: tarih(a.currentVersionReleaseDate), yenilikler: a.releaseNotes });
  }
  return o;
}

async function appleYayincilar() {
  log('== Apple: yayıncı katalogları');
  let yayincilar = cfg.yayincilar;
  if (HIZLI) yayincilar = yayincilar.filter((y) => ['Grand Games', 'Fomo Games', 'Loom Games'].includes(y.ad));
  // isimle verilen Apple yayıncılarını kimliğe çevir
  for (const y of yayincilar) {
    const idler = [];
    for (const x of y.apple || []) {
      if (typeof x === 'number' || /^\d+$/.test(String(x))) { idler.push(Number(x)); continue; }
      const r = await apple(`https://itunes.apple.com/search?term=${encodeURIComponent(x)}&entity=software&attribute=softwareDeveloper&limit=50&country=us`);
      const bul = (r || []).find((a) => kucuk(a.artistName) === kucuk(x)) || (r || [])[0];
      if (bul) { idler.push(bul.artistId); log(`  "${x}" -> Apple kimliği ${bul.artistId} (${bul.artistName})`); }
      else log(`  "${x}" Apple'da bulunamadı`);
    }
    y._appleIdler = idler;
    for (const id of idler) takipApple.set(id, y.ad);
  }
  const ulkeler = HIZLI ? ['us', 'ph', 'tr'] : cfg.ulkeler;
  const isler = yayincilar.flatMap((y) => y._appleIdler.map((id) => ({ y, id })));
  await sirayla('apple_katalog', isler, async ({ y, id }) => {
    {
      let basarili = 0;
      for (const ulke of ulkeler) {
        const r = await apple(`https://itunes.apple.com/lookup?id=${id}&entity=software&limit=200&sort=recent&country=${ulke}`);
        if (!r) continue;
        basarili++;
        const uyg = r.filter(oyunMu);
        // Liste 200'de kesildiyse, listedeki en eski oyundan daha eski oyunlar için "yok" diyemeyiz.
        const kesildi = r.filter((a) => a.wrapperType === 'software').length >= 200;
        const sinir = kesildi ? uyg.map((a) => a.releaseDate).sort()[0] : null;
        const burada = new Set();
        for (const a of uyg) { iosUygula(a, ulke, { takip: y.ad, kaynak: 'yayinci' }); burada.add(a.trackId); }
        // bu yayıncının bilinen diğer oyunları bu ülkede yok
        for (const o of Object.values(db.oyunlar)) {
          if (!o.ios || o.ios.artist !== id || burada.has(o.ios.id)) continue;
          if (sinir && (o.ios.cikis || '') < sinir.slice(0, 10)) continue;
          if (!iosKesinYok.has(o.ios.id)) iosKesinYok.set(o.ios.id, new Set());
          iosKesinYok.get(o.ios.id).add(ulke);
        }
      }
      if (basarili === ulkeler.length) {
        for (const o of Object.values(db.oyunlar)) if (o.ios?.artist === id) iosTam.add(o.ios.id);
      }
      log(`  ${y.ad} (${id}) tamam (${basarili}/${ulkeler.length} ülke)`);
    }
  });
}

async function appleKelimeler() {
  log('== Apple: anahtar kelime aramaları');
  const kelimeler = HIZLI ? cfg.anahtar_kelimeler.slice(0, 2) : cfg.anahtar_kelimeler;
  const isler = kelimeler.flatMap((k) => cfg.arama_ulkeleri.map((ulke) => ({ k, ulke })));
  // Liste değiştiyse dünkü imleç anlamını yitirir; baştan başla.
  if (db.imlec.apple_kelime_n !== isler.length) { db.imlec.apple_kelime = 0; db.imlec.apple_kelime_n = isler.length; }
  await sirayla('apple_kelime', isler, async ({ k, ulke }) => {
    {
      const r = await apple(`https://itunes.apple.com/search?term=${encodeURIComponent(k)}&entity=software&limit=200&country=${ulke}`);
      if (!r) return;
      const sessiz = yeniCiftMi('a', k, ulke);
      let n = 0;
      for (const a of r) {
        if (!oyunMu(a) || !puzzleCasualMi(a)) continue;
        if (gunFarki(tarih(a.releaseDate)) > A.anahtar_kelime_en_fazla_gun) continue;
        if (idx.ios.has(String(a.trackId))) continue; // zaten biliniyor, ülke kontrolü aşağıda
        const takip = takipApple.get(a.artistId) || null;
        const o = iosUygula(a, ulke, { takip, kaynak: takip ? 'yayinci' : 'kelime' });
        if (yeniOyunlar.has(o.key) && !o.takip && !ILK_CALISMA) {
          // Sadece yeni ikililerde görülen oyun sessiz; eski bir ikili de bulduysa gerçekten yenidir.
          if (sessiz && !o._eskiCift) o.baslangic_kaydi = true;
          if (!sessiz) { o._eskiCift = true; o.baslangic_kaydi = false; }
        }
        n++;
      }
      log(`  "${k}" (${ulke}): ${n} yeni aday${sessiz ? ' (ilk arama, sessiz)' : ''}`);
    }
  });
}

// Yayıncı kataloğundan gelmeyen (anahtar kelimeyle bulunan) iOS oyunları için ülke kontrolü — toplu sorgu.
async function appleKelimeUlkeleri() {
  const hedef = Object.values(db.oyunlar).filter((o) => o.ios && !iosTam.has(o.ios.id) && !takipApple.has(o.ios.artist) && gunFarki(o.ios.cikis || BUGUN) <= A.radarda_kalma_gunu);
  if (!hedef.length) return;
  log(`== Apple: ${hedef.length} kelime-oyunu için ülke kontrolü`);
  const ulkeler = HIZLI ? ['us', 'ph', 'tr'] : cfg.ulkeler;
  for (let i = 0; i < hedef.length; i += 150) {
    const parca = hedef.slice(i, i + 150);
    let basarili = 0;
    for (const ulke of ulkeler) {
      const r = await apple(`https://itunes.apple.com/lookup?id=${parca.map((o) => o.ios.id).join(',')}&country=${ulke}`);
      if (!r) continue;
      basarili++;
      const burada = new Set();
      for (const a of r.filter((x) => x.wrapperType === 'software')) {
        burada.add(a.trackId);
        const o = db.oyunlar[idx.ios.get(String(a.trackId))];
        if (!iosUlke.has(a.trackId)) iosUlke.set(a.trackId, new Set());
        iosUlke.get(a.trackId).add(ulke);
        if (o && (ulke === 'us' || !o._iosSurumAlindi)) { o._iosSurumAlindi = true; surumKaydet(o, 'ios', { surum: a.version, surum_tarihi: tarih(a.currentVersionReleaseDate), yenilikler: a.releaseNotes }); }
      }
      for (const o of parca) if (!burada.has(o.ios.id)) {
        if (!iosKesinYok.has(o.ios.id)) iosKesinYok.set(o.ios.id, new Set());
        iosKesinYok.get(o.ios.id).add(ulke);
      }
    }
    if (basarili === ulkeler.length) for (const o of parca) iosTam.add(o.ios.id);
  }
}

function iosUlkeleriIsle() {
  for (const o of Object.values(db.oyunlar)) {
    if (!o.ios) continue;
    const var_ = iosUlke.get(o.ios.id);
    const yok = iosKesinYok.get(o.ios.id);
    if (!var_ && !yok) continue; // bu çalışmada bilgi yok, eskisini koru
    const s = new Set(o.ios.ulkeler || []);
    for (const u of var_ || []) s.add(u);
    for (const u of yok || []) if (!var_?.has(u)) s.delete(u);
    o.ios.ulkeler = cfg.ulkeler.filter((u) => s.has(u));
    if (iosTam.has(o.ios.id)) o.ios.ulke_tam = true;
  }
}

// ---------------------------------------------------------------- GOOGLE PLAY
function andBilgiUygula(o, d) {
  o.android = {
    ...(o.android || {}),
    id: d.appId,
    url: `https://play.google.com/store/apps/details?id=${d.appId}`,
    cikis: tarih(d.released) || o.android?.cikis || null,
    ekran: (d.screenshots && d.screenshots[0]) || d.headerImage || d.icon,
    ikon: d.icon,
    aciklama: ilkCumle(d.description || d.summary),
    tur_adi: d.genre,
    pc: ['GAME_PUZZLE', 'GAME_CASUAL'].includes(d.genreId), // Puzzle ya da Casual
    son_detay: BUGUN,
  };
  surumKaydet(o, 'android', { surum: d.version && d.version !== 'VARY' ? d.version : null, surum_tarihi: tarih(d.updated), yenilikler: d.recentChanges });
}

const googleAdaylar = new Map(); // appId -> {takip, kaynak, ozet}
async function googleListeler() {
  log('== Google Play: yayıncı listeleri');
  let yayincilar = cfg.yayincilar;
  if (HIZLI) yayincilar = yayincilar.filter((y) => ['Grand Games', 'Fomo Games', 'Loom Games'].includes(y.ad));
  const isler = yayincilar.flatMap((y) => (y.google || []).map((g) => ({ y, g })));
  await sirayla('google_liste', isler, async ({ y, g }) => {
    {
      const bulunan = new Map();
      const s = await google('search', { term: `pub:"${g}"`, num: 250, country: 'us' });
      for (const a of Array.isArray(s) ? s : []) if (normYayinci(a.developer) === normYayinci(g)) bulunan.set(a.appId, a);
      if (!/^\d+$/.test(g)) {
        const d = await google('developer', { devId: g, num: 200, country: 'us' });
        for (const a of Array.isArray(d) ? d : []) bulunan.set(a.appId, a);
      }
      for (const [id] of bulunan) googleAdaylar.set(id, { takip: y.ad, kaynak: 'yayinci' });
      log(`  ${y.ad} / "${g}": ${bulunan.size} oyun`);
    }
  });
  // Takipteki yayıncıların son 1 yıldaki iOS oyunlarının Android karşılığı (çoğunlukla aynı paket adı)
  for (const o of Object.values(db.oyunlar)) {
    if (!o.takip || !o.ios?.paket || o.android || googleAdaylar.has(o.ios.paket)) continue;
    if (gunFarki(o.ios.cikis || BUGUN) > A.radarda_kalma_gunu || o._andDenendi) continue;
    googleAdaylar.set(o.ios.paket, { takip: o.takip, kaynak: 'yayinci', kopru: o.key });
  }

  log('== Google Play: anahtar kelime aramaları');
  const kelimeler = HIZLI ? cfg.anahtar_kelimeler.slice(0, 2) : cfg.anahtar_kelimeler;
  const kIsler = kelimeler.flatMap((k) => cfg.arama_ulkeleri.map((ulke) => ({ k, ulke })));
  if (db.imlec.google_kelime_n !== kIsler.length) { db.imlec.google_kelime = 0; db.imlec.google_kelime_n = kIsler.length; }
  await sirayla('google_kelime', kIsler, async ({ k, ulke }) => {
    {
      const s = await google('search', { term: k, num: 100, country: ulke });
      if (!Array.isArray(s)) return;
      const sessiz = yeniCiftMi('g', k, ulke);
      let n = 0;
      for (const a of s) {
        if (idx.and.has(a.appId) || db.reddedilen[a.appId] || googleAdaylar.has(a.appId)) continue;
        const takip = takipGoogle.get(normYayinci(a.developer)) || null;
        // Yeni bir ikilide ilk kez görülen (takip dışı) uygulama: detayına bakmadan "görüldü" say (sessiz).
        if (sessiz && !takip) { sessizGoogle.add(a.appId); continue; }
        sessizGoogle.delete(a.appId);
        googleAdaylar.set(a.appId, { takip, kaynak: takip ? 'yayinci' : 'kelime', kelime: true });
        n++;
      }
      log(`  "${k}" (${ulke}): ${n} yeni aday${sessiz ? ' (ilk arama, sessiz)' : ''}`);
    }
  });
}

async function googleDetaylar() {
  // 1) yeni adaylar  2) bilinen oyunların günlük yenilemesi (sürüm takibi için)
  const is = [];
  // Detay sorgusu hafızada olmayan (Android tarafı bilinmeyen) oyunlar için yapılır; Google'a yükü azaltır.
  for (const [id, c] of googleAdaylar) if (!idx.and.has(id)) is.push({ id, c, yeni: true });
  // Tek istisna, Güncellemeler sekmesi için: takip listesindeki yayıncıların son 1 yılda çıkan Android oyunlarının
  // sürümü yenilenir — günde en fazla google_takip_surum_en_fazla (150) sorgu, en uzun süredir bakılmayan önce.
  const surumIs = Object.values(db.oyunlar)
    .filter((o) => o.takip && o.android?.id && gunFarki(o.android.cikis || '2000-01-01') <= 365 && o.android.son_detay !== BUGUN)
    .sort((a, b) => (a.android.son_detay || '').localeCompare(b.android.son_detay || ''))
    .slice(0, HIZLI ? 5 : (A.google_takip_surum_en_fazla ?? 150));
  for (const o of surumIs) is.push({ id: o.android.id, o, yeni: false });
  // Önce yeni adaylar, sonra en uzun süredir bakılmayanlar — böylece yarım kalan iş ertesi gün kaldığı yerden sürer.
  is.sort((a, b) => (b.yeni - a.yeni) || ((a.oncelik || 0) - (b.oncelik || 0)) ||
    (a.o?.android.son_detay || '').localeCompare(b.o?.android.son_detay || ''));
  const sinir = HIZLI ? 40 : A.google_en_fazla_detay;
  log(`== Google Play: ${is.length} uygulama detayı (en fazla ${sinir})`);
  let i = 0;
  for (const it of is.slice(0, sinir)) {
    if (atlandi.google || sureDoldu()) break;
    if (++i % (HIZLI ? 10 : 100) === 0) log(`  ${i}/${Math.min(is.length, sinir)}`);
    const d = await google('app', { appId: it.id, country: 'us', lang: 'en' });
    if (d === 'yok') {
      if (it.yeni && it.c.kopru) db.oyunlar[it.c.kopru]._andDenendi = true;
      if (it.yeni && !it.c.kopru) db.reddedilen[it.id] = BUGUN;
      continue;
    }
    if (!d) continue;
    if (it.yeni) {
      const oyun = /^GAME_/.test(d.genreId || '');
      const pc = ['GAME_PUZZLE', 'GAME_CASUAL'].includes(d.genreId);
      const cikis = tarih(d.released);
      if (!oyun || (it.c.kelime && !it.c.takip && (!pc || !cikis || gunFarki(cikis) > A.anahtar_kelime_en_fazla_gun))) {
        db.reddedilen[it.id] = BUGUN;
        continue;
      }
      if (it.c.kopru && kucuk(d.title) && normAd(d.title) !== normAd(db.oyunlar[it.c.kopru].ad) && normYayinci(d.developer) !== normYayinci(db.oyunlar[it.c.kopru].yayinci)) {
        // aynı paket adı ama farklı oyun gibi görünüyor — ayrı tut
        it.c.kopru = null;
      }
      const o = it.c.kopru ? db.oyunlar[it.c.kopru]
        : oyunAlYaDaOlustur({ andId: d.appId, paket: d.appId, ad: d.title, grup: it.c.takip || d.developer, yayinci: d.developer, takip: it.c.takip, kaynak: it.c.kaynak });
      andBilgiUygula(o, d);
      indeksle(o);
      if (d.available !== false) { o._andUlke = new Set(['us']); } else { o._andYok = new Set(['us']); }
    } else {
      andBilgiUygula(it.o, d);
      if (d.available === true) (it.o._andUlke ||= new Set()).add('us');
      else if (d.available === false) (it.o._andYok ||= new Set()).add('us');
    }
  }
}

// Android ülke kontrolü: sadece aşaması belirsiz/soft olan ve iOS tarafı zaten global olmayan oyunlar.
async function googleUlkeler() {
  const hedef = Object.values(db.oyunlar).filter((o) => {
    if (!o.android) return false;
    if (gunFarki(o.android.cikis || BUGUN) > A.radarda_kalma_gunu) return false;
    if ((o.ios?.ulkeler || []).length >= A.global_icin_en_az_ulke && o.ios.ulkeler.includes('us')) return false;
    return o.asama !== 'global' || yeniOyunlar.has(o.key);
  }).sort((a, b) => (b.android.cikis || '').localeCompare(a.android.cikis || ''));
  let butce = HIZLI ? 30 : A.google_en_fazla_ulke_kontrolu;
  log(`== Google Play: ${hedef.length} oyun için ülke kontrolü (en fazla ${butce} istek)`);
  for (const o of hedef) {
    // yok_tarih: o ülkede en son ne zaman "yok" görüldü — kalıcı, böylece yarım kalan kontrol ertesi gün sürer.
    const yokT = (o.android.yok_tarih ||= {});
    const bilinen = new Set(o.android.ulkeler || []);
    for (const u of o._andUlke || []) { bilinen.add(u); delete yokT[u]; }
    for (const u of o._andYok || []) if (!bilinen.has(u)) yokT[u] = BUGUN;
    // Var olduğu bilinen ülkeler tekrar sorulmaz. Önce hiç sorulmamışlar, sonra en eski sorulanlar.
    const sor = cfg.ulkeler.filter((u) => !bilinen.has(u) && yokT[u] !== BUGUN)
      .sort((a, b) => (yokT[a] || '').localeCompare(yokT[b] || ''));
    for (const u of sor) {
      if (butce <= 0 || atlandi.google || sureDoldu()) break;
      butce--;
      const d = await google('app', { appId: o.android.id, country: u, lang: 'en' });
      if (!d) continue;
      if (d !== 'yok' && d.available) { bilinen.add(u); delete yokT[u]; } else yokT[u] = BUGUN;
    }
    o.android.ulkeler = cfg.ulkeler.filter((u) => bilinen.has(u));
    if (cfg.ulkeler.every((u) => bilinen.has(u) || yokT[u])) o.android.ulke_tam = true;
    if (butce <= 0 || sureDolduMu) break;
  }
}

// ---------------------------------------------------------------- aşama hesaplama
function asamalariHesapla() {
  let degisim = 0;
  for (const o of Object.values(db.oyunlar)) {
    const ulkeler = cfg.ulkeler.filter((u) => o.ios?.ulkeler?.includes(u) || o.android?.ulkeler?.includes(u));
    // Aşama ancak en az bir platformun bütün ülkeleri sorgulandıysa hesaplanır (yarım bilgiyle sahte olay üretmemek için).
    const bilgiVar = o.ios?.ulke_tam || o.android?.ulke_tam;
    if (!bilgiVar) continue;
    if (!ulkeler.length) { o.ulkeler = []; continue; } // hiçbir ülkede yok (kaldırılmış olabilir) — aşamayı değiştirme
    const n = ulkeler.length;
    const asama = n >= A.global_icin_en_az_ulke && (!A.global_icin_us_sart || ulkeler.includes('us')) ? 'global' : 'soft';
    o.ulkeler = ulkeler;
    const son = o.ulke_gecmis[0];
    if (!son || son.n !== n) { o.ulke_gecmis.unshift({ t: BUGUN, n }); o.ulke_gecmis = o.ulke_gecmis.slice(0, 30); }
    o.cikis = [o.ios?.cikis, o.android?.cikis].filter(Boolean).sort()[0] || null;
    if (!o.asama) {
      o.asama = o.ilk_asama = asama;
      // İlk çalışma sadece başlangıç kaydıdır: o gün bulunan oyunlar hafızaya alınır ama radarda gösterilmez.
      // Sonradan ilk kez bulunan ama mağazada uzun süredir olan oyunlar da (örn. listeye yeni eklenen yayıncının eski oyunları) sessizce kaydedilir.
      // Gürültü filtresi: radara yalnızca son 30 günde çıkmış ve Puzzle/Casual kategorisindeki yeni oyunlar düşer.
      const eski = !o.cikis || gunFarki(o.cikis) > A.yeni_sayilma_gunu;
      if (o.baslangic_kaydi || eski || !pcMi(o)) { o.baslangic_kaydi = true; o.olay_tarihi = null; }
      else { o.olay_tarihi = BUGUN; degisim++; }
    } else if (o.asama === 'soft' && asama === 'global') {
      o.asama = 'global';
      o.global_tarihi = BUGUN;
      o.olay_tarihi = BUGUN;
      degisim++;
      log(`  ★ Global'e çıktı: ${o.ad} (${n} ülke)`);
    } else if (o.asama === 'global' && asama === 'soft' && n <= 3) {
      // nadir: global oyun ülkelerden çekildiyse soft'a geri al ama olay üretme
      o.asama = 'soft';
    }
    o.tur = turBul(o.ad, o.ios?.aciklama || o.android?.aciklama);
  }
  return degisim;
}

function guncellemeleriIsle() {
  for (const g of surumDegisti) {
    const { o } = g;
    if (!o.takip) continue; // sadece takip listesindeki yayıncılar
    const k = `${o.key}|${g.p}|${g.yeni}`;
    if (db.guncellemeler.some((x) => x.id === k)) continue;
    db.guncellemeler.unshift({
      id: k, key: o.key, p: g.p, eski: g.eski, yeni: g.yeni,
      tarih: g.surum_tarihi || BUGUN, goruldu: BUGUN, not: g.yenilikler, sinif: notSinifi(g.yenilikler),
    });
  }
  db.guncellemeler = db.guncellemeler.filter((g) => gunFarki(g.goruldu) <= 120);
}

// ---------------------------------------------------------------- galeri verisi
function siteVerisiYaz() {
  const radar = [];
  for (const o of Object.values(db.oyunlar)) {
    if (!o.asama || !o.olay_tarihi) continue;
    if (gunFarki(o.olay_tarihi) > A.radarda_kalma_gunu) continue;
    // Sessiz kaydedilen oyunun tek olayı "global'e çıktı" olabilir.
    if (o.baslangic_kaydi && !o.global_tarihi) continue;
    if (!pcMi(o)) continue; // radar yalnızca Puzzle/Casual
    const etiket = o.global_tarihi ? 'global_cikti' : o.asama === 'soft' ? 'soft' : 'dogrudan_global';
    radar.push({
      k: o.key, ad: o.ad, yayinci: o.yayinci, takip: o.takip, kaynak: o.kaynak,
      asama: etiket, tur: o.tur || 'Diğer',
      ekran: o.ios?.ekran || o.android?.ekran, ikon: o.ios?.ikon || o.android?.ikon,
      aciklama: o.ios?.aciklama || o.android?.aciklama || '',
      ulkeler: o.ulkeler || [], ilk: o.ilk_gorulme, olay: o.olay_tarihi, cikis: o.cikis, global_tarihi: o.global_tarihi,
      ios: o.ios?.url || null, android: o.android?.url || null,
      ios_ulke: o.ios?.ulkeler || null, and_ulke: o.android?.ulkeler || null,
    });
  }
  radar.sort((a, b) => b.olay.localeCompare(a.olay) || (b.cikis || '').localeCompare(a.cikis || ''));

  // Güncellemeler: aynı gün aynı oyunun iOS+Android güncellemeleri tek kartta
  const gun = [];
  const birlesik = new Map();
  for (const g of db.guncellemeler) {
    if (gunFarki(g.goruldu) > A.guncelleme_gosterme_gunu) continue;
    const o = db.oyunlar[g.key];
    if (!o) continue;
    const b = `${g.key}|${g.goruldu}`;
    if (birlesik.has(b)) {
      const x = birlesik.get(b);
      x.platform.push(g.p);
      if (g.sinif === 'onemli' || (g.sinif === 'normal' && x.sinif === 'rutin')) x.sinif = g.sinif;
      if ((g.not || '').length > (x.not || '').length) x.not = g.not;
      x.surumler.push({ p: g.p, eski: g.eski, yeni: g.yeni });
      continue;
    }
    const x = {
      k: g.key, ad: o.ad, yayinci: o.yayinci, takip: o.takip,
      ekran: o.ios?.ekran || o.android?.ekran, platform: [g.p], surumler: [{ p: g.p, eski: g.eski, yeni: g.yeni }],
      tarih: g.tarih, goruldu: g.goruldu, not: g.not || '', sinif: g.sinif,
      ios: o.ios?.url || null, android: o.android?.url || null,
    };
    birlesik.set(b, x);
    gun.push(x);
  }

  const veri = {
    tarih: db.son_calisma || BUGUN,
    olusturma: new Date().toISOString(),
    ulkeler: cfg.ulkeler,
    turler: Object.keys(cfg.turler),
    radar,
    guncellemeler: gun,
    diger_radarlar: cfg.diger_radarlar,
    meta_yayincilar: cfg.yayincilar.map((y) => ({
      ad: y.ad,
      url: `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=keyword_unordered&q=${encodeURIComponent(y.ad)}`,
    })),
    durum: db.calismalar[0] || null,
    hafizadaki_oyun: Object.keys(db.oyunlar).length,
    ilk_calisma_tarihi: db.calismalar.length ? db.calismalar[db.calismalar.length - 1].tarih : null,
  };
  fs.mkdirSync(path.dirname(SITE_VERI), { recursive: true });
  fs.writeFileSync(SITE_VERI, JSON.stringify(veri));
  log(`Galeri verisi yazıldı: ${radar.length} radar kartı, ${gun.length} güncelleme kartı`);
}

function dbYaz() {
  for (const o of Object.values(db.oyunlar)) {
    for (const k of Object.keys(o)) if (k.startsWith('_') && k !== '_andDenendi') delete o[k];
  }
  // reddedilenler listesini makul boyutta tut (180 gün)
  for (const [k, t] of Object.entries(db.reddedilen)) if (gunFarki(t) > 180) delete db.reddedilen[k];
  fs.mkdirSync(path.dirname(DB_YOLU), { recursive: true });
  fs.writeFileSync(DB_YOLU, JSON.stringify(db, null, 0).replace(/},"/g, '},\n"'));
}

// ---------------------------------------------------------------- ana akış
async function adim(ad, fn) {
  try { await fn(); } catch (e) { log(`!! "${ad}" adımında beklenmeyen hata, atlanıyor:`, e.stack || e.message); }
}

// Detayı alınamayan Google adaylarını yarına sakla.
function bekleyenleriSakla() {
  const yeni = {};
  for (const [id, c] of googleAdaylar) {
    if (idx.and.has(id) || db.reddedilen[id]) continue;
    if (c.kopru && (!db.oyunlar[c.kopru] || db.oyunlar[c.kopru]._andDenendi || db.oyunlar[c.kopru].android)) continue;
    yeni[id] = { takip: c.takip, kaynak: c.kaynak, ...(c.kelime ? { kelime: true } : {}), ...(c.kopru ? { kopru: c.kopru } : {}) };
  }
  db.bekleyen_android = yeni;
}

let bitti = false, simdikiAdim = null;
function bitir(zorla = false) {
  if (bitti) return;
  bitti = true;
  iosUlkeleriIsle();
  // Yalnızca yeni ikililerde görülen Google uygulamaları "görüldü" olarak işaretlenir; yarın yeni sayılmazlar.
  for (const id of sessizGoogle) if (!googleAdaylar.has(id) && !idx.and.has(id)) db.reddedilen[id] = BUGUN;
  bekleyenleriSakla();
  const degisim = asamalariHesapla();
  if (!HAFIZA_BOS) guncellemeleriIsle(); // ilk gün "önceki sürüm" yok; güncellemeler ikinci günden itibaren
  // Başlangıç kaydı yarım kaldıysa (süre doldu / kaynak atlandı / bekleyen iş var) yarın da başlangıç modunda devam et.
  if (ILK_CALISMA) db.baslangic_suruyor = !!(atlandi.apple || atlandi.google || sureDolduMu || zorla || Object.keys(db.bekleyen_android).length);
  db.son_calisma = BUGUN;
  db.calismalar.unshift({
    tarih: BUGUN, sure_dk: +((Date.now() - BASLANGIC) / 60000).toFixed(1),
    yeni_oyun: yeniOyunlar.size, asama_degisimi: degisim, guncelleme: surumDegisti.filter((g) => g.o.takip).length,
    apple_atlandi: atlandi.apple, google_atlandi: atlandi.google, sure_doldu: sureDolduMu, zorla_bitti: zorla,
    bekleyen_android: Object.keys(db.bekleyen_android).length, ...istatistik,
  });
  db.calismalar = db.calismalar.slice(0, 60);
  dbYaz();
  siteVerisiYaz();
  log(zorla ? 'Zorla kaydedildi.' : 'Bitti.', JSON.stringify(db.calismalar[0]));
}

// Son 30 günde taramaların harcadığı tahmini Actions dakikası (her çalışmaya kurulum/kayıt için +3 dk eklenir).
function son30GunDakika() {
  return db.calismalar.filter((c) => gunFarki(c.tarih) < 30 && !c.butce_atlandi)
    .reduce((t, c) => t + Math.ceil((c.sure_dk || 0) + 3), 0);
}

async function main() {
  if (SADECE_SITE) { siteVerisiYaz(); return; }
  // Yedek tetik (08:17): o gün tarama zaten yapıldıysa hiçbir şeye dokunmadan çık.
  if (process.env.RADAR_YEDEK && db.son_calisma === BUGUN) { log('Yedek tetik: bugünkü tarama zaten yapılmış, çıkılıyor.'); return; }
  if (process.env.RADAR_YEDEK) log('Yedek tetik: asıl tarama bugün çalışmamış, şimdi yapılıyor.');
  const harcanan = son30GunDakika();
  const tavan = A.son_30_gun_en_fazla_dakika ?? 1500; // 0 = kapalı
  if (!HIZLI && tavan > 0 && harcanan + SURE_SINIRI_DK + 10 > tavan) {
    log(`!! Son 30 günde ~${harcanan} dk harcanmış; bugünkü tarama ${tavan} dk tavanını aşabileceği için ATLANDI.`);
    db.calismalar.unshift({ tarih: BUGUN, sure_dk: 0, butce_atlandi: true, son_30_gun_dk: harcanan });
    db.calismalar = db.calismalar.slice(0, 60);
    dbYaz(); siteVerisiYaz();
    return;
  }
  log(`Puzzle Radar başlıyor — ${BUGUN}, süre sınırı ${SURE_SINIRI_DK} dk, son 30 gün ~${harcanan} dk${ILK_CALISMA ? ' (başlangıç kaydı: bulunan oyunlar "yeni" sayılmaz)' : ''}${HIZLI ? ' [HIZLI DENEME]' : ''}`);
  // Bekçi: sınır dolduktan sonra takılan bir istek olursa, eldekini kaydedip çık.
  setTimeout(() => {
    log(`!! Bekçi: sınırdan ${BEKCI_SN} sn sonra hâlâ bitmedi, eldeki sonuçlar kaydedilip çıkılıyor.`);
    sureDolduMu = true;
    if (simdikiAdim) db.imlec.adim = simdikiAdim;
    try { bitir(true); } catch (e) { console.error(e); }
    process.exit(0);
  }, SURE_SINIRI_DK * 60000 + BEKCI_SN * 1000).unref();
  // dünden kalan, henüz detayı alınmamış Google adayları
  for (const [id, c] of Object.entries(db.bekleyen_android)) if (!idx.and.has(id) && !db.reddedilen[id]) googleAdaylar.set(id, c);
  // Adımlar: dün süre hangi adımda dolduysa bugün o adımdan başlanır, sonra sırayla döner.
  const ADIMLAR = [
    ['Apple yayıncılar', appleYayincilar], ['Apple kelimeler', appleKelimeler], ['Apple kelime ülkeleri', appleKelimeUlkeleri],
    ['Google listeler', googleListeler], ['Google detaylar', googleDetaylar], ['Google ülkeler', googleUlkeler],
  ];
  const bas = Math.max(0, ADIMLAR.findIndex(([ad]) => ad === db.imlec.adim));
  if (bas) log(`(Dün süre "${ADIMLAR[bas][0]}" adımında dolmuştu, bugün oradan başlanıyor.)`);
  db.imlec.adim = null;
  for (let i = 0; i < ADIMLAR.length; i++) {
    const [ad, fn] = ADIMLAR[(bas + i) % ADIMLAR.length];
    if (sureDoldu()) { db.imlec.adim = ad; break; }
    simdikiAdim = ad;
    await adim(ad, fn);
    if (sureDolduMu) { db.imlec.adim = ad; break; }
  }
  bitir();
}

main()
  .catch((e) => { console.error('Beklenmeyen hata:', e); try { siteVerisiYaz(); } catch {} })
  .finally(() => process.exit(0)); // askıda kalan bağlantılar programı açık tutmasın
