# Platform Encounter Sumatra (`platform-ensu`)

Panduan resmi untuk memahami, menyiapkan, dan menjalankan **Platform Encounter Sumatra** di komputer lokal — disusun secara runtut dan jelas agar dapat diikuti oleh seluruh anggota tim maupun kontributor dari berbagai latar belakang.

Platform ini merupakan sistem marketplace wisata Sumatra yang terdiri atas aplikasi web utama (**TanStack Start + React 19**), asisten AI terpadu (**AI Concierge** berbasis **TanStack AI 1.0**), autentikasi (**Better Auth**), database (**Drizzle ORM + PostgreSQL 18** dengan ekstensi **PostGIS 3.7, pgvector, pg_trgm, serta FORCE RLS**), dan layanan latar belakang (**`pg-boss v12`**) untuk menangani timer pemesanan, pembuatan dokumen PDF, notifikasi, serta rekonsiliasi pembayaran.

> **Status Proyek Saat Ini:** **Fase 1, Fase 2A, Fase 2B, serta Fase 3–4** (ekspansi AI Concierge, pengalaman mobile web, stabilisasi platform, dan dukungan routing multibahasa) **telah terimplementasi** di repositori ini (lihat [encounter-sumatra-mvp-marketplace.md](docs/designs/encounter-sumatra-mvp-marketplace.md)). Aktivasi transaksi pembayaran produksi penuh masih menunggu penyelesaian gerbang validasi eksternal (`VQ-01`–`VQ-06`).

---

## Daftar Isi

