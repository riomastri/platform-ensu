# Platform Encounter Sumatra (`platform-ensu`)

Monorepo resmi **Platform Encounter Sumatra** yang dibangun dengan **Bun** (dev/tooling), **Node.js 26 LTS** (runtime produksi), **Turborepo**, **TanStack Start 1.0** (React 19 + TanStack Router + Nitro), **TanStack AI 1.0**, **Better Auth**, **Drizzle ORM + PostgreSQL 18 (PostGIS 3.7 + pgvector + pg_trgm + FORCE RLS)**, dan **`pg-boss v12`**.

> **Status Proyek Saat Ini:** **Fase 1, Fase 2A, Fase 2B, serta Fase 3–4** (ekspansi AI Concierge, pengalaman mobile web, dan stabilisasi platform) **telah terimplementasi** di repo (lihat [encounter-sumatra-mvp-marketplace.md](docs/designs/encounter-sumatra-mvp-marketplace.md)). Aktivasi transaksi produksi penuh masih menunggu penyelesaian gerbang validasi eksternal (`VQ-01`–`VQ-06`).

---

## Struktur Monorepo

```text
platform-ensu/
├── apps/
│   ├── web/                  # @encounter/web — Aplikasi web TanStack Start (17 layar MVP, /api/concierge SSE, /api/webhooks/doku, /api/auth/$)
│   └── worker/               # @encounter/worker — Worker latar belakang pg-boss v12 (timer 4j/30m/6j, rekonsiliasi, PDF, notifikasi, RAG sync)
├── packages/
│   ├── db/                   # @encounter/db — Klien Drizzle ORM, pg Pool, helper RLS withTenantContext, skema modular, & migrasi SQL
│   ├── domain/               # @encounter/domain — Logika domain murni TS (booking, finance/ledger, inventory, itineraries, payments, rate-limit, ai-guardrails)
│   ├── integrations/         # @encounter/integrations — Adapter eksternal (DOKU, Midtrans port, Wise, AI Router, R2, Browser Run PDF, Email/WA)
│   ├── design-tokens/        # @encounter/design-tokens — Token CSS desain bersama (theme.css, OKLCH)
│   ├── shared/               # @encounter/shared — Tipe, skema Zod, enum, & utilitas lintas paket
│   └── ui/                   # @encounter/ui — Komponen UI bersama (shadcn/ui base-nova)
├── deploy/
│   ├── firewall/             # Aturan UFW origin (terkunci untuk IP Cloudflare + DOKU)
│   ├── nginx/                # Konfigurasi reverse proxy Nginx (ensu.conf, real_ip, rate limit, SSE)
│   ├── pgbackrest/           # Konfigurasi PITR backup ke Cloudflare R2
│   └── systemd/              # Unit service terhardening (ensu-web.service, ensu-worker.service)
├── docker/
│   └── postgres/             # Dockerfile PostgreSQL 18 (PostGIS 3.7 + pgvector + pg_trgm) & init scripts (roles + extensions)
├── docs/
│   ├── Platform_EncounterSumatra_Technical_Handover_2026-11-29.md  # Handover teknis infrastruktur Docker DB, role, migrasi, & tindak lanjut tim
│   ├── designs/              # Spesifikasi PRD & arsitektur As-Built (encounter-sumatra-mvp-marketplace.md)
│   └── micro-tasks/          # Arsip panduan micro-task pra-Fase 1 (PART_1 s/d PART_3 — selesai/digantikan Fase 1–2B)
├── scripts/
│   ├── run-golden-eval.ts    # Evaluasi deterministik Golden Dataset AI Concierge
│   └── reindex-concurrently.sql
├── docker-compose.yml        # Stack lokal PostgreSQL 18 + Valkey 9.2.1 (optional-cache fail-open)
├── turbo.json                # Pipeline task Turborepo (build, dev, worker, typecheck, lint, test, test:e2e, ai:eval)
└── .env.example              # Template variabel lingkungan (jangan taruh secret asli di sini)
```

---

## Prasyarat Sistem

- **Bun** `1.4.5` (lihat `packageManager` di `package.json`)
- **Node.js** `>=26.0.0` (dibutuhkan untuk menjalankan hasil build Nitro produksi dan worker `--experimental-strip-types` dengan `--env-file-if-exists`)
- **PostgreSQL 18** dengan ekstensi `postgis` (3.7), `vector`, dan `pg_trgm` (lokal via Docker Compose atau VPS; Neon bersifat opsional untuk pratinjau)
- **Docker & Docker Compose** _(direkomendasikan untuk PostgreSQL 18 lokal + Valkey `9.2.1` fail-open cache)_

---

## Panduan Setup Awal (Dari Nol)

### 1. Instal Dependensi

```bash
bun install
```

### 2. Siapkan Variabel Lingkungan (`.env.docker`, `.env.local`, `.env.migration.local`)

Salin `.env.example` menjadi `.env.local` di **root monorepo** (jangan di dalam `apps/web/`), serta siapkan `.env.docker` (kredensial bootstrap PostgreSQL Docker) dan `.env.migration.local` (khusus migrasi Drizzle):

