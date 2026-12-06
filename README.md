# Trisakti Route Lab — Google Maps

Aplikasi eksperimen rute responden dengan impor workbook, kamus koordinat opsional, batch, audit moda, dan peta Google. Perhitungan aktual memakai Routes API dan, bila koordinat asal kosong, Geocoding API. Tujuan awal adalah titik perkiraan Trisakti yang dapat dikoreksi. Mode Simulasi terpisah memakai data sintetis.

## Menjalankan

1. Aktifkan **Routes API** dan **Geocoding API** di proyek Google Cloud lo. Aktifkan **Maps JavaScript API** jika ingin peta interaktif. Periksa billing, pembatasan key, dan kuota proyek.
2. Di AI Studio, gunakan proyek **Build** dengan runtime Node. Bawa isi proyek ini sebagai sumber aplikasi, dengan `package.json` di root. Jika editor menyediakan impor sumber/repo, pilih jalur itu. Untuk menjalankan lewat terminal, gunakan Node 22 ke atas, `npm ci` dan `npm run dev`. Server Express memakai `PORT` (bawaan 3000), dengan Vite sebagai middleware.
3. Untuk eksperimen pribadi, gunakan proyek AI Studio privat. Isi `GOOGLE_MAPS_API_KEY` di **Settings → Secrets**, atau masukkan key di **Hitung rute → API key Google Maps sesi ini**. Key sesi berada di memori tab dan mengalahkan key default. Jangan memakai resolusi key melalui Gemini chat. Pada deployment publik, biarkan key default server kosong sampai akses endpoint dibatasi untuk pengguna berizin.
4. Opsional untuk garis rute pada peta, isi `GOOGLE_MAPS_BROWSER_KEY` dengan key browser terpisah yang dibatasi ke **Maps JavaScript API** dan origin Preview/deployment. Key ini dikirim ke browser. Jangan gunakan key server sebagai key browser. Restart Preview setelah mengubah environment.
5. Impor workbook, klik **Lanjut ke pengaturan**, periksa tujuan serta waktu WIB, dan uji 5–10 grup. Hasil parsial muncul selama batch berlangsung. Gunakan tab yang sama untuk melanjutkan. Ulangi uji cakupan dengan rute yang sengaja mencakup KRL, MRT, LRT Jakarta, LRT Jabodebek, dan TransJakarta.
6. Saat Google mengembalikan batas kuota, batch berhenti dan progres yang sudah tampil tetap ada di tab itu. Periksa kuota, reset, atau billing di Google Cloud. Ganti key sesi secara manual bila perlu mengganti kredensial milik akun/proyek yang sah, lalu lanjutkan setelah akses pulih. Beberapa key dalam proyek yang sama tidak memberi kuota tambahan. Tidak ada kumpulan key atau failover otomatis.

## Perilaku hasil

- Operator dan koridor yang diketahui dibandingkan dengan data survei. Ride-hailing ambigu memakai jaringan sepeda motor. Layanan mobil yang disebut eksplisit tetap memakai mobil. Asumsi disimpan bersama moda asli.
- Untuk jawaban angkutan umum tanpa operator, planner menilai alternatif yang dikembalikan Google Routes. Ia memprioritaskan TransJakarta untuk asal di DKI dan layanan rel untuk asal di luar DKI jika tersedia. Rute yang dipilih diberi keterangan asumsi. Moda yang disebut jelas tetap dipakai.
- Jika kolom asal routing kosong, planner dapat memakai wilayah administratif yang disebut jelas di jawaban mentah sebagai lokasi perkiraan. Lokasi nonspesifik seperti “Rumah” atau nama yang bisa merujuk ke kota dan kabupaten tetap masuk review.
- Saat jarak jalan kaki antardua layanan transit hilang, mesin mencoba mengukur ulang dari titik turun ke titik naik berikutnya. Jika respons yang cocok sudah memberi total rute, total itu boleh digunakan dengan catatan bahwa rincian segmen masih kosong. Untuk layanan berbeda, jarak yang ditemukan tampil sebagai kandidat alternatif. Jika hanya sebagian perjalanan tersedia, jaraknya tetap parsial.
- Untuk membuka hasil lama, pilih **Impor backup sesi** dan buka JSON berisi `dataset`, `scenario`, dan `results`. **Hitung ulang perlu review** hanya mencoba kembali baris yang lolos pemeriksaan awal dan belum memiliki jarak lengkap. Gunakan pengaturan batch untuk membatasi jumlah permintaan. Backup sumber tetap menjadi pembanding selama sesi.
- Tanggal dan jam skenario dipakai untuk transit dalam cakupan yang didukung Google. Mode nontransit memakai estimasi standar rute tanpa model lalu lintas. Waktu tunggu transit adalah perkiraan dari waktu naik dan durasi akses yang diberikan Google.
- Google Geocoding dipanggil hanya untuk grup yang koordinat asalnya kosong. Nama pencarian bisa menghasilkan titik wakil atau POI. Verifikasi titik asal sebelum memakai hasil.
- **Ekspor hasil Excel** menghasilkan `Audit_Routing_Trisakti.xlsx` dengan Ringkasan, Per Responden, dan Segmen Rute. Kolom tambahan mencatat jarak parsial, jarak kandidat, kategori awal, dan asumsi moda. Detail jaringan disertakan hanya jika pengguna memilih **Sertakan detail rute yang berizin ekspor**. Hasil aktual tetap berada di memori sesi browser. Jangan tutup Preview yang belum diamankan.
- Colab, Apps Script, Drive, mesin OTP/Valhalla dan key Gemini tidak dibutuhkan.

## Pemeriksaan

```bash
npm ci
npm test
npm run build
```