1. [Mengenal Konsep & Istilah Utama](#mengenal-konsep--istilah-utama)
2. [Struktur Proyek (Monorepo)](#struktur-proyek-monorepo)
3. [Langkah 1: Memasang Aplikasi Pendukung (Prasyarat)](#langkah-1-memasang-aplikasi-pendukung-prasyarat)
4. [Langkah 2: Mengunduh & Membuka Folder Proyek di Terminal](#langkah-2-mengunduh--membuka-folder-proyek-di-terminal)
5. [Langkah 3: Menginstal Paket Pendukung (`bun install`)](#langkah-3-menginstal-paket-pendukung-bun-install)
6. [Langkah 4: Menyiapkan File Konfigurasi & Kredensial (`.env`)](#langkah-4-menyiapkan-file-konfigurasi--kredensial-env)
7. [Langkah 5: Menyalakan Database & Menjalankan Migrasi (`db:up` & `db:migrate`)](#langkah-5-menyalakan-database--menjalankan-migrasi-dbup--dbmigrate)
8. [Langkah 6: Menjalankan Website & Worker Lokal](#langkah-6-menjalankan-website--worker-lokal)
9. [Menghentikan Aplikasi & Database dengan Aman](#menghentikan-aplikasi--database-dengan-aman)
10. [Referensi Perintah Utama (`bun run ...`)](#referensi-perintah-utama-bun-run-)
11. [Pemecahan Masalah Umum (Troubleshooting)](#pemecahan-masalah-umum-troubleshooting)
12. [Konvensi & Detail Arsitektur](#konvensi--detail-arsitektur)

---

## Mengenal Konsep & Istilah Utama

Berikut ringkasan peran setiap komponen yang digunakan dalam panduan ini:

| Komponen / Istilah               | Peran dalam Proyek                                                                                                                                                                                 |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Terminal / PowerShell**        | Antarmuka baris perintah untuk menjalankan skrip (PowerShell / Windows Terminal di Windows, atau Terminal di macOS/Linux).                                                                         |
| **Root Monorepo**                | Folder paling luar proyek (`platform-ensu/`), tempat file `README.md`, `package.json`, dan `docker-compose.yml` berada.                                                                            |
| **Bun & Node.js**                | Runtime JavaScript/TypeScript. **Bun** digunakan untuk pengembangan harian dan pengelolaan dependensi; **Node.js 26 LTS** digunakan untuk menjalankan hasil build produksi dan worker mandiri.     |
| **Docker Desktop**               | Aplikasi yang menjalankan layanan database dalam ruang terisolasi (container), sehingga konfigurasi sistem tetap bersih dan seragam di setiap komputer.                                            |
| **PostgreSQL 18**                | Database utama untuk menyimpan data katalog, pemesanan, ledger keuangan, pengguna, serta data vektor AI.                                                                                           |
| **Valkey 9.2.1**                 | Layanan cache di memori (kompatibel dengan Redis). Bersifat opsional untuk pengembangan lokal karena aplikasi tetap berjalan normal tanpa cache.                                                   |
| **Migrasi (`db:migrate`)**       | Proses terstruktur untuk membuat atau memperbarui tabel, indeks, dan kebijakan keamanan di dalam PostgreSQL sesuai skema kode.                                                                     |
| **File `.env`**                  | File konfigurasi lokal berisi password database, kunci enkripsi, dan API key layanan pihak ketiga. File ini diabaikan oleh Git agar kredensial tidak bocor ke repositori.                          |
| **Worker (`@encounter/worker`)** | Proses latar belakang tanpa antarmuka web yang menangani 9 antrean tugas otomatis (timeout pemesanan, pembuatan PDF voucher/itinerary, notifikasi, sinkronisasi RAG, dan rekonsiliasi pembayaran). |
| **`http://localhost:3000`**      | Alamat lokal untuk mengakses website yang sedang berjalan di komputer Anda sendiri.                                                                                                                |

---

## Struktur Proyek (Monorepo)

Seluruh aplikasi dan paket pendukung disusun dalam satu repositori **Turborepo**:

```text
platform-ensu/
├── apps/
│   ├── web/                  # @encounter/web — Aplikasi web TanStack Start (halaman publik, traveler,
│   │                         # supplier, admin, endpoint /api/concierge SSE, /api/webhooks/doku, /api/auth/$)
│   └── worker/               # @encounter/worker — Worker latar belakang pg-boss v12 (9 antrean tugas)
├── packages/
│   ├── db/                   # @encounter/db — Klien Drizzle ORM, pg Pool, helper RLS withTenantContext, skema, & migrasi SQL
│   ├── domain/               # @encounter/domain — Logika bisnis inti (booking, finance/ledger, inventory,
│   │                         # itineraries, payments, rate-limit, ai-guardrails)
│   ├── integrations/         # @encounter/integrations — Adapter pihak ketiga (DOKU, Midtrans port, Wise,
│   │                         # AI Router, Cloudflare R2, Browser Run PDF, Email/WhatsApp)
│   ├── design-tokens/        # @encounter/design-tokens — Token CSS desain bersama (theme.css, OKLCH)
│   ├── shared/               # @encounter/shared — Konfigurasi bahasa (en/id), skema Zod, enum, & utilitas bersama
│   └── ui/                   # @encounter/ui — Komponen antarmuka bersama (shadcn/ui base-nova)
├── deploy/                   # Konfigurasi produksi (UFW firewall, Nginx, pgBackRest PITR ke R2, systemd)
├── docker/
│   └── postgres/             # Dockerfile PostgreSQL 18 (PostGIS 3.7 + pgvector + pg_trgm) & skrip init (role + ekstensi)
├── docs/                     # Dokumentasi arsitektur PRD (docs/designs/) & handover teknis infrastruktur
├── scripts/                  # Skrip evaluasi Golden Dataset AI Concierge (run-golden-eval.ts) & indeks SQL
├── docker-compose.yml        # Definisi container PostgreSQL 18 & Valkey 9.2.1 (profil optional-cache)
├── turbo.json                # Definisi pipeline task Turborepo (build, dev, worker, typecheck, lint, test, test:e2e, ai:eval)
├── package.json              # Daftar skrip utama monorepo (`bun run ...`)
└── .env.example              # Template contoh variabel lingkungan (tanpa secret asli)
```

---

## Langkah 1: Memasang Aplikasi Pendukung (Prasyarat)

Pastikan keempat aplikasi berikut sudah terpasang sebelum memulai:

### 1. Git

Digunakan untuk mengunduh kode dan menyinkronkan perubahan dengan repositori.

- **Pemeriksaan:**
  ```bash
  git --version
  ```
- Jika belum terpasang, unduh dari [git-scm.com](https://git-scm.com/).

### 2. Bun (`1.4.5`)

Digunakan sebagai pengelola paket dan runner pengembangan (`packageManager` di `package.json`).

- **Pemeriksaan:**
  ```bash
  bun --version
  ```
- **Pemasangan (jika belum ada):**
  - **Windows (PowerShell):**
    ```powershell
    powershell -c "irm bun.sh/install.ps1 | iex"
    ```
  - **macOS / Linux:**
    ```bash
    curl -fsSL https://bun.sh/install | bash
    ```
- Tutup dan buka kembali jendela Terminal/PowerShell setelah pemasangan agar perintah `bun` langsung dikenali.

### 3. Node.js (`>= 26.0.0`)

Dibutuhkan untuk menjalankan hasil build produksi Nitro dan menjalankan worker mandiri (`--experimental-strip-types` dengan `--env-file-if-exists`).

- **Pemeriksaan:**
  ```bash
  node --version
  ```
- Jika belum terpasang atau versinya di bawah `v26.0.0`, unduh Node.js 26 LTS dari [nodejs.org](https://nodejs.org/).

### 4. Docker Desktop

Digunakan untuk menjalankan database PostgreSQL 18 dan cache Valkey secara lokal.

- **Pemeriksaan:**
  ```bash
  docker --version
  docker compose version
  ```
- Jika belum terpasang, unduh dari [docker.com/products/docker-desktop](https://www.docker.com/products/docker-desktop/).
- **Penting:** Sebelum menyalakan database pada Langkah 5, pastikan aplikasi **Docker Desktop sudah dibuka** dan status engine-nya aktif (**Running**).

---

## Langkah 2: Mengunduh & Membuka Folder Proyek di Terminal

Jika kode proyek **belum ada** di komputer Anda, salin dari GitHub terlebih dahulu:

```bash
git clone https://github.com/riomastri/platform-ensu.git
cd platform-ensu
```

Jika proyek **sudah ada** di komputer Anda:

1. Buka **Terminal / PowerShell** (atau gunakan terminal terintegrasi di editor kode Anda).
2. Arahkan terminal ke folder utama (root) `platform-ensu`, misalnya:
   ```powershell
   cd "D:\Website\Projects\EncounterSumatra\platform-ensu"
   ```
3. Pastikan Anda berada di folder yang tepat dengan memeriksa isi direktori (`ls` atau `dir`): file `package.json`, `docker-compose.yml`, dan `.env.example` harus terlihat langsung di folder tersebut.

---

## Langkah 3: Menginstal Paket Pendukung (`bun install`)

Dari folder utama (`platform-ensu`), jalankan:

```bash
bun install
```

Perintah ini mengunduh seluruh pustaka yang tercantum di `package.json` dan `bun.lock` ke dalam folder `node_modules`. Tunggu hingga selesai tanpa pesan error.

---

## Langkah 4: Menyiapkan File Konfigurasi & Kredensial (`.env`)

Proyek ini memisahkan konfigurasi rahasia ke dalam **3 file** di **folder utama (`platform-ensu/`)** untuk membatasi hak akses antarperan database. **Jangan** menaruh file-file ini di dalam subfolder seperti `apps/web/`.

> Jika Anda bekerja di komputer yang **sudah pernah dikonfigurasi sebelumnya** dan ketiga file (`.env.docker`, `.env.migration.local`, `.env.local`) sudah tersedia serta terisi, Anda dapat langsung melanjutkan ke [Langkah 5](#langkah-5-menyalakan-database--menjalankan-migrasi-dbup--dbmigrate).

---

### 1. `.env.docker` — Kredensial Awal Database Docker

File ini dibaca oleh `docker-compose.yml` dan `docker/postgres/init/20-roles.sh` saat container database dibuat pertama kali untuk membentuk 5 role database dengan kewenangan terpisah:

- `postgres`: superuser administrasi container.
- `akaw`: pemilik (owner) database `platform_ensu_dev`.
- `app_migrator`: role khusus yang diizinkan mengubah skema dan menjalankan migrasi tabel.
- `app_runtime`: role non-superuser untuk query aplikasi web sehari-hari (memastikan kebijakan Row Level Security tetap berlaku).
- `app_boss`: role untuk sistem antrean `pg-boss` (`apps/worker` dan enqueue job dari web).

Buat file bernama `.env.docker` di folder utama `platform-ensu/`, lalu isi dengan format berikut (ganti nilai password sesuai kebutuhan lokal Anda):

```env
POSTGRES_PASSWORD=ganti_password_postgres_lokal
AKAW_PASSWORD=ganti_password_akaw_lokal
APP_MIGRATOR_PASSWORD=ganti_password_migrator_lokal
APP_RUNTIME_PASSWORD=ganti_password_runtime_lokal
APP_BOSS_PASSWORD=ganti_password_boss_lokal
```

> **Catatan Format Password:** Untuk penggunaan lokal, gunakan kombinasi huruf dan angka (misalnya `ensuLocalMigrator2026`) tanpa karakter khusus URL seperti `@`, `:`, `/`, `#`, atau `?` agar tidak mengganggu parsing alamat koneksi database pada file berikutnya.

---

### 2. `.env.migration.local` — Koneksi Khusus Migrasi Skema

File ini dibaca secara eksklusif oleh `packages/db/drizzle.config.ts` agar proses migrasi selalu berjalan menggunakan hak akses `app_migrator`.

Buat file bernama `.env.migration.local` di folder utama `platform-ensu/`, lalu isi dengan satu baris berikut:

```env
DRIZZLE_MIGRATION_DATABASE_URL="postgresql://app_migrator:GANTI_DENGAN_APP_MIGRATOR_PASSWORD@127.0.0.1:5432/platform_ensu_dev"
```

Pastikan `GANTI_DENGAN_APP_MIGRATOR_PASSWORD` **sama persis** dengan nilai `APP_MIGRATOR_PASSWORD` di dalam `.env.docker`.

---

### 3. `.env.local` — Konfigurasi Utama Web & Worker

1. **Salin template `.env.example` menjadi `.env.local`:**
   - **Windows (PowerShell):**
     ```powershell
     Copy-Item .env.example .env.local
     ```
   - **macOS / Linux / Git Bash:**
     ```bash
     cp .env.example .env.local
     ```

2. **Perbarui bagian koneksi database di `.env.local`:**
   - `DATABASE_URL`: ganti `replace_app_runtime_password` dengan `APP_RUNTIME_PASSWORD` dari `.env.docker`.
   - `DIRECT_DATABASE_URL`: ganti `replace_app_boss_password` dengan `APP_BOSS_PASSWORD` dari `.env.docker`.
   - `TEST_DATABASE_URL`: ganti `replace_app_runtime_password` dengan `APP_RUNTIME_PASSWORD` dari `.env.docker` (digunakan untuk pengujian integrasi database).
   - `VALKEY_URL`: biarkan `redis://127.0.0.1:6379`.

3. **Hasilkan 4 kunci rahasia kriptografi (wajib unik, minimal 32 byte / 64 karakter hex):**  
   Jalankan perintah berikut di terminal untuk membuat 4 nilai acak secara otomatis untuk `BETTER_AUTH_SECRET`, `ANON_AI_COOKIE_SECRET`, `ENCRYPTION_KEY`, dan `AFFILIATE_HASH_SALT`:

   ```bash
   node -e "for (const k of ['BETTER_AUTH_SECRET','ANON_AI_COOKIE_SECRET','ENCRYPTION_KEY','AFFILIATE_HASH_SALT']) console.log(k + '=\"' + require('node:crypto').randomBytes(32).toString('hex') + '\"')"
   ```

   Salin 4 baris hasil yang muncul di terminal dan tempelkan untuk menggantikan 4 baris terkait di `.env.local`.

4. **Konfigurasi integrasi eksternal (disesuaikan dengan fitur yang ingin diuji):**
   - **AI Router (`/api/concierge`):** `ALIBABA_MODEL_STUDIO_API_KEY` dan `OPENROUTER_API_KEY` (untuk menjalankan chat AI Concierge live).
   - **Pembayaran:** `DOKU_CLIENT_ID`, `DOKU_SECRET_KEY`, `DOKU_PLATFORM_ACCOUNT_ID`, serta `WISE_*`.
   - **Penyimpanan & PDF:** `CLOUDFLARE_*` dan `R2_*`.
   - **Notifikasi:** `EMAIL_*` dan `WHATSAPP_*`.

   _(Jika belum menguji integrasi eksternal tertentu, aplikasi web tetap dapat dinyalakan dengan nilai placeholder untuk eksplorasi antarmuka lokal.)_

> **Peringatan Keamanan:** Seluruh file `.env*` (kecuali `.env.example`) otomatis diabaikan oleh `.gitignore`. Jangan pernah menaruh kredensial asli ke dalam `.env.example` atau mengunggah `.env.docker`, `.env.local`, dan `.env.migration.local` ke GitHub.

---

## Langkah 5: Menyalakan Database & Menjalankan Migrasi (`db:up` & `db:migrate`)

Pastikan aplikasi **Docker Desktop** sudah terbuka dan berstatus **Running**, lalu jalankan langkah berikut dari folder utama `platform-ensu`:

### 5.1. Menyalakan PostgreSQL 18 Docker

```bash
bun run db:up
```

_Pada pengaktifan pertama, Docker akan membangun image PostgreSQL 18 + PostGIS 3.7 + pgvector + pg_trgm dan menjalankan skrip inisialisasi role serta ekstensi secara otomatis. Pengaktifan selanjutnya akan berlangsung jauh lebih cepat._

**Verifikasi:** Jalankan perintah di bawah ini dan pastikan container `platform-ensu-postgres` berstatus `Up ... (healthy)`:

```bash
docker ps
```

### 5.2. _(Opsional)_ Menyalakan Cache Valkey 9.2.1

```bash
docker compose --profile optional-cache up -d
```

### 5.3. Menjalankan Migrasi Skema Database

Setelah PostgreSQL berstatus `healthy`, terapkan seluruh migrasi SQL (`packages/db/drizzle/0000` s/d `0008`) ke database:

```bash
bun run db:migrate
```

_(Jika Anda baru mengubah definisi skema di `packages/db/src/schema/`, jalankan `bun run db:generate` terlebih dahulu untuk menghasilkan file migrasi SQL baru, tinjau file SQL di `packages/db/drizzle/`, lalu jalankan `bun run db:migrate`.)_

### 5.4. _(Opsional)_ Memeriksa Isi Tabel Database

- **Menggunakan Drizzle Studio (antarmuka web bawaan):**
  ```bash
  bun run db:studio
  ```
- **Menggunakan pgAdmin 4** (jika container `pgadmin` terpisah sudah tersedia di Docker lokal):
  ```bash
  docker start pgadmin
  ```
  Kemudian buka `http://localhost:5050` di browser.

---

## Langkah 6: Menjalankan Website & Worker Lokal

Dari folder utama `platform-ensu`, jalankan:

```bash
bun run dev
```

Perintah ini menggunakan Turborepo untuk menjalankan dua layanan secara bersamaan:

1. **`@encounter/web`** — Server web pengembangan di **`http://localhost:3000`**.
2. **`@encounter/worker`** — Worker `pg-boss v12` dalam mode `--watch` yang mendaftarkan 9 antrean tugas latar belakang.

**Verifikasi berhasil:**

1. Log terminal menampilkan alamat server lokal (`http://localhost:3000`) dan pesan worker:
   ```text
   [worker] pg-boss v12 worker started with 9 registered queues.
   ```
2. Buka browser dan kunjungi:
   - **Bahasa Inggris (default):** [http://localhost:3000](http://localhost:3000)
   - **Bahasa Indonesia:** [http://localhost:3000/id](http://localhost:3000/id)

**Catatan operasional:**

- Vite (`apps/web/vite.config.ts`) membaca `.env.local` langsung dari folder utama monorepo (`envDir: '../..'`).
- Watcher `bun --watch` di `apps/worker` mungkin menampilkan peringatan bahwa file di `packages/*` berada di luar direktori proyek worker. Jika Anda mengubah kode di `packages/*`, hentikan lalu jalankan ulang `bun run dev` agar worker memuat perubahan terbaru.
- Untuk menjalankan worker secara mandiri dengan runtime Node.js (tanpa mode watch, setara runtime produksi), jalankan pada terminal terpisah:
  ```bash
  bun run worker
  ```

---

## Menghentikan Aplikasi & Database dengan Aman

1. **Menghentikan web dan worker:**  
   Tekan **`Ctrl + C`** pada terminal tempat `bun run dev` berjalan (di Windows, ketik `Y` lalu **Enter** jika muncul konfirmasi `Terminate batch job`).
2. **Menghentikan container database tanpa menghapus data:**
   ```bash
   docker compose stop
   ```
   > **Peringatan Penting:** **Jangan** menjalankan `docker compose down -v` kecuali Anda memang bermaksud menghapus total seluruh volume data lokal (`platform_ensu_pg_data` dan `platform_ensu_valkey_data`).

---

## Referensi Perintah Utama (`bun run ...`)

Seluruh perintah berikut dijalankan dari **folder utama (`platform-ensu/`)**:

### Pengembangan, Pengujian, & Build

| Perintah                            | Fungsi                                                                                                          |
| :---------------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| `bun run dev`                       | Menjalankan task `dev` via Turborepo (`@encounter/web` di port `3000` & `@encounter/worker` mode watch).        |
| `bun run worker`                    | Menjalankan worker `pg-boss v12` mandiri via Node.js (`--experimental-strip-types`).                            |
| `bun run test`                      | Menjalankan seluruh unit dan integration test di workspace via Turborepo.                                       |
| `bun run test:e2e`                  | Menjalankan Playwright E2E suite (`@encounter/web`: CUJ 1–7, multilingual routing, & security/RLS).             |
| `bun run ai:eval`                   | Menjalankan evaluasi deterministik Golden Dataset AI Concierge (100 kasus uji di `scripts/run-golden-eval.ts`). |
| `bun run build`                     | Membangun bundle produksi Nitro ke `apps/web/.output/` serta build paket terkait.                               |
| `bun --filter @encounter/web start` | Menjalankan hasil build produksi web via Node.js dengan `--env-file-if-exists`.                                 |

### Quality Gate (Wajib Lolos Sebelum Commit / PR)

| Perintah            | Fungsi                                                                                   |
| :------------------ | :--------------------------------------------------------------------------------------- |
| `bun run typecheck` | Memeriksa tipe TypeScript di seluruh paket workspace via Turborepo.                      |
| `bun run lint`      | Menjalankan ESLint di seluruh paket yang memiliki kode JS/TS.                            |
| `bun run check`     | Memeriksa kerapian format kode seluruh repositori dengan Prettier (tanpa mengubah file). |
| `bun run format`    | Merapikan format kode seluruh repositori secara otomatis dengan Prettier.                |

### Database (`@encounter/db` + Drizzle Kit)

| Perintah              | Fungsi                                                                                                                                                    |
| :-------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run db:up`       | Menyalakan container PostgreSQL 18 dari `docker-compose.yml` (tambahkan `--profile optional-cache` pada `docker compose` untuk menyertakan Valkey 9.2.1). |
| `bun run db:migrate`  | Menjalankan migrasi SQL yang tertunda via `DRIZZLE_MIGRATION_DATABASE_URL` (`.env.migration.local`, role `app_migrator`).                                 |
| `bun run db:generate` | Membuat file migrasi SQL baru dari perubahan skema di `packages/db/src/schema/`.                                                                          |
| `bun run db:push`     | Mendorong skema Drizzle langsung ke database (hanya untuk prototipe lokal, hindari di produksi).                                                          |
| `bun run db:pull`     | Menarik skema database yang ada ke kode.                                                                                                                  |
| `bun run db:studio`   | Membuka antarmuka web Drizzle Studio untuk melihat isi tabel database.                                                                                    |

---

## Pemecahan Masalah Umum (Troubleshooting)

1. **Gagal saat menjalankan `bun run db:up` (_Cannot connect to the Docker daemon_ / _error during connect_)**
   - Pastikan **Docker Desktop** sudah dibuka dan engine-nya berstatus **Running** sebelum menjalankan perintah.

2. **Gagal autentikasi database (_password authentication failed for user ..._)**
   - Pastikan password di `.env.local` (`DATABASE_URL` / `DIRECT_DATABASE_URL`) dan `.env.migration.local` (`DRIZZLE_MIGRATION_DATABASE_URL`) cocok persis dengan password di `.env.docker`.
   - Perlu diperhatikan bahwa skrip `docker/postgres/init/20-roles.sh` hanya dijalankan oleh Docker **saat pertama kali volume database dibuat**. Mengubah isi `.env.docker` setelah volume terbentuk tidak otomatis mengubah password di dalam PostgreSQL yang sudah ada.

3. **Port `3000`, `5432`, atau `6379` sudah dipakai (_address already in use_)**
   - Pastikan tidak ada terminal lain yang masih menjalankan server yang sama, dan tidak ada layanan PostgreSQL/Redis lain di luar Docker yang menggunakan port `5432` atau `6379`.

4. **Gagal menjalankan `bun run test:e2e` karena browser belum terpasang atau build belum dibuat**
   - Pasang browser Chromium untuk Playwright di `apps/web`:
     ```bash
     bun --filter @encounter/web exec playwright install chromium
     ```
   - Sesuai `apps/web/playwright.config.ts`, jika `E2E_BASE_URL` tidak disetel, Playwright menjalankan `bun run start` — pastikan Anda sudah menjalankan `bun run build` terlebih dahulu.

---

## Konvensi & Detail Arsitektur

- **Routing Multibahasa (`packages/shared/src/index.ts`):** Bahasa aktif yang dikonfigurasi adalah `en` (default) dan `id`. `i18nConfig` menggunakan `prefixDefaultLocale: false` dan `prefixNonDefaultLocales: true`, sehingga rute Bahasa Inggris diakses tanpa prefix (`/`) dan Bahasa Indonesia menggunakan prefix `/id` (dengan cookie `ensu_locale`).
- **Path Alias Internal Web (`#/*`):** Di dalam `apps/web`, gunakan `#/*` (didefinisikan di `apps/web/package.json#imports` dan `apps/web/tsconfig.json`). Jangan gunakan `@/*`.
- **AI Concierge (`/api/concierge`) & Rate Limiting:** Endpoint `POST /api/concierge` melayani streaming SSE untuk AI Concierge Core (13 controlled tools, PII scrubber, approval interrupts, serta failover model router Alibaba Cloud Model Studio SG / OpenRouter). Pembatasan laju menggunakan PostgreSQL (`rate_limits`) dengan opsi Valkey fail-open (`packages/domain/src/rate-limit`). Paket legacy `@encounter/api` dan rute `/api/chat` telah dipensiunkan pada Fase 2B.
- **Isolasi Tenant (`FORCE ROW LEVEL SECURITY`):** Operasi database runtime wajib menggunakan helper `withTenantContext()` dari `@encounter/db` agar konteks peran dan tenant (`app.actor_role`, `app.user_id`, `app.supplier_id`) ditegakkan oleh PostgreSQL RLS. **Catatan keamanan P0 pra-produksi:** Saat ini role `app_runtime` masih dapat mengubah GUC custom sesi PostgreSQL secara langsung; implementasi _trusted/signed tenant context_ wajib diselesaikan sebelum go-live produksi (lihat [Platform_EncounterSumatra_Technical_Handover_2026-11-29.md](docs/Platform_EncounterSumatra_Technical_Handover_2026-11-29.md) Bagian 5 & 12).
- **Dependensi Upstream `@tanstack/devtools-event-client`:** Perintah `bunx --no-install --package @tanstack/intent intent list` mungkin menampilkan peringatan dua versi transitif (`0.4.4` dari `@tanstack/ai-event-client` dan `0.5.1` dari `@tanstack/devtools-client`). Ini berasal dari paket upstream TanStack dan diisolasi aman oleh `bun.lock` — **jangan** menambahkan `overrides` paksa atau mengubah `bun.lock` secara manual.