```bash
cp .env.example .env.local
```

Lalu lengkapi variabel lingkungan berikut (lihat [Platform_EncounterSumatra_Technical_Handover_2026-11-29.md](docs/Platform_EncounterSumatra_Technical_Handover_2026-11-29.md) Bagian 3–4 untuk detail role & keamanan):

- **`.env.docker` (kredensial bootstrap PostgreSQL Docker, dibaca oleh `docker-compose.yml` & `docker/postgres/init/20-roles.sh`):**
  - `POSTGRES_PASSWORD`: Password superuser `postgres`
  - `AKAW_PASSWORD`: Password role pemilik database `akaw`
  - `APP_MIGRATOR_PASSWORD`: Password role migrasi `app_migrator`
  - `APP_RUNTIME_PASSWORD`: Password role runtime `app_runtime`
  - `APP_BOSS_PASSWORD`: Password role worker `app_boss`
- **`.env.migration.local` (dibaca eksklusif oleh `packages/db/drizzle.config.ts`):**
  - `DRIZZLE_MIGRATION_DATABASE_URL`: String koneksi PostgreSQL memakai role `app_migrator` ke database `platform_ensu_dev` (`postgresql://app_migrator:<APP_MIGRATOR_PASSWORD>@127.0.0.1:5432/platform_ensu_dev`).
- **`.env.local` — PostgreSQL 18 Docker (`platform_ensu_dev` di `127.0.0.1:5432`) & Valkey (`127.0.0.1:6379`):**
  - `DATABASE_URL`: Menggunakan role non-superuser `app_runtime` untuk query runtime web/aplikasi.
  - `DIRECT_DATABASE_URL`: Menggunakan role `app_boss` untuk koneksi `pg-boss` (worker & enqueue job dari web).
  - `VALKEY_URL`: `redis://127.0.0.1:6379` (cache fail-open opsional).
  - `TEST_DATABASE_URL`: Database pengujian integrasi PG 18 dengan role `app_runtime`.
- **Secrets Aplikasi & Kriptografi (`BETTER_AUTH_SECRET`, `ANON_AI_COOKIE_SECRET`, `ENCRYPTION_KEY`, `AFFILIATE_HASH_SALT`):**
  Wajib diisi masing-masing dengan **secret acak unik minimal 32 byte (64 karakter hex)**. Generate 4 nilai berbeda lewat terminal:

  ```bash
  node -e "for (const k of ['BETTER_AUTH_SECRET','ANON_AI_COOKIE_SECRET','ENCRYPTION_KEY','AFFILIATE_HASH_SALT']) console.log(k + '=\"' + require('node:crypto').randomBytes(32).toString('hex') + '\"')"
  ```

- **AI Router & Integrasi (untuk pengujian penuh):**
  - `ALIBABA_MODEL_STUDIO_API_KEY` & `OPENROUTER_API_KEY` (failover AI Concierge `/api/concierge`)
  - `DOKU_CLIENT_ID`, `DOKU_SECRET_KEY`, `DOKU_PLATFORM_ACCOUNT_ID`, serta kredensial `WISE_*`, `CLOUDFLARE_*` / `R2_*`, dan `EMAIL_*` / `WHATSAPP_*` sesuai kebutuhan pengujian.

> **Catatan:** Seluruh file `.env*` (kecuali `.env.example`) diabaikan oleh `.gitignore`. Jangan pernah menaruh secret asli ke dalam `.env.example` atau mengunggah `.env.docker`, `.env.local`, maupun `.env.migration.local` ke GitHub.

### 3. Nyalakan Database Lokal & Jalankan Migrasi Skema

```bash
bun run db:up
bun run db:migrate
```

_(Opsional)_ Jika ingin menyalakan cache Valkey 9.2.1 secara lokal:

```bash
docker compose --profile optional-cache up -d
```

_(Untuk menghentikan container tanpa menghapus volume data, gunakan `docker compose stop`. **Jangan** jalankan `docker compose down -v` kecuali memang sengaja mereset seluruh data lokal. Jika baru mengubah skema di `packages/db/src/schema/`, jalankan `bun run db:generate` terlebih dahulu untuk membuat file migrasi SQL baru di `packages/db/drizzle/`, periksa SQL-nya, lalu jalankan `bun run db:migrate`)._

### 4. Jalankan Server Development & Worker

```bash
bun run dev
```

Perintah `bun run dev` (via Turborepo) otomatis menjalankan **`@encounter/web`** (`http://localhost:3000`) dan **`@encounter/worker`** (mode watch via `bun --watch`) secara bersamaan.

_(Catatan: watcher `bun --watch` di `apps/worker` mungkin tidak memantau perubahan di `packages/*`; restart `bun run dev` jika perubahan pada package bersama belum ter-reload)._

Jika ingin menjalankan worker `pg-boss v12` (9 queue) secara terpisah menggunakan runtime Node.js (`--experimental-strip-types`, tanpa watch, setara runtime produksi):

```bash
bun run worker
```

