# Encounter Sumatra Platform — Technical Handover

**Dokumen sinkronisasi tim**  
**Tanggal kondisi:** 29 November 2026  
**Repository:** [riomastri/platform-ensu](https://github.com/riomastri/platform-ensu)  
**Branch:** `feat/phase-3-4-ai-mobile-expansion`  
**Commit infrastruktur:** `e74e429`  
**Status:** Infrastruktur database lokal sudah dipindahkan dari PostgreSQL native Windows ke Docker dan diverifikasi.

> Dokumen ini menggambarkan kondisi yang benar-benar diuji selama sesi kerja. Hal yang belum diuji atau masih menjadi risiko ditandai secara eksplisit. Dokumen ini bukan pernyataan bahwa aplikasi atau database sudah production-ready.

## 1. Ringkasan eksekutif

Pada 29 November 2026, lingkungan database lokal proyek `platform-ensu` disusun ulang menjadi:

- PostgreSQL 18.7 berbasis image PostGIS 18-3.7, dengan PostGIS, pgvector, dan pg_trgm.
- Valkey 9.2.1 sebagai cache/Redis-compatible service.
- pgAdmin 4 berjalan sebagai container terpisah.
- Web dan worker dijalankan dari Windows menggunakan Bun, bukan sebagai container.
- Drizzle Kit memakai koneksi migrasi khusus `app_migrator` melalui `.env.migration.local`.
- PostgreSQL native Windows dihentikan, service-nya dilepas, binary dan data directory dihapus, dan PATH Machine dibersihkan.

**Hasil utama:** PostgreSQL Docker menerima koneksi pada `127.0.0.1:5432`; Valkey merespons `PONG`; pgAdmin dapat dijangkau pada port `5050`; aplikasi web dapat diakses pada `http://localhost:3000`; worker berhasil start dengan sembilan queue pg-boss.

**Batas verifikasi:** belum ada fitur UI yang menjalankan operasi bisnis terhadap database selama sesi ini. Tes koneksi role database berhasil, tetapi alur CRUD bisnis dan proses enqueue/dequeue job end-to-end belum diuji.

## 2. Arsitektur lokal saat ini

```text
Windows 11 / PowerShell 5.1
│
├── Bun — apps/web (Vite dev server) ───── http://localhost:3000
├── Bun — apps/worker (pg-boss v12; 9 queues)
│
└── Docker Desktop (Linux containers)
    ├── platform-ensu-postgres
    │   ├── PostgreSQL 18.7
    │   ├── PostGIS 3.7.0
    │   ├── pgvector 0.8.7
    │   ├── pg_trgm 1.6
    │   └── 127.0.0.1:5432 → container:5432
    │       volume: platform_ensu_pg_data
    │
    ├── platform-ensu-valkey
    │   └── 127.0.0.1:6379 → container:6379
    │       volume: platform_ensu_valkey_data
    │
    └── pgadmin (container terpisah dari Compose proyek)
        └── 127.0.0.1:5050 → container:80
```

### Endpoint lokal

| Komponen       | Endpoint host           | Kondisi verifikasi                      |
| -------------- | ----------------------- | --------------------------------------- |
| Web dev server | `http://localhost:3000` | Dapat dibuka                            |
| pgAdmin 4      | `http://localhost:5050` | TCP port reachable; container running   |
| PostgreSQL     | `127.0.0.1:5432`        | `pg_isready` menerima koneksi; TCP true |
| Valkey         | `127.0.0.1:6379`        | `PING` menghasilkan `PONG`; TCP true    |

Port database dan cache di-bind ke `127.0.0.1`, bukan `0.0.0.0`, sehingga publikasi port ditujukan hanya ke loopback host.

### Container dan volume

| Service    | Container                | Image                                                  | Volume                                                          |
| ---------- | ------------------------ | ------------------------------------------------------ | --------------------------------------------------------------- |
| PostgreSQL | `platform-ensu-postgres` | `platform-ensu-postgres:18-postgis-3.7` (custom build) | `platform_ensu_pg_data` → `/var/lib/postgresql`                 |
| Valkey     | `platform-ensu-valkey`   | `valkey/valkey:9.2.1-alpine`                           | `platform_ensu_valkey_data` → `/data`                           |
| pgAdmin    | `pgadmin`                | `dpage/pgadmin4:latest`                                | Tidak diinventarisasi dalam sesi ini; container dibuat terpisah |

pgAdmin saat ini bukan service di `docker-compose.yml` proyek. `docker compose up -d` tidak akan membuat atau menyalakannya; jika berhenti, gunakan `docker start pgadmin`.

## 3. Konfigurasi PostgreSQL Docker

### Image dan ekstensi

Dockerfile proyek menggunakan:

```dockerfile
FROM postgis/postgis:18-3.7

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        postgresql-18-pgvector \
        postgresql-contrib-18 \
    && rm -rf /var/lib/apt/lists/*
```

Versi yang terverifikasi pada container:

- PostgreSQL `18.7` (Debian package `18.7-1.pgdg13+5`)
- PostGIS `3.7.0`
- pgvector `0.8.7`
- pg_trgm `1.6`

Init script `docker/postgres/init/30-extensions.sql` membuat ekstensi `postgis`, `vector`, dan `pg_trgm`.

### Database dan locale

- Database: `platform_ensu_dev`
- Encoding: UTF8
- Locale provider: ICU
- ICU locale: `und`
- Inisialisasi menggunakan `POSTGRES_INITDB_ARGS` di Compose.

### Role dan hak akses

Role bootstrap dibuat oleh `docker/postgres/init/20-roles.sh`. Password dibaca dari `.env.docker`; tidak ada password yang dicatat di dokumen ini.

| Role           | Tujuan                                     | Batas/hak akses penting                                                                                                        |
| -------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `postgres`     | Superuser bootstrap/administrasi container | Superuser; jangan digunakan sebagai koneksi runtime aplikasi                                                                   |
| `akaw`         | Owner database                             | `LOGIN`, `NOINHERIT`, bukan superuser; dapat `SET ROLE app_migrator` berdasarkan membership yang dibuat                        |
| `app_migrator` | Drizzle schema/migration owner             | Bukan superuser dan bukan `CREATEDB`; memiliki hak `CREATE` database/schema yang diperlukan migrasi                            |
| `app_runtime`  | Query runtime aplikasi                     | Bukan superuser, `NOCREATEDB`, `NOCREATEROLE`, `NOBYPASSRLS`; `USAGE` pada `public`, tidak memperoleh `CREATE` pada schema itu |
| `app_boss`     | Koneksi pg-boss                            | Bukan superuser; mewarisi hak role `app_runtime`; memiliki `CREATE` pada database agar pg-boss dapat menginisialisasi schema   |

**Penting:** `GRANT CREATE ON DATABASE` bukan `CREATEDB`. Hak `CREATE` pada database mengizinkan pembuatan schema dalam database tersebut; tidak mengizinkan membuat database baru.

Konfigurasi schema yang dibuat oleh init script:

- `public`: `akaw` dan `app_migrator` memperoleh `USAGE, CREATE`; `app_runtime` memperoleh `USAGE`.
- `drizzle`: owner `app_migrator`; migration journal disimpan di schema ini.
- Default privileges dari objek yang dibuat `app_migrator` pada `public` memberikan runtime hak DML tabel, `USAGE/SELECT` sequence, dan `USAGE` type sesuai konfigurasi.
- `PUBLIC` tidak lagi memperoleh seluruh privilege database secara default; `CREATE` pada schema `public` dicabut dari `PUBLIC`.

### Init script hanya untuk volume baru

Docker Official PostgreSQL image menjalankan file dalam `/docker-entrypoint-initdb.d` ketika data directory pertama kali diinisialisasi. Mengubah `20-roles.sh` atau `30-extensions.sql` tidak otomatis mengulang skrip pada named volume yang sudah terisi. Perubahan role/privilege pada database yang sudah berjalan harus diterapkan melalui prosedur SQL/migrasi terkontrol. Jangan menghapus volume hanya untuk memaksa init ulang.

## 4. Environment dan koneksi aplikasi

File environment berada di root monorepo dan diabaikan oleh Git (`.env*`); `.env.example` tetap dapat dilacak.

### Mapping koneksi

| Variable                                                   | Role / tujuan                        | Endpoint pada host Windows         |
| ---------------------------------------------------------- | ------------------------------------ | ---------------------------------- |
| `DATABASE_URL` di `.env.local`                             | Aplikasi web/runtime (`app_runtime`) | `127.0.0.1:5432/platform_ensu_dev` |
| `DIRECT_DATABASE_URL` di `.env.local`                      | pg-boss (`app_boss`)                 | `127.0.0.1:5432/platform_ensu_dev` |
| `VALKEY_URL` di `.env.local`                               | Cache (`valkey`)                     | `127.0.0.1:6379`                   |
| `DRIZZLE_MIGRATION_DATABASE_URL` di `.env.migration.local` | Drizzle (`app_migrator`)             | `127.0.0.1:5432/platform_ensu_dev` |

Dokumen ini sengaja tidak memuat connection string lengkap atau password. Ambil password dari file environment lokal yang dikelola secara privat. Jangan mengirim file `.env.docker`, `.env.local`, atau `.env.migration.local` ke chat, issue publik, atau GitHub.

### Drizzle config

`packages/db/drizzle.config.ts` sekarang:

- Memuat hanya `../../.env.migration.local`.
- Mengharuskan `DRIZZLE_MIGRATION_DATABASE_URL` tersedia.
- Menggunakan `dialect: 'postgresql'`.
- Menggunakan schema `./src/schema.ts` dan output `./drizzle`.
- Menggunakan migration schema `drizzle` serta journal table `__drizzle_migrations`.
- Menjaga `strict: true` dan filter tabel sistem spatial (`spatial_ref_sys`, `geography_columns`, `geometry_columns`, `raster_columns`).

Tujuan pemisahan ini adalah memastikan proses migrasi memakai role khusus `app_migrator`, bukan URL runtime atau pg-boss.

## 5. Migrasi dan status database

- Migrasi Drizzle `0000` sampai `0004` telah berhasil diterapkan pada database Docker lokal.
- `drizzle.__drizzle_migrations` diverifikasi berisi lima entri.
- `0004_rls_remaining_tables.sql` menambahkan/melengkapi kebijakan RLS pada tabel yang tersisa serta membuat constraint trigger untuk keseimbangan ledger.
- Snapshot `packages/db/drizzle/meta/0004_snapshot.json` dan `_journal.json` diperbarui dan masuk commit.
- Schema `pgboss` dan tabel-tabel pg-boss ditemukan setelah worker dijalankan.

### RLS dan ledger

Pemeriksaan yang dilakukan pada database lokal menunjukkan:

- 19 tabel menggunakan `ENABLE ROW LEVEL SECURITY` dan `FORCE ROW LEVEL SECURITY`.
- 46 policy ditemukan.
- Isolasi tenant dalam pengujian normal: tanpa tenant context, query tidak mengembalikan data; tenant A hanya melihat thread miliknya; tenant B hanya melihat thread miliknya; insert lintas pengguna ditolak.
- Constraint trigger `trg_ledger_entries_balanced` pada `ledger_entries` aktif, `DEFERRABLE`, dan `INITIALLY DEFERRED`.

**Temuan keamanan kritis:** role `app_runtime` dapat mengubah custom PostgreSQL GUC `app.actor_role` (contoh: mengubahnya menjadi `admin`) dan kemudian membaca data tenant lain. Karena policy RLS mempercayai `current_setting('app.actor_role', true)` dan `app.current_user_id`, konteks yang dapat diubah oleh sesi runtime bukan sumber otoritas yang aman untuk batas keamanan lintas tenant.

Pengujian ini membuktikan bahwa policy RLS bekerja dalam kondisi konteks dipercaya, tetapi belum membuktikan bahwa konteks tersebut tidak dapat dipalsukan. **Jangan gunakan konfigurasi RLS saat ini sebagai satu-satunya boundary keamanan production.** Signed tenant context/HMAC atau desain trusted-context lain sempat dibahas, tetapi belum diimplementasikan; tidak ada migration `0005` untuk masalah ini pada saat handover. Perbaikan perlu dirancang, diuji, dan diterapkan melalui migrasi baru/patch terkontrol, bukan dengan mengubah diam-diam migration yang sudah diterapkan.

## 6. Menjalankan lingkungan lokal

### Prasyarat

- Windows dan PowerShell 5.1.
- Docker Desktop dengan Linux containers dan Docker Engine aktif.
- Bun terpasang; versi yang tercatat pada sesi ini `1.4.5`.
- Dependency monorepo telah di-install (`bun install`).
- File `.env.docker`, `.env.local`, dan `.env.migration.local` tersedia dan berisi secret lokal yang benar.

### Start sehari-hari

**Terminal A — Docker services (dari root monorepo):**

```powershell
Set-Location "D:\Website\Projects\EncounterSumatra\platform-ensu"
docker compose up -d
docker compose ps
```

Untuk pgAdmin karena ia container terpisah dari Compose proyek:

```powershell
docker start pgadmin
```

Jika container sudah berjalan, perintah tersebut dapat mengembalikan pesan bahwa container sudah aktif; itu bukan masalah.

**Terminal B — Worker:**

```powershell
Set-Location "D:\Website\Projects\EncounterSumatra\platform-ensu\apps\worker"
bun run dev
```

Log start yang teramati:

```text
[worker] pg-boss v12 worker started with 9 registered queues.
```

Bun menampilkan peringatan bahwa file dari `packages/*` berada di luar project directory watcher. Peringatan ini bukan kegagalan startup, tetapi perubahan di package bersama mungkin tidak terpantau oleh `--watch`; restart worker bila perubahan tidak ter-reload.

**Terminal C — Web:**

```powershell
Set-Location "D:\Website\Projects\EncounterSumatra\platform-ensu\apps\web"
bun run dev
```

Akses `http://localhost:3000`.

### Akses pgAdmin

Akses `http://localhost:5050`. Kredensial login pgAdmin berbeda dari kredensial database.

Untuk mendaftarkan PostgreSQL:

- Hostname: `postgres` apabila container `pgadmin` terhubung ke Docker network proyek yang sama.
- Port: `5432`.
- Maintenance database: `platform_ensu_dev`.
- Username: `app_migrator` untuk inspeksi schema/migrasi; gunakan kredensial dari `.env.docker`.

pgAdmin dibuat terpisah. Jika belum satu network, ambil nama network dari container PostgreSQL dan sambungkan container pgAdmin (hanya sekali):

```powershell
$network = docker inspect platform-ensu-postgres --format '{{range $name, $config := .NetworkSettings.Networks}}{{$name}}{{end}}'
$pgAdminNetworks = docker inspect pgadmin --format '{{range $name, $config := .NetworkSettings.Networks}}{{$name}} {{end}}'
if (($pgAdminNetworks -split '\s+') -notcontains $network) {
    docker network connect $network pgadmin
}
```

Alternatif untuk koneksi dari container yang tidak berada dalam network yang sama adalah menggunakan host gateway Docker Desktop (`host.docker.internal`) dan port host `5432`; pastikan aturan akses sesuai lingkungan lokal.

### Stop dengan aman

Tekan `Ctrl+C` pada terminal web dan worker. Untuk menghentikan layanan Compose:

```powershell
Set-Location "D:\Website\Projects\EncounterSumatra\platform-ensu"
docker compose stop
```

`docker compose stop` mempertahankan container dan volume. Saat mulai lagi, jalankan `docker compose up -d`.

**Jangan menjalankan `docker compose down -v`, `docker volume rm`, atau `docker volume prune`** kecuali tim sengaja melakukan reset data dan telah membuat backup yang dapat dipulihkan.

## 7. Operasi dan pemeriksaan harian

### Status container

```powershell
docker compose ps
docker ps
```

Container yang diharapkan:

- `platform-ensu-postgres` — PostgreSQL, `healthy`.
- `platform-ensu-valkey` — Valkey, `healthy`.
- `pgadmin` — container terpisah, `Up`.

### PostgreSQL health dan SQL console

```powershell
docker compose exec -T postgres pg_isready -U postgres -d platform_ensu_dev
docker compose exec -T postgres psql -U postgres -d platform_ensu_dev -c "SELECT current_database(), current_user, version();"
```

Untuk sesi interaktif:

```powershell
docker compose exec postgres psql -U postgres -d platform_ensu_dev
```

Superuser `postgres` hanya untuk administrasi lokal/diagnostik. Aplikasi tetap memakai role yang terpisah.

### Valkey

```powershell
docker compose exec -T valkey valkey-cli ping
```

Hasil yang diharapkan: `PONG`.

### Pemeriksaan port host

```powershell
Test-NetConnection 127.0.0.1 -Port 5432
Test-NetConnection 127.0.0.1 -Port 6379
Test-NetConnection 127.0.0.1 -Port 5050
```

### Drizzle migration

Konfigurasi membaca `.env.migration.local`; pastikan role `app_migrator` dan URL migrasi benar sebelum menjalankan migrasi. Jalankan dari workspace database:

```powershell
Set-Location "D:\Website\Projects\EncounterSumatra\platform-ensu\packages\db"
bun run drizzle-kit check
bun run drizzle-kit migrate
```

Jangan gunakan `drizzle-kit push` untuk workflow migrasi terkontrol tanpa review perubahan schema dan persetujuan tim.

## 8. Backup dan pemulihan

### Backup PostgreSQL native sebelum uninstall

Sebelum PostgreSQL native dihapus, full-cluster dump dibuat menggunakan PostgreSQL 18 `pg_dumpall` ke folder berpola:

`D:\Systems\Backups\platform-ensu\native-postgres-<timestamp>\cluster-all.sql`

File konfigurasi server (`postgresql.conf`, `pg_hba.conf`, `pg_ident.conf`, `postgresql.auto.conf`) disalin bila ada. Inventaris database native saat itu menunjukkan dua database: `platform_ensu_dev` dan `postgres`, masing-masing sekitar 8 MB. Database `platform_ensu_dev` tidak memiliki tabel aplikasi pada schema non-sistem; schema yang terlihat hanya `drizzle` dan `public`, dan extension yang terlihat hanya `plpgsql`. Pemilik menyatakan tidak ada data native yang perlu dipertahankan; data directory native kemudian dihapus.

### Backup PostgreSQL Docker setelah cutover

Backup post-cutover dibuat dengan `pg_dumpall` di dalam container dan disalin ke Windows:

- File: `platform-ensu-docker-cluster.sql`
- Folder: `D:\Systems\Backups\platform-ensu\docker-post-cutover-20261129-174844\`
- Ukuran terlapor: `182,921` bytes.
- SHA-256: `145FC577BA858EEE45BFD1600BFB957A875BE5249F97CA8B12ECAE9FC9B7F909`.
- Pemeriksaan marker: cluster dump, `platform_ensu_dev`, `app_runtime`, `app_boss`, `app_migrator` semuanya ditemukan.
- Salinan konfigurasi meliputi `docker-compose.yml`, `.env.docker`, `.env.local`, `.env.migration.local`, dan `docker/postgres/`.

Folder backup berisi file environment dengan secret. Batasi akses folder tersebut dan jangan unggah ke GitHub.

### Catatan pemulihan

- Dump `pg_dumpall` adalah SQL cluster dump yang dapat dibaca; restore ke cluster target kosong/terencana dengan `psql`/prosedur pemulihan yang sesuai.
- Jangan restore dump penuh secara buta ke database Docker aktif yang sudah memiliki role/schema dengan nama sama. Uji restore pada cluster terpisah/volume baru terlebih dahulu.
- Backup tervalidasi dari sisi keberadaan marker dan checksum, tetapi **restore drill belum dilakukan**. Tim perlu menjadwalkan uji pemulihan berkala.
- Named volume Docker saat ini adalah sumber data aktif; backup SQL terpisah dari volume tersebut.

## 9. Migrasi keluar dari PostgreSQL native Windows

Urutan pekerjaan yang telah selesai:

1. PostgreSQL native Windows berjalan sebagai service `postgres` pada port `5432`; service `postgresql-x64-18` juga tercatat tetapi berhenti. Keduanya mengacu pada `D:\Systems\PostgreSQL\data`.
2. PostgreSQL Docker awalnya dipublikasikan pada port `5433`; Valkey di `6379`.
3. Drizzle migrations `0000–0004` diterapkan ke database Docker; role `app_runtime`, `app_boss`, dan `app_migrator` diuji.
4. Web dapat dibuka di `localhost:3000`; worker start dengan 9 queue; Valkey `PING` menghasilkan `PONG`.
5. Native cluster dibackup. Inventaris native menunjukkan tidak ada tabel aplikasi. Pengguna mengonfirmasi tidak ada data Windows native yang perlu disimpan.
6. Service native dihentikan. Compose port mapping dan tiga URL database diubah dari `5433` ke `5432` (Valkey tetap `6379`).
7. Docker PostgreSQL direcreate menggunakan named volume yang sama; `pg_isready` menerima koneksi pada `5432`.
8. Koneksi tiga role diuji pada port `5432`; web dan worker dijalankan kembali.
9. Backup Docker pasca-cutover dibuat dan marker diperiksa.
10. Dua service Windows dilepas; direktori binary dan data native dihapus; Machine PATH dibersihkan.
11. Verifikasi akhir menunjukkan PostgreSQL dan Valkey healthy, pgAdmin up, port `5432/6379/5050` reachable, serta tidak ada PostgreSQL service atau folder native.

## 10. Git dan GitHub

### Commit infrastruktur yang telah dipush

- Repository: `riomastri/platform-ensu`
- Branch: `feat/phase-3-4-ai-mobile-expansion`
- Commit: `e74e429`
- Message: `feat(db): add Docker PostgreSQL stack and remaining RLS migration`
- Remote: `origin` → `git@github.com:riomastri/platform-ensu.git`
- Push: berhasil; branch remote dibuat dan tracking `origin/feat/phase-3-4-ai-mobile-expansion` diset.
- Commit berisi 8 file, 4,685 insertions, 31 deletions.

File yang masuk commit:

```text
docker-compose.yml
docker/postgres/Dockerfile
docker/postgres/init/20-roles.sh
docker/postgres/init/30-extensions.sql
packages/db/drizzle.config.ts
packages/db/drizzle/0004_rls_remaining_tables.sql
packages/db/drizzle/meta/_journal.json
packages/db/drizzle/meta/0004_snapshot.json
```

File rahasia `.env.docker`, `.env.local`, `.env.migration.local` tidak dimasukkan ke commit; `git check-ignore -v` mengonfirmasi ketiganya diabaikan oleh `.gitignore`.

### Branch dan Pull Request

- Branch tujuan: `feat/phase-3-4-ai-mobile-expansion`.
- Default branch repository: `main`.
- Commit belum di-merge ke `main` pada saat dokumen ini dibuat.
- URL pembuatan PR: `https://github.com/riomastri/platform-ensu/pull/new/feat/phase-3-4-ai-mobile-expansion`.

### Perubahan lokal lain yang tidak masuk commit

Pada pemeriksaan sebelum commit, file berikut masih modified dan tidak di-stage untuk commit database:

```text
apps/web/package.json
apps/web/src/components/ai/ConciergeDrawer.tsx
apps/web/src/server/booking.functions.ts
docs/designs/encounter-sumatra-mvp-marketplace.md
packages/domain/src/rate-limit/index.ts
```

Periksa `git status -sb` sebelum mengerjakan commit berikutnya. Jangan menggunakan `git add -A` secara otomatis tanpa meninjau file. Perubahan ini tidak termasuk dalam commit `e74e429`.

### GitHub Dependabot alert

Saat push, GitHub menampilkan peringatan bahwa default branch `main` memiliki satu vulnerability Dependabot berstatus critical. Nama package dan status penyelesaiannya belum diperiksa dalam sesi ini. Tim perlu membuka tab Security/Dependabot pada repository dan menangani alert tersebut.

## 11. Hal yang belum diuji / batas cakupan

| Area                                              | Status                                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------ |
| Docker container health PostgreSQL dan Valkey     | Diverifikasi                                                                   |
| TCP ports 5432, 6379, 5050                        | Reachable dari Windows                                                         |
| Role DB `app_runtime`, `app_boss`, `app_migrator` | Koneksi diverifikasi                                                           |
| Drizzle migrations 0000–0004                      | Berhasil diterapkan pada DB lokal                                              |
| pg-boss startup dan registrasi 9 queue            | Diverifikasi                                                                   |
| Schema dan tabel `pgboss`                         | Ditemukan                                                                      |
| Web dev server                                    | Dapat diakses                                                                  |
| UI/fitur CRUD bisnis terhadap database            | Belum diuji; belum ada penggunaan DB melalui UI saat sesi                      |
| Enqueue/dequeue job end-to-end                    | Belum diuji                                                                    |
| Full build, typecheck, lint, unit/e2e suite       | Tidak dijalankan sebagai bagian dari cutover ini                               |
| PostgreSQL restore drill                          | Belum dilakukan                                                                |
| RLS trusted tenant context                        | Belum aman; isu spoofing GUC terbukti                                          |
| pgAdmin server registration/network               | Container dan port tersedia; koneksi server perlu dikonfirmasi per workstation |

## 12. Risiko, keputusan, dan tindak lanjut tim

### Prioritas P0 — sebelum production

1. Rancang dan implementasikan trusted tenant context untuk RLS. Jangan mengandalkan GUC `app.actor_role`/`app.current_user_id` yang dapat diubah oleh role runtime sebagai otoritas tunggal.
2. Buat test keamanan yang secara eksplisit mencoba memalsukan role/tenant context, akses lintas tenant, dan bypass melalui worker/pg-boss.
3. Tinjau seluruh policy RLS, role membership, default privileges, dan SECURITY DEFINER functions (bila ada) sebelum production.
4. Periksa Dependabot critical alert pada `main` dan perbarui dependency yang terdampak melalui branch terpisah.

### Prioritas P1 — stabilisasi tim/dev workflow

1. Lakukan restore drill dari `platform-ensu-docker-cluster.sql` ke volume/cluster terpisah.
2. Verifikasi ulang `git status -sb`, lalu susun commit terpisah untuk perubahan Concierge, booking, rate limiter, package, dan dokumen desain.
3. Pertimbangkan memasukkan pgAdmin ke Compose profile/tooling Compose atau mendokumentasikan lifecycle container eksternal dan network-nya secara permanen.
4. Pin versi image pgAdmin (saat ini `latest`) agar environment tim dapat direproduksi.
5. Tambahkan skrip health check/diagnostic dan dokumentasikan cara menjalankan worker/web dengan watcher monorepo yang memantau `packages/*`.
6. Jalankan `typecheck`, lint, test, build, dan E2E lengkap pada branch setelah perubahan aplikasi digabungkan.

### Prioritas P2 — operasional

1. Tentukan retensi backup, jadwal backup otomatis, off-device copy, dan pengamanan secret.
2. Catat versi Docker Desktop/Engine/Compose dan versi Bun/Node yang distandarkan bagi anggota tim.
3. Siapkan template `.env.docker.example` tanpa secret jika tim memerlukan onboarding yang dapat direproduksi.
4. Tambahkan langkah setup database untuk anggota baru: generate secrets, `bun install`, `docker compose up -d --build`, migration, start worker, start web.

## 13. Checklist onboarding anggota tim

- [ ] Akses repository `riomastri/platform-ensu` dan branch kerja yang disepakati.
- [ ] Install Docker Desktop (Linux containers), Bun, dan Git.
- [ ] Clone repository dan jalankan `bun install` dari root.
- [ ] Buat `.env.docker` lokal dengan secret unik; jangan commit.
- [ ] Buat `.env.local` untuk runtime (`DATABASE_URL`, `DIRECT_DATABASE_URL`, `VALKEY_URL`).
- [ ] Buat `.env.migration.local` berisi `DRIZZLE_MIGRATION_DATABASE_URL`.
- [ ] Jalankan `docker compose config --quiet` tanpa membagikan output sensitif.
- [ ] Jalankan `docker compose up -d --build`.
- [ ] Pastikan PostgreSQL healthy dan Valkey membalas `PONG`.
- [ ] Jalankan `bun run drizzle-kit migrate` dari `packages/db` sesuai prosedur tim.
- [ ] Jalankan worker dari `apps/worker`.
- [ ] Jalankan web dari `apps/web`.
- [ ] Verifikasi `localhost:3000` dan (bila dipakai) pgAdmin `localhost:5050`.
- [ ] Pastikan semua `.env*` tetap ignored dan tidak masuk Git.
- [ ] Baca bagian RLS security caveat sebelum menguji data tenant atau men-deploy.

## 14. Referensi internal proyek

- Repository: https://github.com/riomastri/platform-ensu
- Branch kerja: https://github.com/riomastri/platform-ensu/tree/feat/phase-3-4-ai-mobile-expansion
- Commit `e74e429`: https://github.com/riomastri/platform-ensu/commit/e74e429
- Buat PR: https://github.com/riomastri/platform-ensu/pull/new/feat/phase-3-4-ai-mobile-expansion
- Web lokal: http://localhost:3000
- pgAdmin lokal: http://localhost:5050

---

**Status dokumen:** Catatan serah-terima berdasarkan sesi kerja sampai 29 November 2026. Setiap anggota tim perlu memeriksa ulang status branch, container, migrasi, dan file environment di workstation masing-masing sebelum menjalankan perubahan destruktif.
