/* Sispala UI internationalization: English (default/fallback) and Bahasa Indonesia. */
(function () {
  'use strict';

  const STORAGE_KEY = 'sispala-lang';
  const SUPPORTED = ['en', 'id'];
  const LEGACY_SOURCE_TO_EN = {
    'BUNYIKAN ALARM (CH 1)': 'TURN ON ALARM (CH 1)',
    'BUNYIKAN SIRINE (CH 2)': 'TURN ON SIREN (CH 2)',
    'Mulai': 'Start',
    'Selesai': 'End',
    'Semua rekaman': 'All recordings',
    'Dengan deteksi': 'With detections',
    'Tanpa deteksi': 'Without detections',
    'Optimisasi Peran Aktif Masyarakat dalam Meningkatkan Keamanan Lingkungan melalui Teknologi Adaptif CCTV dan Alarm SOS di Desa Jaten, Kecamatan Karanganyar': 'Optimizing Active Community Roles in Improving Environmental Security through Adaptive CCTV and SOS Alarm Technology in Jaten Village, Karanganyar District',
    'Optimalisasi Peran Aktif Masyarakat dalam Meningkatkan Keamanan Lingkungan melalui Teknologi Adaptif CCTV dan Alarm SOS di Desa Jaten, Kecamatan Karanganyar': 'Optimizing Active Community Roles in Improving Environmental Security through Adaptive CCTV and SOS Alarm Technology in Jaten Village, Karanganyar District',
    '0.5x': '0.5x',
    '1.25x': '1.25x',
    '1.5x': '1.5x',
    '2x': '2x',
    '4x': '4x',
    '8x': '8x',
    '10x': '10x',
    'Select a date, then tap hour.': 'Select a date, then tap hour.',
    'AUTO-CLEANUP STATUS & LOGS': 'AUTO-CLEANUP STATUS & LOGS',
    'Timestamp': 'Timestamp',
    'Pilih minimal satu kamera.': 'Select at least one camera.',
    'Audio library': 'Audio library',
    'Playback & filter': 'Playback & filters',
    'Penyesuaian': 'Adjustments',
    'Tutup filter': 'Close filters',
    'Hari ini (Today)': 'Today',
    'Kemarin (Yesterday)': 'Yesterday',
    '7 hari terakhir': 'Last 7 days',
    '30 hari terakhir': 'Last 30 days',
    'Rentang khusus': 'Custom range',
    'Memuat library audio...': 'Loading audio library...',
    'Tambah objek deteksi...': 'Add detection object...',
    'Muat lebih banyak riwayat': 'Load more history',
    'Memuat riwayat aktivitas...': 'Loading activity history...',
    'Memuat data log...': 'Loading log data...',
    'Cari username, aksi, detail, IP...': 'Search username, action, detail, IP...',
    'Cari username...': 'Search username...',
    'Memuat daftar pengguna...': 'Loading users...',
    'Memuat rekaman...': 'Loading recordings...',
    'Memuat...': 'Loading...',
    'Klik untuk mengurutkan Waktu': 'Click to sort by Time',
    'Klik untuk mengurutkan Username': 'Click to sort by Username',
    'Klik untuk mengurutkan Role': 'Click to sort by Role',
    'Klik untuk mengurutkan Action': 'Click to sort by Action',
    'Klik untuk mengurutkan Detail': 'Click to sort by Detail',
    'Semua aksi': 'All actions',
    'Autentikasi': 'Authentication',
    'Navigasi tampilan': 'View navigation',
    'Alarm & sirine': 'Alarm & siren',
    'Manajemen akun': 'Account management',
    'Sistem & ekspor': 'System & export',
    'Dosen Pembimbing': 'Academic Supervisors',
    'Tim Mahasiswa (9 Anggota)': 'Student Team (9 Members)',
    'Contact Person (Hubungi Kami)': 'Contact Person (Contact Us)',
    'Lokasi Implementasi': 'Implementation Location',
    'Desa Jaten, Kecamatan Karanganyar': 'Jaten Village, Karanganyar District',
    'Tutup': 'Close',
    'Filter rekaman': 'Recording filters',
    'Rentang tanggal': 'Date range',
    'Pilih file untuk diputar': 'Select a file to play',
    'Tanggal mulai': 'Start date',
    'Jam mulai': 'Start time',
    'Tanggal selesai': 'End date',
    'Jam selesai': 'End time',
    'Filter deteksi': 'Detection filter',
    'Tambah objek deteksi': 'Add detection object',
    'Item per halaman': 'Items per page',
    'Urutkan': 'Sort',
    'Urutkan rekaman': 'Sort recordings',
    'Waktu rekaman': 'Recording time',
    'Kamera': 'Camera',
    'Nama file': 'Filename',
    'Ukuran file': 'File size',
    'Ubah arah urutan': 'Change sort direction',
    'Username atau Password salah': 'Username or Password is incorrect',
    'Username dan Password wajib diisi.': 'Username and Password are required.',
    'Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.': 'Too many login attempts. Try again in a few minutes.',
    'Akun guest belum tersedia.': 'Guest account is not available.',
    'Sesi berakhir. Silakan login kembali.': 'Session expired. Please log in again.',
    'Data tidak lengkap.': 'Incomplete data.',
    'Role tidak valid! Harus admin atau guest.': 'Invalid role! Must be admin or guest.',
    'Username sudah terdaftar!': 'Username is already registered!',
    'Username harus 3-32 karakter (huruf, angka, titik, garis bawah, atau strip).': 'Username must be 3-32 characters (letters, numbers, dot, underscore, or hyphen).',
    'Target username harus diisi.': 'Target username is required.',
    'Role tidak valid!': 'Invalid role!',
    'Tidak dapat menurunkan superadmin terakhir.': 'Cannot demote the last superadmin.',
    'Username tidak boleh kosong': 'Username cannot be empty',
    'Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif!': 'You cannot delete your own active account!',
    'Akun tidak ditemukan': 'Account not found',
    'Superadmin terakhir tidak dapat dihapus.': 'The last superadmin cannot be deleted.',
    'File audio alarm tidak ditemukan.': 'Alarm audio file not found.',
    'File audio sirine tidak ditemukan.': 'Siren audio file not found.',
    'Filename tidak valid.': 'Invalid filename.',
    'Channel tidak valid.': 'Invalid channel.',
    'File audio tidak ditemukan di server.': 'Audio file not found on the server.',
    'Gagal memulai pemutar audio di server.': 'Failed to start the audio player on the server.',
    'Tidak ada broadcast yang sedang berjalan.': 'No broadcast is currently running.',
    'Broadcast sudah di-pause.': 'Broadcast is already paused.',
    'Broadcast tidak sedang di-pause.': 'Broadcast is not paused.',
    'Tidak ada broadcast yang aktif.': 'No active broadcast.',
    'Gagal mengunggah file.': 'Failed to upload file.',
    'Format JSON tidak valid.': 'Invalid JSON.',
    'Gagal mengubah password.': 'Failed to change password.',
    'Akun berhasil dihapus.': 'Account deleted successfully.',
    'Mereset semua filter playback': 'Reset all playback filters',
    'Menekan tombol Export Log': 'Clicked Export Log button',
    'Auto-refresh log diaktifkan (5s)': 'System log auto-refresh enabled (5s)',
    'Auto-refresh log dinonaktifkan': 'System log auto-refresh disabled',
    'Refresh log auto-cleanup storage': 'Refreshed storage auto-cleanup logs',
    'Menekan tombol logout': 'Clicked logout button',
    'Logout dari sesi': 'Logged out of session',
    'Legacy activity record': 'Legacy activity record'
  };

  const ID = {
    // Shell / navigation / header
    'SISPALA WEB CCTV MONITORING': 'PEMANTAUAN CCTV WEB SISPALA',
    'Toggle theme': 'Ganti tema',
    'Dark': 'Gelap',
    'Light': 'Terang',
    'SISPALA LOGIN': 'LOGIN SISPALA',
    'Username': 'Nama Pengguna',
    'Password': 'Kata Sandi',
    'Login': 'Masuk',
    'LOG IN AS GUEST': 'MASUK SEBAGAI TAMU',
    'By: SISPALA': 'Oleh: SISPALA',
    'LOGOUT': 'KELUAR',
    'Language': 'Bahasa',
    'Main navigation': 'Navigasi utama',
    'Live View': 'Tampilan Langsung',
    'Playback': 'Putar Ulang',
    'Storage': 'Penyimpanan',
    'System Logs': 'Log Sistem',
    'Users': 'Pengguna',
    'Activity Logs': 'Log Aktivitas',
    'Audio Library': 'Pustaka Audio',
    'About': 'Tentang',
    'TURN ON ALARM (CH 1)': 'BUNYIKAN ALARM (CH 1)',
    'TURN ON SIREN (CH 2)': 'BUNYIKAN SIRINE (CH 2)',
    'Language select': 'Pilih bahasa',

    // Loading / common
    'Loading recordings...': 'Memuat rekaman...',
    'Loading users...': 'Memuat daftar pengguna...',
    'Loading audio library...': 'Memuat pustaka audio...',
    'Refreshing...': 'Menyegarkan...',

    // Live view
    'Connecting': 'Menghubungkan',
    'Stopped': 'Dihentikan',
    'Live': 'Langsung',
    'Offline': 'Offline',
    'Unsupported': 'Tidak Didukung',
    'Camera fullscreen': 'Layar penuh kamera',
    'Fullscreen (ESC to exit)': 'Layar penuh (ESC untuk keluar)',
    'Exit fullscreen (ESC)': 'Keluar layar penuh (ESC)',
    'ALARM ON!': 'ALARM AKTIF!',
    'SIREN ON!': 'SIRINE AKTIF!',
    'Alarm Channel 1 is sounding.': 'Alarm Channel 1 sedang dibunyikan.',
    'Siren Channel 2 is sounding.': 'Sirine Channel 2 sedang dibunyikan.',
    'Failed to trigger alarm.': 'Gagal memicu alarm.',
    'Failed to connect to the server.': 'Gagal terhubung ke server.',
    'Alarm Channel 1': 'Alarm Channel 1',
    'Siren Channel 2': 'Sirine Channel 2',

    // Login / session
    'Connecting as guest...': 'Menghubungkan sebagai Tamu...',
    'Guest login successful! Loading page...': 'Login Tamu Berhasil! Memuat halaman...',
    'Guest login failed.': 'Gagal login sebagai Tamu.',
    'A network error occurred.': 'Terjadi kesalahan jaringan.',
    'Login failed.': 'Login gagal.',
    'Your session has expired. Please log in again.': 'Sesi Anda telah berakhir. Silakan login kembali.',
    'Your session expired due to inactivity for 30 minutes. Please log in again.': 'Sesi Anda telah berakhir karena tidak ada aktivitas selama 30 menit. Silakan login kembali.',
    'Your session has expired. Please log in again to play recordings.': 'Sesi Anda telah berakhir. Silakan login kembali untuk memutar rekaman.',
    'Access denied for the current role': 'Akses ditolak untuk peran saat ini',
    'Failed to log out, please try again.': 'Gagal melakukan logout, silakan coba lagi.',
    'Username or Password is incorrect': 'Username atau Password salah',
    'Too many login attempts. Try again in a few minutes.': 'Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.',
    'Username and Password are required.': 'Username dan Password wajib diisi.',

    // Playback
    'RECORDING PLAYBACK (NVR)': 'PUTAR ULANG REKAMAN (NVR)',
    'Speed:': 'Kecepatan:',
    '1x Normal': '1x Normal',
    'Prev Event': 'Event Sebelumnya',
    'Next Event': 'Event Berikutnya',
    'Jump to Time': 'Lompat ke Waktu',
    'Jump To Time': 'Lompat ke Waktu',
    'Select a file to play': 'Pilih file untuk diputar',
    'Recording filters': 'Filter rekaman',
    'Filters': 'Filter',
    'Close': 'Tutup',
    'Date Range': 'Rentang Tanggal',
    'Date range': 'Rentang tanggal',
    'Today': 'Hari ini',
    'Yesterday': 'Kemarin',
    'Last 7 days': '7 hari terakhir',
    'Last 30 days': '30 hari terakhir',
    'Custom range': 'Rentang khusus',
    'Start': 'Mulai',
    'End': 'Selesai',
    'Start date': 'Tanggal mulai',
    'Start time': 'Jam mulai',
    'End date': 'Tanggal selesai',
    'End time': 'Jam selesai',
    'Cameras / Streams': 'Kamera / Stream',
    'Select at least one camera.': 'Pilih minimal satu kamera.',
    'Detections': 'Deteksi',
    'Detection filter': 'Filter deteksi',
    'All recordings': 'Semua rekaman',
    'With detections': 'Dengan deteksi',
    'Without detections': 'Tanpa deteksi',
    'Detection Objects': 'Objek Deteksi',
    'Add detection object': 'Tambah objek deteksi',
    'Add detection object...': 'Tambah objek deteksi...',
    'Display': 'Tampilan',
    'Items per page': 'Item per halaman',
    'Apply Filters': 'Terapkan Filter',
    'Reset': 'Atur Ulang',
    'Show Filters': 'Tampilkan Filter',
    'Hide Filters': 'Sembunyikan Filter',
    'Remove filter': 'Hapus filter',
    'Remove filter {name}': 'Hapus filter {name}',
    'Complete start and end dates for the custom range.': 'Lengkapi tanggal mulai dan selesai untuk rentang khusus.',
    'End time must be after start time.': 'Waktu selesai harus setelah waktu mulai.',
    'Active filters:': 'Filter aktif:',
    'Recording index is being built on the server. Try Refresh again shortly.': 'Index rekaman sedang dibangun di server. Coba Refresh beberapa saat lagi.',
    'No recordings match the filters.': 'Tidak ada rekaman yang cocok dengan filter.',
    'Failed to load recordings.': 'Gagal memuat rekaman.',
    'Connection error while loading recordings.': 'Koneksi error saat memuat rekaman.',
    ' (index updating...)': ' (index sedang diperbarui...)',
    ' recordings': ' rekaman',
    '{n} recordings': '{n} rekaman',
    'Page {page} / {pages}': 'Halaman {page} / {pages}',
    'RECORDINGS': 'REKAMAN',
    'Refresh': 'Segarkan',
    'Sort': 'Urutkan',
    'Sort recordings': 'Urutkan rekaman',
    'Recording time': 'Waktu rekaman',
    'Camera': 'Kamera',
    'File size': 'Ukuran file',
    'Change sort direction': 'Ubah arah urutan',
    'Footage: {date}': 'Rekaman: {date}',
    'Footage: -': 'Rekaman: -',
    'Pre-buffered next minute': 'Pra-buffer menit berikutnya',
    'Zoom:': 'Zoom:',
    'Scroll mouse wheel on timeline to zoom in/out': 'Gulir roda mouse pada timeline untuk memperbesar/memperkecil',
    'Legend:': 'Legenda:',
    'Continuous': 'Kontinu',
    'Person': 'Orang',
    'Vehicle': 'Kendaraan',
    'Animal': 'Hewan',
    'Multi-Object': 'Multi-Objek',
    'Other': 'Lainnya',
    'Calendar': 'Kalender',
    'Time': 'Waktu',
    'HH': 'JJ',
    'MM': 'MM',
    'SS': 'DD',
    'Set': 'Atur',
    'Select a date, then tap hour.': 'Pilih tanggal, lalu ketuk jam.',
    'Select hour.': 'Pilih jam.',
    'Select a date first.': 'Pilih tanggal terlebih dahulu.',
    'Select minutes.': 'Pilih menit.',
    'Use HH 1-12, MM 00-59, SS 00-59.': 'Gunakan JJ 1-12, MM 00-59, DD 00-59.',
    'No detection events for this recording date.': 'Tidak ada event deteksi untuk rekaman tanggal ini.',
    'No recording found for that time.': 'Tidak ada rekaman untuk waktu tersebut.',
    'Failed to search for a recording at that time.': 'Gagal mencari rekaman untuk waktu tersebut.',
    'No recording at this hour (jumping to next recording: {time})': 'Tidak ada rekaman di jam ini (Melompat ke rekaman berikutnya: {time})',
    'Exceeds last recording (playing last recording: {time})': 'Melebihi rekaman terakhir (Memutar rekaman terakhir: {time})',
    'Ready: {cam} - {file}': 'Siap: {cam} - {file}',
    'Playing: {cam} - {file}': 'Memutar: {cam} - {file}',
    'Recording {file} is still being written': 'Rekaman {file} sedang berlangsung (belum selesai ditulis)',
    'Recording {file} cannot be played (truncated while camera was offline)': 'Rekaman {file} tidak dapat diputar (terpotong saat kamera offline)',
    'Select a recording to play': 'Pilih rekaman untuk diputar',
    'Sun': 'Min', 'Mon': 'Sen', 'Tue': 'Sel', 'Wed': 'Rab', 'Thu': 'Kam', 'Fri': 'Jum', 'Sat': 'Sab',

    // Storage
    'STORAGE PROJECTION': 'PROYEKSI PENYIMPANAN',
    'Waiting for data...': 'Menunggu data...',
    'Filesystem:': 'Sistem file:',
    'Mount:': 'Mount:',
    'Capacity:': 'Kapasitas:',
    'Used:': 'Terpakai:',
    'Free:': 'Bebas:',
    'Used %:': 'Terpakai %:',
    'Recordings Size:': 'Ukuran Rekaman:',
    'Write Rate:': 'Kecepatan Tulis:',
    'ETA:': 'Perkiraan Waktu:',
    'AUTO-CLEANUP STATUS & LOGS': 'STATUS & LOG PEMBERSIHAN OTOMATIS',
    'Refresh Cleanup Logs': 'Segarkan Log Pembersihan',
    'Storage data unavailable': 'Data penyimpanan tidak tersedia',
    'Missing': 'Hilang',
    'Mounted': 'Terpasang',
    'Missing mounts: {mounts}': 'Mount hilang: {mounts}',
    'No cleanup activity yet.': 'Belum ada aktivitas pembersihan.',
    'STORAGE ALERT': 'PERINGATAN PENYIMPANAN',
    'CLEANUP': 'PEMBERSIHAN',
    'CLEANUP COMPLETE': 'PEMBERSIHAN SELESAI',
    'SYSTEM INFO': 'INFO SISTEM',

    // Users & accounts
    'REGISTER NEW ACCOUNT': 'DAFTARKAN AKUN BARU',
    'New Username': 'Nama Pengguna Baru',
    'New Password': 'Kata Sandi Baru',
    'Select Role': 'Pilih Peran',
    'Guest': 'Tamu',
    'Admin': 'Admin',
    'Create Account': 'Buat Akun',
    'REGISTERED USERS LIST': 'DAFTAR PENGGUNA TERDAFTAR',
    'Search username...': 'Cari nama pengguna...',
    'Role': 'Peran',
    'Actions': 'Aksi',
    'Edit Pwd': 'Ubah Sandi',
    'Delete': 'Hapus',
    'Account deleted successfully!': 'Akun berhasil dihapus.',
    'Failed to delete account.': 'Gagal menghapus akun.',
    'A system error occurred.': 'Terjadi kesalahan sistem.',
    'Failed to update user table:': 'Gagal memperbarui tabel pengguna:',
    'Failed to change password.': 'Gagal mengubah password.',
    'Account "{username}" modified successfully!': 'Akun "{username}" berhasil dimodifikasi!',
    'Account created successfully!': 'Akun berhasil dibuat!',

    // Activity logs
    'USER ACTIVITY LOGS': 'LOG AKTIVITAS PENGGUNA',
    'Loading activity history...': 'Memuat riwayat aktivitas...',
    'Refresh Logs': 'Segarkan Log',
    'Search username, action, detail, IP...': 'Cari nama pengguna, aksi, detail, IP...',
    'Search activity log': 'Cari log aktivitas',
    'Filter action category': 'Filter kategori aksi',
    'All actions': 'Semua aksi',
    'Authentication': 'Autentikasi',
    'View navigation': 'Navigasi tampilan',
    'Playback & filters': 'Playback & filter',
    'Alarm & siren': 'Alarm & sirine',
    'Audio library': 'Pustaka audio',
    'Account management': 'Manajemen akun',
    'System & export': 'Sistem & ekspor',
    'Timestamp': 'Waktu',
    'Action': 'Aksi',
    'Detail': 'Detail',
    'Loading log data...': 'Memuat data log...',
    'Load more history': 'Muat lebih banyak riwayat',
    'No matching activity logs.': 'Belum ada log aktivitas yang cocok.',
    'Failed to load log data.': 'Gagal memuat log data.',
    'Connection error.': 'Koneksi error.',
    'Loading...': 'Memuat...',
    'Showing {shown} of {total} activities{filtered}. Full history is preserved permanently.': 'Menampilkan {shown} dari {total} aktivitas{filtered}. Seluruh riwayat disimpan permanen.',
    ' (filtered)': ' (terfilter)',
    'IP: {ip}': 'IP: {ip}',
    'Click to sort by Time': 'Klik untuk mengurutkan Waktu',
    'Click to sort by Username': 'Klik untuk mengurutkan Username',
    'Click to sort by Role': 'Klik untuk mengurutkan Role',
    'Click to sort by Action': 'Klik untuk mengurutkan Action',
    'Click to sort by Detail': 'Klik untuk mengurutkan Detail',

    // Audio library
    'AUDIO LIBRARY & SPEAKER CONSOLE': 'PUSTAKA AUDIO & KONSOL SPEAKER',
    'GLOBAL SPEAKER MASTER VOLUME': 'VOLUME UTAMA SPEAKER GLOBAL',
    'DEFAULT ALARM AUDIO (CH 1)': 'AUDIO ALARM DEFAULT (CH 1)',
    'Alarm.mpeg (Default)': 'Alarm.mpeg (Bawaan)',
    'DEFAULT SIRINE AUDIO (CH 2)': 'AUDIO SIRINE DEFAULT (CH 2)',
    'UPLOAD CUSTOM AUDIO FILE (.mp3, .wav, .mpeg, .ogg, .m4a)': 'UNGGAH FILE AUDIO KHUSUS (.mp3, .wav, .mpeg, .ogg, .m4a)',
    'Upload Audio': 'Unggah Audio',
    'AUDIO LIBRARY LIST': 'DAFTAR PUSTAKA AUDIO',
    'Refresh Library': 'Segarkan Pustaka',
    'Filename': 'Nama File',
    'Size': 'Ukuran',
    'Channel Playback': 'Channel Pemutaran',
    'Channel': 'Channel',
    'Speaker Actions': 'Aksi Speaker',
    '(Default)': '(Bawaan)',
    'Stereo (CH 1 + CH 2)': 'Stereo (CH 1 + CH 2)',
    'Left Only (CH 1)': 'Kiri Saja (CH 1)',
    'Right Only (CH 2)': 'Kanan Saja (CH 2)',
    'Download': 'Unduh',
    'Play': 'Putar',
    'Pause': 'Jeda',
    'Resume': 'Lanjut',
    'Stop': 'Hentikan',
    'Uploading audio file...': 'Mengunggah file audio...',
    'An error occurred while uploading.': 'Terjadi kesalahan saat mengunggah.',
    'Broadcast started.': 'Broadcast dimulai.',
    'Failed to start broadcast.': 'Gagal memulai broadcast.',
    'Connection error to audio server.': 'Koneksi error ke audio server.',
    'Broadcast paused.': 'Broadcast di-pause.',
    'Failed to pause broadcast.': 'Gagal mem-pause broadcast.',
    'Resuming broadcast...': 'Melanjutkan broadcast...',
    'Failed to resume broadcast.': 'Gagal melanjutkan broadcast.',
    'Broadcast stopped.': 'Broadcast dihentikan.',
    'Failed to stop broadcast.': 'Gagal menghentikan broadcast.',
    'Failed to download file.': 'Gagal mengunduh file.',
    'File deleted successfully.': 'File berhasil dihapus.',
    'Failed to delete file.': 'Gagal menghapus file.',
    'Failed to change default channel.': 'Gagal mengubah channel default.',
    'Failed to load audio library:': 'Gagal memuat pustaka audio:',

    // System logs
    'System & Process Logs': 'Log Sistem & Proses',
    'Systemd Stack Log (journalctl)': 'Log Stack Systemd (journalctl)',
    'Cleanup Log (cleanup.log)': 'Log Pembersihan (cleanup.log)',
    'Server Log (server.log)': 'Log Server (server.log)',
    'Camera 1 Log (cam1.log)': 'Log Kamera 1 (cam1.log)',
    'Camera 2 Log (cam2.log)': 'Log Kamera 2 (cam2.log)',
    'Camera 3 Log (cam3.log)': 'Log Kamera 3 (cam3.log)',
    'Camera 4 Log (cam4.log)': 'Log Kamera 4 (cam4.log)',
    'Since:': 'Sejak:',
    'Until:': 'Sampai:',
    '100 Lines': '100 Baris',
    '500 Lines': '500 Baris',
    '1000 Lines': '1000 Baris',
    '2000 Lines': '2000 Baris',
    '5000 Lines': '5000 Baris',
    '100,000 Lines (Export Only)': '100.000 Baris (Hanya Ekspor)',
    '500,000 Lines (Export Only)': '500.000 Baris (Hanya Ekspor)',
    'Export Log': 'Ekspor Log',
    'Auto-Refresh (5s)': 'Segarkan Otomatis (5 detik)',
    'No logs available.': 'Tidak ada log tersedia.',
    'Error loading logs: {message}': 'Gagal memuat log: {message}',
    'Failed to connect to log server.': 'Gagal terhubung ke server log.',
    'Log display is capped at 5,000 lines to keep the browser responsive. Use the Export Log button to download the full {limit} line version.': 'Tampilan log dibatasi 5.000 baris agar browser tetap responsif. Gunakan tombol Ekspor Log untuk mengunduh versi lengkap {limit} baris.',
    'Auto-refresh enabled (5s)': 'Segarkan otomatis diaktifkan (5 detik)',
    'Auto-refresh disabled': 'Segarkan otomatis dinonaktifkan',
    'Storage cleanup log refreshed': 'Log pembersihan penyimpanan diperbarui',

    // About/footer
    'Academic Supervisors': 'Dosen Pembimbing',
    'Student Team (9 Members)': 'Tim Mahasiswa (9 Anggota)',
    'Contact Person (Contact Us)': 'Kontak (Hubungi Kami)',
    'Implementation Location': 'Lokasi Implementasi',
    'Jaten Village, Karanganyar District': 'Desa Jaten, Kecamatan Karanganyar',
    '© 2026 SISPALA - Universitas Sebelas Maret. All Rights Reserved.': '© 2026 SISPALA - Universitas Sebelas Maret. Seluruh Hak Cipta.',
    '2026 SISPALA - Universitas Sebelas Maret. All Rights Reserved.': '(c) 2026 SISPALA - Universitas Sebelas Maret. Seluruh Hak Cipta.',
    'FILTERS': 'FILTER',
    'Prev': 'Sebelumnya',
    'Next': 'Berikutnya',
    'Page 1 / 1': 'Halaman 1 / 1',
    'Recording date': 'Tanggal',
    'Date: {label}': 'Tanggal: {label}',
    'Camera: {label}': 'Kamera: {label}',
    'Object: {label}': 'Objek: {label}',
    'Filter date range': 'Tanggal',
    'Filter camera': 'Kamera',
    'Filter object': 'Objek',
    'Shared with OS': 'Berbagi dengan OS',
    'Updated: {time}': 'Diperbarui: {time}',
    'Disk': 'Disk',
    'Status:': 'Status:',
    'Source:': 'Sumber:',
    'FS:': 'FS:',
    'Size:': 'Ukuran:',
    'Recordings:': 'Rekaman:',
    'Failed to connect to server.': 'Gagal terhubung ke server.',
    'Failed to load audio library': 'Gagal memuat pustaka audio',
    'Failed to load the audio library from the server.': 'Gagal memuat pustaka audio dari server.',
    'No audio files in the library yet.': 'Belum ada file audio di library.',
    'Failed to load the audio library from the server': 'Gagal memuat pustaka audio dari server.',
    'Password cannot be empty!': 'Password tidak boleh kosong!',
    'Enter a new password for user "{username}":': 'Masukkan password baru untuk user "{username}":',
    'Are you sure you want to delete account "{username}"?': 'Apakah Anda yakin ingin menghapus akun "{username}"?',
    'Are you sure you want to delete audio file "{filename}"?': 'Apakah Anda yakin ingin menghapus file audio "{filename}"?',
    'Session expired.': 'Sesi berakhir.',
    'Unauthorized': 'Tidak diizinkan',
    'Forbidden': 'Akses ditolak',
    'Search...': 'Cari...',
    'No data': 'Tidak ada data',
    'Error': 'Kesalahan',
    'Success': 'Berhasil',
    'Warning': 'Peringatan',
    'Yes': 'Ya',
    'No': 'Tidak',
    'OK': 'OK',
    'Cancel': 'Batal',
    'Save': 'Simpan',
    'Close filters': 'Tutup filter',
    'Recording playback': 'Putar ulang rekaman',
    'Timeline': 'Linimasa',
    'List': 'Daftar',
    'Playback mode': 'Mode putar ulang',
    'Open filters': 'Buka filter',
    'Broadcasting "{filename}" ({channel})...': 'Menyiarkan "{filename}" ({channel})...',
    'Default channel for "{filename}" changed to {channel}.': 'Channel default untuk "{filename}" diubah ke {channel}.',
    'Enter a target username to delete!': 'Silakan masukkan Target Username yang ingin dihapus!',
    'Password for "{username}" changed successfully!': 'Password untuk "{username}" berhasil diubah!',
    'Guest account is not available.': 'Akun guest belum tersedia.',
    'Incomplete data.': 'Data tidak lengkap.',
    'Invalid role! Must be admin or guest.': 'Role tidak valid! Harus admin atau guest.',
    'Username is already registered!': 'Username sudah terdaftar!',
    'Username must be 3-32 characters (letters, numbers, dot, underscore, or hyphen).': 'Username harus 3-32 karakter (huruf, angka, titik, garis bawah, atau strip).',
    'Target username is required.': 'Target username harus diisi.',
    'Invalid role!': 'Role tidak valid!',
    'Cannot demote the last superadmin.': 'Tidak dapat menurunkan superadmin terakhir.',
    'Username cannot be empty': 'Username tidak boleh kosong',
    'You cannot delete your own active account!': 'Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif!',
    'Account not found': 'Akun tidak ditemukan',
    'The last superadmin cannot be deleted.': 'Superadmin terakhir tidak dapat dihapus.',
    'Alarm audio file not found.': 'File audio alarm tidak ditemukan.',
    'Siren audio file not found.': 'File audio sirine tidak ditemukan.',
    'Invalid filename.': 'Filename tidak valid.',
    'Invalid channel.': 'Channel tidak valid.',
    'Audio file not found on the server.': 'File audio tidak ditemukan di server.',
    'Failed to start the audio player on the server.': 'Gagal memulai pemutar audio di server.',
    'No broadcast is currently running.': 'Tidak ada broadcast yang sedang berjalan.',
    'Broadcast is already paused.': 'Broadcast sudah di-pause.',
    'Broadcast is not paused.': 'Broadcast tidak sedang di-pause.',
    'No active broadcast.': 'Tidak ada broadcast yang aktif.',
    'File audio alarm tidak ditemukan.': 'File audio alarm tidak ditemukan.',
    'Failed to upload file.': 'Gagal mengunggah file.',
    'Invalid JSON.': 'Format JSON tidak valid.',
    'Session expired. Please log in again.': 'Sesi berakhir. Silakan login kembali.',
    'Unauthorized: Superadmin access only.': 'Tidak diizinkan: akses hanya untuk Superadmin.',
    'Unauthorized: Admin or Superadmin access only.': 'Tidak diizinkan: akses hanya untuk Admin atau Superadmin.',
    'Entered camera fullscreen {id}': 'Masuk fullscreen kamera {id}',
    'Exited camera fullscreen {id}': 'Keluar fullscreen kamera {id}',
    'Playback speed {speed}': 'Kecepatan playback {speed}',
    'Reset all playback filters': 'Mereset semua filter playback',
    'Refreshed recording list page={page}': 'Refresh daftar rekaman page={page}',
    'Changed recording page to {page}': 'Pindah halaman rekaman ke {page}',
    'Sorted recordings by {field} {order}': 'Urutkan rekaman berdasarkan {field} {order}',
    'Timeline zoom {hours} hours': 'Zoom timeline {hours} jam',
    'Search next detection event {details}': 'Cari event deteksi berikutnya {details}',
    'Search previous detection event {details}': 'Cari event deteksi sebelumnya {details}',
    'Date {date} time {time}': 'Tanggal {date} waktu {time}',
    'Opened Jump to Time dialog {details}': 'Membuka dialog Jump to Time {details}',
    'Opened tab {view}': 'Membuka tab {view}',
    'Clicked Export Log button': 'Menekan tombol Export Log',
    'System log auto-refresh enabled (5s)': 'Auto-refresh log diaktifkan (5 detik)',
    'System log auto-refresh disabled': 'Auto-refresh log dinonaktifkan',
    'Refreshed storage auto-cleanup logs': 'Refresh log auto-cleanup storage',
    'Clicked logout button': 'Menekan tombol logout',
    'Login successful as {role}': 'Login berhasil sebagai {role}',
    'Logged in as guest using account {username}': 'Login sebagai tamu menggunakan akun {username}',
    'Logged out of session': 'Logout dari sesi',
    'Wrong password for account {username}': 'Password salah untuk akun {username}',
    'Username not found: {username}': 'Username tidak ditemukan: {username}',
    'Failed to create account.': 'Gagal membuat akun.',
    'Failed to modify account.': 'Gagal memodifikasi akun.'
  };


  // Pattern translations for dynamic server messages and activity log details.
  // Each rule maps between Indonesian source text and canonical English.
  const PATTERNS = [
    // Activity details: legacy Indonesian -> English
    { id: /^Masuk fullscreen kamera (.*)$/, en: 'Entered camera fullscreen {1}' },
    { id: /^Keluar fullscreen kamera (.*)$/, en: 'Exited camera fullscreen {1}' },
    { id: /^Kecepatan playback (.*)$/, en: 'Playback speed {1}' },
    { id: /^Refresh daftar rekaman page=(\d+)$/, en: 'Refreshed recording list page={1}' },
    { id: /^Pindah halaman rekaman ke (\d+)$/, en: 'Changed recording page to {1}' },
    { id: /^Urutkan rekaman berdasarkan (.*)$/, en: 'Sorted recordings by {1}' },
    { id: /^Zoom timeline (\d+) jam$/, en: 'Timeline zoom {1} hours' },
    { id: /^Cari event deteksi berikutnya (.*)$/, en: 'Search next detection event {1}' },
    { id: /^Cari event deteksi sebelumnya (.*)$/, en: 'Search previous detection event {1}' },
    { id: /^Tanggal (.*) waktu (.*)$/, en: 'Date {1} time {2}' },
    { id: /^Membuka dialog Jump to Time (.*)$/, en: 'Opened Jump to Time dialog {1}' },
    { id: /^Membuka tab (.*)$/, en: 'Opened tab {1}' },
    { id: /^Login berhasil sebagai (.*)$/, en: 'Login successful as {1}' },
    { id: /^Login sebagai tamu menggunakan akun (.*)$/, en: 'Logged in as guest using account {1}' },
    { id: /^Password salah untuk akun (.*)$/, en: 'Wrong password for account {1}' },
    { id: /^Username tidak ditemukan: (.*)$/, en: 'Username not found: {1}' },
    // Activity details: canonical English -> Indonesian
    { en: /^Entered camera fullscreen (.*)$/, id: 'Masuk fullscreen kamera {1}' },
    { en: /^Exited camera fullscreen (.*)$/, id: 'Keluar fullscreen kamera {1}' },
    { en: /^Playback speed (.*)$/, id: 'Kecepatan playback {1}' },
    { en: /^Refreshed recording list page=(\d+)$/, id: 'Refresh daftar rekaman page={1}' },
    { en: /^Changed recording page to (\d+)$/, id: 'Pindah halaman rekaman ke {1}' },
    { en: /^Sorted recordings by (.*)$/, id: 'Urutkan rekaman berdasarkan {1}' },
    { en: /^Timeline zoom (\d+) hours$/, id: 'Zoom timeline {1} jam' },
    { en: /^Search next detection event (.*)$/, id: 'Cari event deteksi berikutnya {1}' },
    { en: /^Search previous detection event (.*)$/, id: 'Cari event deteksi sebelumnya {1}' },
    { en: /^Date (.*) time (.*)$/, id: 'Tanggal {1} waktu {2}' },
    { en: /^Opened Jump to Time dialog (.*)$/, id: 'Membuka dialog Jump to Time {1}' },
    { en: /^Opened tab (.*)$/, id: 'Membuka tab {1}' },
    { en: /^Login successful as (.*)$/, id: 'Login berhasil sebagai {1}' },
    { en: /^Logged in as guest using account (.*)$/, id: 'Login sebagai tamu menggunakan akun {1}' },
    { en: /^Wrong password for account (.*)$/, id: 'Password salah untuk akun {1}' },
    { en: /^Username not found: (.*)$/, id: 'Username tidak ditemukan: {1}' },
    // Server REST messages: Indonesian -> English
    { id: /^Akun (.*) dengan role \[(.*)\] berhasil dibuat!$/, en: 'Account {1} with role [{2}] created successfully!' },
    { id: /^Akun dengan username "(.*)" tidak ditemukan\.$/, en: 'Account with username "{1}" not found.' },
    { id: /^Akun "(.*)" berhasil dimodifikasi secara permanen!$/, en: 'Account "{1}" modified successfully!' },
    { id: /^Akun "(.*)" berhasil dihapus\.$/, en: 'Account "{1}" deleted successfully!' },
    { id: /^File audio "(.*)" berhasil diunggah!$/, en: 'Audio file "{1}" uploaded successfully!' },
    { id: /^File audio "(.*)" berhasil dihapus!$/, en: 'Audio file "{1}" deleted successfully!' },
    { id: /^Memulai broadcast "(.*)"\.\.\.$/, en: 'Starting broadcast "{1}"...' },
    { id: /^File default "(.*)" tidak dapat dihapus!$/, en: 'Default file "{1}" cannot be deleted!' },
    { id: /^Konfigurasi audio berhasil diperbarui!$/, en: 'Audio configuration updated successfully!' },
    { id: /^Silakan pilih file audio untuk diunggah!$/, en: 'Please select an audio file to upload!' },
    { id: /^Nama file tidak valid\.$/, en: 'Invalid filename.' },
    { id: /^Filename dan defaultChannel harus diisi\.$/, en: 'Filename and defaultChannel are required.' },
    { id: /^Channel default berhasil diperbarui!$/, en: 'Default channel updated successfully!' },
    { id: /^Broadcast dilanjutkan\.$/, en: 'Broadcast resumed.' },
    { id: /^File alarm tidak valid atau tidak ditemukan\.$/, en: 'Alarm file is invalid or not found.' },
    { id: /^File sirine tidak valid atau tidak ditemukan\.$/, en: 'Siren file is invalid or not found.' },
    { id: /^Gagal mengambil daftar pengguna$/, en: 'Failed to fetch user list.' },
    { id: /^Gagal memproses penghapusan akun di server$/, en: 'Failed to process account deletion on the server.' },
    { id: /^Gagal memuat daftar rekaman\.$/, en: 'Failed to load recordings.' },
    { id: /^Gagal memuat tanggal rekaman\.$/, en: 'Failed to load recording dates.' },
    { id: /^Gagal memuat label deteksi\.$/, en: 'Failed to load detection labels.' },
    { id: /^Gagal memperbarui index rekaman\.$/, en: 'Failed to refresh the recording index.' },
    { id: /^Kamera tidak valid\.$/, en: 'Invalid camera.' },
    { id: /^Gagal membaca log aktivitas\.$/, en: 'Failed to read activity logs.' },
    { id: /^Gagal membaca log sistem\.$/, en: 'Failed to read system logs.' },
    { id: /^Gagal membaca cleanup log\.$/, en: 'Failed to read cleanup log.' },
    { id: /^Source log tidak valid\.$/, en: 'Invalid log source.' },
    { id: /^Action tidak valid\.$/, en: 'Invalid action.' },
    { id: /^Terlalu banyak aksi tercatat dalam waktu singkat\.$/, en: 'Too many actions logged in a short time.' },
    { id: /^Gagal membaca file log\.$/, en: 'Failed to read log file.' },
    { id: /^Gagal menghapus file\.$/, en: 'Failed to delete file.' },
    { id: /^Gagal mengubah password\.$/, en: 'Failed to change password.' },
    { id: /^Password untuk "(.*)" berhasil diubah!$/, en: 'Password for "{1}" changed successfully!' },
    { id: /^Akun "(.*)" berhasil dibuat!$/, en: 'Account "{1}" created successfully!' }
  ];

  function applyPattern(text, target) {
    for (const rule of PATTERNS) {
      const re = target === 'en' ? rule.id : rule.en;
      const out = target === 'en' ? rule.en : rule.id;
      if (!(re instanceof RegExp) || typeof out !== 'string') continue;
      const match = text.match(re);
      if (!match) continue;
      let result = out;
      for (let i = 1; i < match.length; i += 1) {
        result = result.split('{' + i + '}').join(match[i] || '');
      }
      return result;
    }
    return null;
  }

  function normalizeKey(text) {
    if (typeof text !== 'string') return '';
    return text.trim().replace(/^[^A-Za-z0-9]+/, '').replace(/[^A-Za-z0-9).!?]+$/, '').trim();
  }

  function lookupEnglish(text) {
    if (typeof text !== 'string') return null;
    const trimmed = text.trim();
    if (Object.prototype.hasOwnProperty.call(LEGACY_SOURCE_TO_EN, trimmed)) return LEGACY_SOURCE_TO_EN[trimmed];
    if (Object.prototype.hasOwnProperty.call(ID, trimmed)) return trimmed;
    const normalized = normalizeKey(trimmed);
    if (normalized && normalized !== trimmed) {
      if (Object.prototype.hasOwnProperty.call(LEGACY_SOURCE_TO_EN, normalized)) return LEGACY_SOURCE_TO_EN[normalized];
      if (Object.prototype.hasOwnProperty.call(ID, normalized)) return normalized;
    }
    return null;
  }

  function detectDeviceLanguage() {
    let raw = '';
    try {
      raw = String(navigator.language || (navigator.languages && navigator.languages[0]) || '').toLowerCase();
    } catch (e) {}
    if (raw.startsWith('id')) return 'id';
    if (raw.startsWith('en')) return 'en';
    return 'en';
  }

  function getSavedLanguage() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && SUPPORTED.includes(saved)) return saved;
    } catch (e) {}
    return null;
  }

  let currentLanguage = getSavedLanguage() || detectDeviceLanguage();
  let textBindings = [];
  let attrBindings = [];
  let staticInitialized = false;

  function t(text, params) {
    const key = typeof text === 'string'
      ? (Object.prototype.hasOwnProperty.call(LEGACY_SOURCE_TO_EN, text) ? LEGACY_SOURCE_TO_EN[text] : text)
      : String(text);
    let out = currentLanguage === 'id'
      ? (Object.prototype.hasOwnProperty.call(ID, key) ? ID[key] : key)
      : key;
    if (params && typeof params === 'object') {
      out = out.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined && params[name] !== null ? String(params[name]) : match));
    }
    return out;
  }

  function localizeMessage(message) {
    if (typeof message !== 'string' || !message) return message;
    const target = currentLanguage === 'id' ? 'id' : 'en';
    const fromPattern = applyPattern(message, target);
    if (fromPattern !== null) return fromPattern;
    const key = lookupEnglish(message);
    if (!key) return message;
    if (currentLanguage === 'id') return ID[key] || message;
    return key;
  }

  function collectStaticBindings() {
    textBindings = [];
    attrBindings = [];
    if (!document.body) return;
    const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA']);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (skipTags.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.closest('[data-i18n-skip]')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node;
    while ((node = walker.nextNode())) {
      const raw = node.nodeValue || '';
      const trimmed = raw.trim();
      if (!trimmed || !/[A-Za-z]/.test(trimmed)) continue;
      const key = lookupEnglish(trimmed);
      if (!key) continue;
      const leading = raw.match(/^\s*/)[0];
      const trailing = raw.match(/\s*$/)[0];
      textBindings.push({ node, key, leading, trailing });
    }
    document.querySelectorAll('[placeholder],[title],[aria-label]').forEach(el => {
      if (el.closest('[data-i18n-skip]')) return;
      ['placeholder', 'title', 'aria-label'].forEach(attr => {
        const raw = el.getAttribute(attr);
        if (!raw) return;
        const trimmed = raw.trim();
        const key = lookupEnglish(trimmed);
        if (!key) return;
        const leading = raw.match(/^\s*/)[0];
        const trailing = raw.match(/\s*$/)[0];
        attrBindings.push({ el, attr, key, leading, trailing });
      });
    });
  }

  function applyStaticBindings() {
    textBindings.forEach(b => {
      if (b.node && b.node.parentElement) {
        b.node.nodeValue = b.leading + t(b.key) + b.trailing;
      }
    });
    attrBindings.forEach(b => {
      if (b.el && b.el.isConnected) {
        b.el.setAttribute(b.attr, b.leading + t(b.key) + b.trailing);
      }
    });
    document.title = t('SISPALA WEB CCTV MONITORING');
  }

  function syncSelectors() {
    document.querySelectorAll('.language-select').forEach(sel => {
      if (sel.value !== currentLanguage) sel.value = currentLanguage;
      sel.setAttribute('aria-label', t('Language'));
      sel.setAttribute('title', t('Language'));
    });
  }

  function applyLanguageToDocument() {
    document.documentElement.setAttribute('lang', currentLanguage === 'id' ? 'id' : 'en');
    applyStaticBindings();
    syncSelectors();
  }

  function setLanguage(lang, options = {}) {
    if (!SUPPORTED.includes(lang)) lang = 'en';
    const changed = lang !== currentLanguage;
    currentLanguage = lang;
    try { localStorage.setItem(STORAGE_KEY, currentLanguage); } catch (e) {}
    document.documentElement.setAttribute('lang', currentLanguage === 'id' ? 'id' : 'en');
    applyStaticBindings();
    syncSelectors();
    if (!options.silent) {
      try {
        window.dispatchEvent(new CustomEvent('sispala:languagechange', { detail: { language: currentLanguage, changed } }));
      } catch (e) {}
    }
  }

  function initStatic() {
    if (staticInitialized) return;
    staticInitialized = true;
    document.documentElement.setAttribute('lang', currentLanguage === 'id' ? 'id' : 'en');
    collectStaticBindings();
    applyLanguageToDocument();
  }

  window.I18N = {
    getLanguage: () => currentLanguage,
    setLanguage,
    t,
    localize: localizeMessage,
    locale: () => (currentLanguage === 'id' ? 'id-ID' : 'en-US'),
    detectDeviceLanguage,
    applyStatic: initStatic,
    onChange: null
  };
  window.t = t;
  window.setLanguage = setLanguage;
  window.translateServerMessage = localizeMessage;

  if (document.readyState === 'loading') {
    // Also initialize immediately for scripts at the bottom of the body.
    if (document.body) {
      initStatic();
      document.addEventListener('DOMContentLoaded', initStatic, { once: true });
    } else {
      document.addEventListener('DOMContentLoaded', initStatic, { once: true });
    }
  } else {
    initStatic();
  }
})();