Vite pada `apps/web/vite.config.ts` otomatis membaca `.env.local` dari root monorepo (`envDir: '../..'`). Jika menggunakan pgAdmin lokal (container terpisah dari Compose), jalankan `docker start pgadmin` dan akses `http://localhost:5050`.

---

## Daftar Perintah Utama (`bun run ...`)

### Pengembangan, Pengujian, & Build

| Perintah                            | Fungsi                                                                                                        |
| :---------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| `bun run dev`                       | Menjalankan seluruh task `dev` via Turborepo (`@encounter/web` di port 3000 & `@encounter/worker` mode watch) |
| `bun run worker`                    | Menjalankan worker `pg-boss v12` standalone via Node.js (`--experimental-strip-types`, tanpa watch)           |
| `bun run test`                      | Menjalankan seluruh unit & integration tests via Turborepo                                                    |
| `bun run test:e2e`                  | Menjalankan Playwright E2E suite (`@encounter/web`, 7 CUJ + security/RLS)                                     |
| `bun run ai:eval`                   | Menjalankan evaluasi deterministik Golden Dataset AI Concierge                                                |
| `bun run build`                     | Membangun bundle produksi Nitro ke `apps/web/.output/`                                                        |
| `bun --filter @encounter/web start` | Menjalankan hasil build produksi via Node.js dengan `--env-file-if-exists`                                    |

### Quality Gate (Wajib Lolos Sebelum Commit / PR)

| Perintah            | Fungsi                                                             |
| :------------------ | :----------------------------------------------------------------- |
| `bun run typecheck` | Memeriksa tipe TypeScript di seluruh paket workspace via Turborepo |
| `bun run lint`      | Menjalankan ESLint di seluruh paket yang memiliki kode JS/TS       |
| `bun run check`     | Memeriksa kerapian format kode seluruh repo dengan Prettier        |
| `bun run format`    | Merapikan format kode seluruh repo secara otomatis dengan Prettier |

### Database (`@encounter/db` + Drizzle Kit)

| Perintah              | Fungsi                                                                                                                                                   |
| :-------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run db:up`       | Menyalakan container PostgreSQL 18 dari `docker-compose.yml` (tambahkan `--profile optional-cache` pada `docker compose` untuk menyertakan Valkey 9.2.1) |
| `bun run db:generate` | Membuat file migrasi SQL dari perubahan `packages/db/src/schema/`                                                                                        |
| `bun run db:migrate`  | Menjalankan migrasi SQL yang tertunda via `DRIZZLE_MIGRATION_DATABASE_URL` (`.env.migration.local`, role `app_migrator`)                                 |
| `bun run db:push`     | Mendorong skema Drizzle langsung ke DB (hanya untuk prototipe lokal, hindari di prod)                                                                    |
| `bun run db:pull`     | Menarik skema database yang ada ke kode                                                                                                                  |
| `bun run db:studio`   | Membuka antarmuka web Drizzle Studio untuk melihat isi tabel                                                                                             |

---

## Konvensi Pengembangan Penting

- **Path Alias Internal Web (`#/*`):** Di dalam `apps/web`, gunakan `#/*` (didefinisikan di `apps/web/package.json#imports` dan `apps/web/tsconfig.json`). Jangan gunakan `@/*`.
- **AI Concierge (`/api/concierge`) & Rate Limiting:** Endpoint `POST /api/concierge` melayani streaming SSE untuk AI Concierge Core (13 controlled tools, PII scrubber, approval interrupts, serta failover model router Alibaba Cloud Model Studio SG / OpenRouter). Pembatasan laju menggunakan PostgreSQL (`rate_limits`) dengan opsi Valkey fail-open (`packages/domain/src/rate-limit`). Paket legacy `@encounter/api` dan rute `/api/chat` telah dipensiunkan pada Fase 2B.
- **Isolasi Tenant (`FORCE ROW LEVEL SECURITY`):** Operasi database runtime wajib menggunakan helper `withTenantContext()` dari `@encounter/db` agar konteks peran dan tenant (`app.actor_role`, `app.user_id`, `app.supplier_id`) ditegakkan oleh PostgreSQL RLS. **Catatan keamanan P0 pra-produksi:** Saat ini role `app_runtime` masih dapat mengubah GUC custom sesi PostgreSQL secara langsung; implementasi _trusted/signed tenant context_ wajib diselesaikan sebelum go-live produksi (lihat [Platform_EncounterSumatra_Technical_Handover_2026-11-29.md](docs/Platform_EncounterSumatra_Technical_Handover_2026-11-29.md) Bagian 5 & 12).
- **Dependensi Upstream `@tanstack/devtools-event-client`:** Perintah `intent list` mungkin menampilkan peringatan dua versi transitif (`0.4.4` dari `@tanstack/ai-event-client` dan `0.5.1` dari `@tanstack/devtools-client`). Ini berasal dari paket upstream TanStack dan diisolasi aman oleh `bun.lock` — **jangan** menambahkan `overrides` paksa atau mengubah `bun.lock` secara manual.
