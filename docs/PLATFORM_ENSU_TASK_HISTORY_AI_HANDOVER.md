# Platform Encounter Sumatra (`platform-ensu`)

# Riwayat Implementasi TASK dan AI Engineering Handover

**Tujuan dokumen:** menjadi catatan teknis yang dapat dibaca dan dijalankan oleh AI coding agent dengan kemampuan model terbatas (misalnya model _low/medium tier_). Dokumen ini menggunakan instruksi langsung, istilah yang konsisten, batas perubahan yang tegas, dan aturan validasi yang eksplisit.

**Repository:** `riomastri/platform-ensu`  
**Path pengembangan yang terakhir diverifikasi:** `D:\Website\Projects\EncounterSumatra\platform-ensu`  
**Branch aktif terakhir yang diverifikasi:** `main` (sebelumnya `fix/separate-geo-bookability`)  
**HEAD terakhir yang diverifikasi:** `736b64b8d7be63768c83de9af9f961c62e40701d` (di atas `71cbf0c96a7030800633523d8d765b59583eb508`)  
**Tanggal verifikasi dokumen:** 2 Desember 2026

> **Peringatan akurasi:** Informasi baseline di atas diverifikasi pada waktu penyusunan/pembaruan dokumen. AI agent yang membaca dokumen ini tetap wajib memeriksa keadaan repository terkini (`git branch`, `git rev-parse HEAD`, `git status`) sebelum melakukan pekerjaan.

---

## 1. Cara Membaca dan Menggunakan Dokumen Ini

Dokumen ini menggabungkan tiga jenis informasi yang berbeda:

| Label                         | Arti                                                                             | Cara AI harus memperlakukannya                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **PRD / IMPLEMENTATION PLAN** | Rencana implementasi bernomor yang dicatat dalam dokumen arsitektur resmi.       | Gunakan sebagai baseline arsitektur. Jangan menganggap setiap butir memiliki laporan penyelesaian terpisah. |
| **REPORTED COMPLETE**         | Perubahan yang dilaporkan selesai oleh AI agent dan dievaluasi dalam percakapan. | Anggap sebagai riwayat pekerjaan. Periksa kode dan test saat mengubah area terkait.                         |
| **DOCUMENTATION GAP**         | Riwayat TASK tidak tersedia secara lengkap.                                      | Jangan mengarang detail, file, keputusan, atau hasil pengujian. Telusuri Git history dan dokumen sumber.    |
| **OPEN LIMITATION**           | Batasan yang masih dilaporkan ada.                                               | Jangan menyebutnya sudah selesai tanpa bukti baru.                                                          |

### 1.1 Batas cakupan riwayat

Dokumen arsitektur resmi repository menyediakan **20 butir implementasi bernomor** untuk Phase 1, Phase 2A, dan Phase 2B. Riwayat percakapan yang tersedia kemudian mendokumentasikan pekerjaan **TASK 25.1 sampai TASK 25.4.6.3** secara lebih rinci.

Detail pelaksanaan **TASK 21, TASK 22, TASK 23, dan TASK 24** tidak tersedia secara lengkap dalam sumber riwayat yang dapat diverifikasi saat penyusunan dokumen ini. Yang diketahui hanya bahwa sejumlah file dari pekerjaan TASK 23 hingga TASK 25.4.4 telah menjadi perubahan lokal yang harus dipertahankan. Karena itu, bagian tersebut ditandai sebagai _documentation gap_.

Jangan menafsirkan nomor 1–20 sebagai bukti bahwa seluruh pekerjaan telah dikerjakan oleh satu agent dalam satu urutan. Itu adalah daftar implementasi dalam PRD. README repository menyatakan Phase 1, Phase 2A, Phase 2B, dan fase lanjutan telah diimplementasikan pada baseline yang didokumentasikan, tetapi setiap perubahan tetap harus diverifikasi terhadap kode terkini.

### 1.2 Urutan sumber kebenaran

Ketika terjadi perbedaan informasi, gunakan urutan berikut:

1. Kode, schema, migration, dan test yang benar-benar ada pada branch aktif.
2. `AGENTS.md` dan instruksi package-level yang berlaku.
3. PRD/as-built architecture: `docs/designs/encounter-sumatra-mvp-marketplace.md`.
4. `README.md` dan dokumen technical handover.
5. Dokumen riwayat TASK ini.
6. Laporan lama AI agent.

Laporan AI agent adalah bukti bahwa suatu pekerjaan **dilaporkan** selesai, bukan pengganti pemeriksaan kode.

---

## 2. Ringkasan Arsitektur Repository

`platform-ensu` adalah monorepo marketplace perjalanan Encounter Sumatra. Platform menggabungkan pemesanan pengalaman perjalanan, produk itinerary digital, pembayaran DOKU/Wise, supplier operations, AI Concierge, dan worker latar belakang.

### 2.1 Struktur package utama

| Lokasi                    | Tanggung jawab                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/web/`               | Aplikasi web TanStack Start, server functions, route, AI Concierge, checkout, webhook, dan UI.                                                   |
| `apps/worker/`            | Worker `pg-boss v12` untuk timeout, PDF, notifikasi, payment reconciliation, dan RAG sync.                                                       |
| `packages/db/`            | Drizzle ORM, PostgreSQL connection pool, schema, migrations, RLS, tenant context, dan adapter transaksi `pg-boss`.                               |
| `packages/domain/`        | Aturan bisnis TypeScript yang independen dari framework web. Berisi booking, inventory, finance, payments, itinerary, safety, dan AI guardrails. |
| `packages/integrations/`  | Adapter provider eksternal seperti DOKU, Wise, Midtrans port, Cloudflare R2/PDF, notifikasi, dan AI router.                                      |
| `packages/shared/`        | Tipe, enum, schema, dan utilitas bersama.                                                                                                        |
| `packages/ui/`            | Komponen UI bersama.                                                                                                                             |
| `packages/design-tokens/` | Design token, termasuk token warna OKLCH.                                                                                                        |

### 2.2 Teknologi utama menurut README

- Bun untuk package management dan tooling.
- Node.js 26 atau versi yang ditetapkan oleh `engines` untuk runtime server/worker.
- Turborepo untuk orkestrasi monorepo.
- TanStack Start, React, TanStack Router, Nitro.
- TanStack AI untuk AI Concierge.
- Better Auth untuk autentikasi dan organisasi.
- Drizzle ORM dan PostgreSQL 18.
- PostGIS, pgvector, pg_trgm.
- FORCE ROW LEVEL SECURITY (RLS) untuk isolasi data.
- `pg-boss v12` untuk antrean dan scheduled jobs.

**Jangan mengganti teknologi inti atau menambahkan framework baru hanya karena lebih familier.** Perubahan dependency harus didukung kebutuhan teknis yang nyata dan sesuai PRD.

---

## 3. TASK 1–20: Baseline Implementasi dari PRD

Bagian ini menjelaskan 20 butir bernomor dalam dokumen arsitektur resmi. Tujuannya membantu AI memahami mengapa komponen platform dibentuk dan bagaimana satu bagian bergantung pada bagian lain.

### Phase 1 — Core Workspace, Database, Domain, Guardrails, Integrations

#### TASK 1 — Root Workspace dan Turborepo

**Area:** `package.json`, `turbo.json`.

**Tujuan:** menyatukan perintah kerja seluruh monorepo melalui Bun dan Turborepo.

**Cakupan yang direncanakan:**

- Menetapkan Bun sebagai package manager.
- Menambahkan script root untuk worker, test, E2E test, dan AI golden evaluation.
- Menambahkan task yang sesuai dalam `turbo.json`.
- Memastikan task antar-package berjalan melalui pipeline yang konsisten.

**Catatan untuk AI:** jangan membuat script root baru sebelum memeriksa script yang sudah tersedia. Jangan mengubah pipeline caching atau dependency task tanpa memahami efek ke package lain.

#### TASK 2 — Environment Variables dan README

**Area:** `.env.example`, `README.md`.

**Tujuan:** menetapkan kontrak konfigurasi lingkungan untuk web, worker, database, payment, AI, storage, dan notifikasi.

**Cakupan yang direncanakan:**

- Memisahkan URL database runtime, migrasi, dan integration test.
- Menentukan pool size web dan worker.
- Mendokumentasikan mode DOKU settlement.
- Mendokumentasikan konfigurasi DOKU, Wise, R2, PDF, AI provider, email/WhatsApp, dan Bugsink.
- Menandai layanan opsional dengan jelas.
- Menghapus konfigurasi layanan lama yang tidak lagi menjadi baseline.

**Aturan keamanan:** jangan pernah menulis secret sungguhan ke `.env.example`, Git, log, atau dokumentasi. Jangan mencetak isi `.env.local` atau credential ke laporan.

#### TASK 3 — Docker Compose dan Infrastruktur Development

**Area:** `docker-compose.yml`, `docker/postgres/`.

**Tujuan:** menyediakan PostgreSQL lokal beserta ekstensi yang dibutuhkan. Cache Valkey bersifat opsional.

**Cakupan yang direncanakan:**

- PostgreSQL 18 dengan PostGIS dan pgvector.
- Valkey ditempatkan pada profile optional-cache.
- Database dapat dijalankan secara lokal tanpa menjadikan cache opsional sebagai dependency wajib.

**Aturan keamanan data:** jangan menjalankan `docker compose down -v` atau perintah yang menghapus volume kecuali user secara eksplisit meminta reset data.

#### TASK 4 — Konfigurasi Package Database

**Area:** `packages/db/package.json`, `packages/db/drizzle.config.ts`.

**Tujuan:** memastikan Drizzle menggunakan schema entrypoint yang benar dan konfigurasi PostgreSQL/PostGIS yang ketat.

**Cakupan yang direncanakan:**

- Mempertahankan satu schema entrypoint yang konsisten dengan package exports.
- Mengaktifkan TypeScript strictness pada konfigurasi terkait.
- Menyaring tabel/objek PostGIS yang tidak dikelola Drizzle secara langsung.

**Aturan AI:** periksa package exports sebelum mengubah file schema. Jangan membuat schema entrypoint paralel.

#### TASK 5 — Database Runtime Helpers, RLS Context, dan Auth Schema

**Area:** `packages/db/src/index.ts`, `boss-adapter.ts`, `schema/auth.ts`.

**Tujuan:** menyediakan database primitives yang dipakai aplikasi web dan worker.

**Cakupan yang direncanakan:**

- `createDbPool(max)` untuk pool web/worker.
- `withTenantContext(db, ctx, fn)` untuk menetapkan tenant/actor context dengan `SET LOCAL` di dalam transaksi.
- `asPgBossDb(tx)` untuk membuat job enqueueing menjadi bagian dari transaksi.
- Auth schema untuk user role, organization, member, invitation, dan active organization.

**Invariant:** operasi yang membutuhkan RLS harus berjalan dalam tenant context yang benar. Jangan mengganti `withTenantContext` dengan query tanpa konteks.

#### TASK 6 — Database Schema Marketplace

**Area:** `packages/db/src/schema/` dan `schema.ts`.

**Tujuan:** membangun tabel dan enum untuk marketplace.

**Cakupan yang direncanakan:**

- Geo, supplier, catalog, inventory, booking, payment, ledger, dispute, itinerary, review, notification, rate limit, affiliate, dan AI.
- Foreign key dan relasi antar-entitas.
- Snapshot booking yang immutable untuk menjaga nilai transaksi saat booking dibuat.
- Inventory hold per jadwal/rentang tanggal.
- Double-entry ledger dengan nilai IDR berbasis integer/BIGINT.
- Vector dan full-text fields untuk pencarian pengetahuan AI.

**Aturan AI:** jangan menambah kolom atau mengubah enum berdasarkan dugaan. Periksa schema, migrasi, query, dan test yang menggunakan field tersebut.

#### TASK 7 — Migration, FORCE RLS, Policy, dan Index

**Area:** `packages/db/drizzle/*.sql`, schema, migration journal, script reindex.

**Tujuan:** melindungi data tenant dan menyediakan index untuk query marketplace.

**Cakupan yang direncanakan:**

- Migration untuk role runtime non-superuser.
- FORCE ROW LEVEL SECURITY pada tabel sensitif.
- Policy berdasarkan tenant dan actor role.
- Index HNSW, GIN, dan trigram untuk query yang diperlukan.
- Migration journal yang benar.
- Script reindex manual terpisah untuk operasi yang tidak boleh dijalankan di transaksi migration.

**Invariant:** jangan pernah melemahkan RLS untuk membuat test lulus. Integration test harus membuktikan akses dengan role runtime yang sesuai, bukan superuser.

#### TASK 8 — Shared Package, Design Tokens, dan UI Package

**Area:** `packages/shared/`, `packages/design-tokens/`, `packages/ui/`.

**Tujuan:** memindahkan tipe, token, dan komponen bersama ke package yang dapat digunakan web.

**Cakupan yang direncanakan:**

- Enum dan format uang IDR pada shared package.
- Design token OKLCH, responsive values, dan print styling.
- Komponen UI bersama serta helper class-name.
- Migrasi UI dilakukan tanpa langsung menghapus komponen lama sebelum semua consumer berpindah.

**Aturan AI:** jangan menghapus komponen legacy sebelum pencarian seluruh import membuktikan tidak ada consumer yang tertinggal.

#### TASK 9 — Domain Package

**Area:** `packages/domain/`.

**Tujuan:** memisahkan aturan bisnis dari framework web.

**Cakupan yang direncanakan:**

- Catalog, supplier, safety, inventory, booking, payments, finance, itineraries, reviews, rate limit.
- Aturan T1–T4, kapasitas `PER_UNIT`/`PER_PAX`/`PER_SLOT`, multi-day inventory, hold release, settlement, dan temporal guards.
- AI guardrails: PII scrubber, itinerary validation, controlled tool registry, dan RAG retrieval.

**Invariant arsitektur:** `packages/domain` adalah business logic layer. Jangan menambahkan import dari `apps/web` atau `apps/worker` ke domain package.

#### TASK 10 — Integrations Package

**Area:** `packages/integrations/`.

**Tujuan:** memisahkan komunikasi dengan layanan eksternal dari aturan domain.

**Cakupan yang direncanakan:**

- Payment gateway port untuk DOKU dan adapter Midtrans.
- Wise mutation ingestion port.
- Cloudflare R2 dan PDF adapter.
- Email/WhatsApp notifications.
- AI router dan provider integrations.
- Deteksi DOKU split settlement dan fallback.

**Aturan AI:** integrasi harus memiliki tipe/kontrak yang jelas. Jangan memalsukan kemampuan provider yang belum dibuktikan lewat dokumentasi atau validasi eksternal.

#### TASK 11 — Unit Test, PostgreSQL Test, dan AI Golden Evaluation

**Area:** domain tests, integration tests, `golden-eval.dataset.json`, `scripts/run-golden-eval.ts`.

**Tujuan:** menguji aturan domain dan perilaku AI dengan dataset deterministik.

**Cakupan yang direncanakan:**

- Unit test untuk inventory, booking, finance, itinerary, rate limit, dan AI guardrails.
- Integration test PostgreSQL memakai role runtime non-superuser.
- Golden evaluation dataset untuk AI Concierge.

**Aturan AI:** jangan menghapus assertion, menurunkan target, atau menandai test sebagai skip hanya untuk memperoleh hasil hijau.

### Phase 2A — Worker, Server Core, AI Concierge, dan 17 Layar MVP

#### TASK 12 — Background Worker `pg-boss`

**Area:** `apps/worker/`.

**Tujuan:** menjalankan pekerjaan latar belakang di proses terpisah dari web.

**Sembilan kontrak job yang direncanakan:**

1. `booking.review-timeout`
2. `booking.payment-timeout`
3. `voucher.generate-pdf`
4. `itinerary.generate-pdf`
5. `notify.dispatch`
6. `doku.reconcile`
7. `wise.poll-mutations`
8. `settlement.complaint-window-elapsed`
9. `ai.rag-sync`

Setiap job harus memiliki perilaku retry dan idempotency key/singleton key sesuai kontraknya.

**Aturan AI:** jangan membuat job yang melakukan settlement tanpa memeriksa lock, idempotency, tenant context, dan transaksi database.

#### TASK 13 — Web App Foundation

**Area:** `apps/web/package.json`, Vite, styles, start, router, root route, i18n, redirect, PWA manifest.

**Tujuan:** membangun fondasi TanStack Start untuk aplikasi web.

**Cakupan yang direncanakan:**

- Node runtime requirement dan dependency package internal.
- Locale Indonesia/Inggris dan legacy 301 redirects.
- CSRF middleware untuk Server Functions.
- SSR/router cache handling.
- Font dan styling baseline.
- PWA manifest.

**Aturan AI:** jangan mengubah route convention atau middleware tanpa memeriksa seluruh file route dan test.

#### TASK 14 — Authentication dan RBAC

**Area:** `auth.server.ts`, `auth-client.ts`, `AuthPanel.tsx`.

**Tujuan:** autentikasi, organisasi supplier, dan role staf.

**Cakupan yang direncanakan:**

- Better Auth Drizzle adapter.
- Organization plugin.
- Role user yang tidak dapat diubah sendiri oleh client.
- Role internal `cs`, `travel_ops`, dan `admin`.
- Rate limiting pada autentikasi.

**Invariant:** role/permission harus diverifikasi server-side. UI hiding bukan kontrol keamanan.

#### TASK 15 — AI Concierge Core dan DOKU Webhook

**Area:** `/api/concierge`, Concierge Drawer, Approval Interrupt Card, DOKU webhook route.

**Tujuan:** menghubungkan AI Concierge dengan controlled tools dan membangun endpoint webhook pembayaran.

**AI Concierge mencakup:**

- Anonymous visitor cookie bertanda tangan HMAC.
- Pengaitan kepemilikan thread saat anonymous user login.
- Kuota berbeda untuk anonymous dan authenticated users.
- PII scrubbing dua arah.
- 13 controlled tools.
- Approval interrupts untuk aksi yang membutuhkan persetujuan.
- Tool tertentu mengembalikan `AUTH_REQUIRED` bagi anonymous user.

**DOKU webhook wajib menjaga:**

- Validasi signature pada raw body.
- Validasi Request-Timestamp.
- Validasi Request-Id/replay protection.
- Idempotency.
- Kesesuaian client dan payment reference.
- Kesesuaian amount/currency serta status provider.

#### TASK 16 — Server Functions

**Area:** `apps/web/src/server/`.

**Tujuan:** mengimplementasikan endpoint/server functions untuk catalog, booking, checkout, itinerary, review, supplier, dan admin.

**Aturan dasar:**

- Validasi input menggunakan schema.
- Gunakan `withTenantContext` untuk akses database yang membutuhkan RLS.
- Verifikasi auth, owner, dan role di server.
- Gunakan domain package untuk business rules.
- Jangan menaruh business logic besar langsung di route atau UI.

#### TASK 17 — Tepat 17 Layar MVP

**Area:** `apps/web/src/routes/`.

**Tujuan:** menyelesaikan layar traveler, supplier, admin, dan public.

**Pembagian layar:**

- Layar 1–5: Homepage, Search Results, Destination Page, Experience Detail, Itinerary Product Detail.
- Layar 6: Authentication.
- Layar 7–13: Checkout, Booking Request Status, Payment Status, Booking Confirmation/Web Voucher, My Bookings, Booking Detail/Management, Review Submission.
- Layar 14–15: Supplier Dashboard dan Supplier Booking Detail.
- Layar 16–17: Admin Catalog Management dan Admin/CS Operations.

**Aturan AI:** pertahankan route guard, locale validation, auth boundary, RLS, dan ownership. Jangan menganggap route yang hanya menyembunyikan tombol sudah terlindungi.

### Phase 2B — Legacy Cutoff, E2E, dan Production Hardening

#### TASK 18 — Penghapusan Legacy Web/API

**Area:** package dependencies, legacy `/api/chat`, Chat component, UI duplicates, `packages/api/`.

**Tujuan:** menghapus placeholder/legacy implementation setelah migrasi ke struktur baru benar-benar selesai.

**Aturan:** hapus hanya setelah pencarian import dan test membuktikan tidak ada consumer yang masih menggunakannya.

#### TASK 19 — Playwright E2E dan Security Tests

**Area:** Playwright config dan `apps/web/tests/e2e/`.

**Tujuan:** menguji tujuh customer-use journeys (CUJ) dan kontrol keamanan.

**Cakupan yang direncanakan:**

- 3P DOKU booking.
- 1P Wise booking.
- Timers.
- Completion/dispute.
- Cancellation/T4.
- Itinerary PDF.
- AI Concierge.
- Security and RLS.

**Aturan AI:** jangan mengubah expected behavior hanya untuk membuat E2E lewat. Cari penyebab di implementasi atau fixture.

#### TASK 20 — Production Hardening dan Deployment Configuration

**Area:** systemd, Nginx, firewall, pgBackRest.

**Tujuan:** memperkuat runtime dan operasi produksi.

**Cakupan yang direncanakan:**

- Systemd sandboxing dan resource limits.
- Nginx rate limiting dan trusted proxy handling.
- Security headers.
- SSE configuration untuk Concierge.
- Firewall origin yang membatasi akses ke Cloudflare dan provider yang diizinkan.
- PostgreSQL point-in-time recovery backup ke R2.

**Aturan AI:** perubahan infrastruktur bersifat sensitif. Jangan menjalankan deployment, restart service, firewall update, atau operasi backup/restore tanpa scope dan izin eksplisit.

---

## 4. TASK 21–24 — Celah Riwayat yang Harus Dihormati

Sumber yang tersedia tidak memberikan deskripsi per TASK untuk nomor 21, 22, 23, dan 24. Laporan lama hanya menyatakan bahwa perubahan lokal dari TASK 23 hingga TASK 25.4.4 harus dipertahankan.

**AI dilarang mengisi bagian ini dengan dugaan.** Sebelum mengubah area yang mungkin berkaitan dengan TASK 21–24:

1. Jalankan `git log --oneline --decorate --all` untuk memahami riwayat commit yang tersedia.
2. Jalankan `git status --short` untuk mengidentifikasi pekerjaan lokal.
3. Periksa `git diff` dan `git diff --cached`.
4. Periksa file untracked dengan hati-hati. Jangan menghapus atau memindahkannya.
5. Cari prompt/report TASK lama jika tersedia di repository atau arsip kerja.
6. Jika konteks tidak ditemukan, nyatakan bahwa riwayat TASK 21–24 belum terdokumentasi. Jangan menyimpulkan bahwa task tersebut tidak pernah dikerjakan.

### Informasi kontinuitas yang diketahui

- Sejumlah modified/untracked files dari TASK 23 hingga TASK 25.4.6.3 sebelumnya berada di working tree, lalu telah di-commit ke branch `main` pada commit `736b64b` (`feat(payments): harden booking/itinerary checkout, DOKU/Wise reconciliation, and RLS preflight`).
- Perubahan tersebut tersebar di `apps/web`, `apps/worker`, `packages/db`, `packages/domain`, dan `packages/integrations`.
- Tidak ada izin otomatis untuk mereset, stash, discard, clean, stage, commit, push, atau deploy working tree yang masih ada.

---

## 5. TASK 25 — Penguatan Payment, Settlement, dan Reconciliation

Bagian ini merangkum pekerjaan yang dilaporkan selesai dalam rangkaian TASK 25.1 sampai TASK 25.4.6.3.

### TASK 25.1 — Inventory Hold Commitment dan DOKU Booking Webhook

**Tujuan:** memastikan booking hanya difinalisasi setelah inventory hold benar-benar berhasil di-commit.

**Perubahan utama yang dilaporkan:**

- `commitHoldTx` di `packages/domain/src/inventory/index.ts` dibuat lebih ketat dan mengembalikan typed result.
- Kondisi hold hilang, tidak aktif, expired, schedule tidak lengkap, atau tidak ditemukan ditangani secara eksplisit.
- Lock hold, hold-schedule, dan availability-schedule dilakukan dengan urutan stabil.
- Waktu PostgreSQL `clock_timestamp()` diambil setelah lock diperoleh agar validasi expiry tidak menggunakan transaction-start time yang sudah stale.
- Hold yang sudah `COMMITTED` menghasilkan idempotent result dan tidak menambah kapasitas committed dua kali.
- DOKU booking webhook hanya memfinalisasi booking `AWAITING_PAYMENT` jika commit hold sukses.
- Kegagalan hold atau state booking yang tidak sesuai menghasilkan durable `MANUAL_REVIEW`, bukan settlement palsu.
- DOKU gateway reference menggunakan `orderId` yang stabil; checkout token disimpan sebagai token terpisah.

**Invariant:** DOKU SUCCESS saja tidak cukup untuk mengonfirmasi booking. Inventory hold harus berhasil di-commit.

### TASK 25.2 — Shared Booking Payment Finalizer dan Wise Admin Reconciliation

**Tujuan:** menghilangkan duplikasi settlement booking antara DOKU webhook dan Wise manual reconciliation.

**Perubahan utama yang dilaporkan:**

- Finalizer canonical dipindahkan ke `packages/domain/src/payments/booking-payment-finalizer.ts`.
- Fungsi utama: `finalizeBookingPaymentTx`.
- Web menggunakannya melalui adapter tipis yang menginjeksi job enqueueing.
- Finalizer menangani payment state, hold commitment, credit redemption, voucher generation, booking updates, audit, ledger, outbox, dan jobs dalam transaksi.
- Cash ledger account dibedakan per provider: DOKU menggunakan `CASH_DOKU_CLEARING`, Wise menggunakan `CASH_WISE_BANK`.
- Wise manual reconciliation memvalidasi administrator dan match evidence sebelum memanggil finalizer bersama.
- Lock order mengikuti payment terlebih dahulu sebelum booking dan inventory-related locks.

**Invariant:** satu jalur finalisasi booking digunakan oleh semua provider. Jangan membuat settlement booking kedua di webhook atau worker.

### TASK 25.3 — DOKU dan Wise Worker Reconciliation

**Tujuan:** memungkinkan worker merekonsiliasi status provider tanpa bergantung sepenuhnya pada webhook.

**Perubahan utama yang dilaporkan:**

- `apps/worker/src/jobs/doku-reconcile.ts` memilih payment DOKU `PENDING`.
- Provider status lookup dijalankan di luar transaksi database.
- Setelah provider merespons, payment di-lock dan seluruh state/reference/amount/currency diperiksa ulang.
- DOKU SUCCESS diarahkan ke shared booking finalizer.
- Status `EXPIRED` tidak dibiarkan PENDING terus-menerus; ditandai `REJECTED` dengan reason `EXPIRED`.
- Amount provider yang hilang tidak boleh diganti dengan expected amount.
- Konfigurasi provider fallback tidak boleh diam-diam melewati validasi account.
- Wise worker menggunakan `MutationIngestor`, lock payment, match mutation evidence, dan finalizer bersama.
- Wise production feed masih mengembalikan array kosong karena VQ-01b belum aktif; worker aman no-op sampai feed tervalidasi.

#### TASK 25.3.1 — Late DOKU SUCCESS Setelah EXPIRED

**Masalah:** provider dapat melaporkan SUCCESS setelah worker lebih dahulu menandai payment REJECTED/EXPIRED.

**Perubahan utama:**

- Verified SUCCESS untuk payment `REJECTED` + `EXPIRED` tidak diperlakukan sebagai replay biasa.
- Payment diubah menjadi `MANUAL_REVIEW` dengan reason `LATE_SUCCESS_AFTER_EXPIRED`.
- Tidak ada booking finalization, inventory hold, ledger, voucher, atau success jobs.
- Tujuan utamanya adalah mempertahankan bukti uang yang benar-benar masuk tanpa mengaktifkan booking otomatis.

#### TASK 25.3.2 — Late SUCCESS dengan Amount/Currency Mismatch

**Perubahan utama:**

- Late SUCCESS dengan IDR amount mismatch menjadi MANUAL_REVIEW dengan reason khusus.
- Currency non-IDR yang terverifikasi menjadi MANUAL_REVIEW dengan reason khusus.
- Foreign currency amount tidak boleh ditulis ke kolom `actualReceivedIdr`.
- Verifikasi signature/provider authenticity dipisahkan dari validasi business amount/currency.
- Tidak ada finalizer atau inventory side effects pada late-success review path.

**Invariant:** bukti provider yang valid tetapi tidak sesuai kontrak pembayaran harus dipertahankan untuk pemeriksaan manual; jangan mengubahnya menjadi settlement sukses.

### TASK 25.4.1 — Satu Blocking Payment per Booking

**Tujuan:** mencegah dua payment attempt aktif untuk satu booking.

**Perubahan utama:**

- Migration `0006` menambahkan partial unique index `payments_one_active_per_booking_idx`.
- Index mengecualikan hanya payment `REJECTED` + `FAILED`, karena kombinasi tersebut dianggap kegagalan definitif untuk DOKU booking retry.
- `REJECTED` + `EXPIRED` tetap memblokir attempt baru karena kemungkinan late SUCCESS masih ada.
- Race DOKU/Wise dan duplicate payment diuji dengan real PostgreSQL dan FORCE RLS.

**Invariant:** jangan melemahkan partial unique index untuk membuat retry lebih mudah.

### TASK 25.4.2 — DOKU Booking Checkout Pre-Persist

**Masalah:** jika aplikasi memanggil DOKU sebelum payment attempt disimpan, timeout atau kegagalan jaringan dapat membuat state provider dan database tidak sinkron.

**Perubahan utama yang dilaporkan:**

- Core `initiateDokuCheckoutCore` diekstrak ke `apps/web/src/server/doku-checkout.server.ts`.
- Tx1 melakukan rate limit, locking payment/booking, validasi state, credit reserve, update payable, dan insert payment `PENDING`/`CREATING_SESSION` sebelum network request DOKU.
- Provider request dijalankan setelah Tx1 selesai.
- Gateway reference menggunakan `DOKU-${paymentId}`; idempotency key menggunakan payment ID.
- Migration `0007` menambahkan `checkoutUrl` dan `checkoutExpiresAt` serta unique DOKU gateway reference index.
- Tx2 hanya mengubah `CREATING_SESSION` menjadi `INITIATED` jika payment masih PENDING.
- Definitive provider errors dikompensasi melalui transaksi terpisah. Ambiguous errors seperti timeout, network error, 5xx, 408, dan 429 mempertahankan payment attempt agar dapat direkonsiliasi.
- Worker memberi grace period 120 detik untuk `CREATING_SESSION`.

**Invariant:** jangan menganggap network timeout sebagai bukti bahwa DOKU tidak membuat transaksi.

### TASK 25.4.3 — Wise Initiation dan Payment Timeout Guard

**Tujuan:** mengamankan inisiasi Wise dan mencegah timeout job merusak state pembayaran yang sedang diproses.

**Perubahan utama yang dilaporkan:**

- `initiateWise1pTransferCore` ditambahkan pada `apps/web/src/server/wise-checkout.server.ts`.
- Payment lock diperoleh sebelum booking lock.
- Wise pending attempt yang valid digunakan kembali tanpa mengganti reference/expiry.
- Pending DOKU, MATCHED, MANUAL_REVIEW, dan beberapa terminal states memblokir Wise retry.
- Timeout handler mengunci payment lalu booking dan memeriksa ulang state.
- MATCHED payment tidak boleh membuat booking expired atau melepaskan hold/credit.
- MANUAL_REVIEW dapat membuat booking masuk expiry sesuai aturan yang ada, tetapi reserved itinerary credit tidak otomatis dilepas agar evidence tetap aman.

#### TASK 25.4.3.1 — Perbaikan Fixture Integration Test Wise

**Masalah:** fixture lama membuat dua PENDING payment untuk booking yang sama sehingga melanggar index TASK 25.4.1.

**Perbaikan:** fixture diubah menjadi satu Wise payment dan dua proses reconcile yang berlomba pada payment yang sama. Production code tidak berubah.

**Invariant:** perbaiki fixture agar sesuai constraint database; jangan menonaktifkan constraint untuk membuat test lama lulus.

### TASK 25.4.4 — Itinerary-Order DOKU Checkout Pre-Persist

**Tujuan:** menerapkan prinsip pre-persist pada pembelian produk itinerary digital, tetapi tetap memisahkannya dari booking.

**Perubahan utama yang dilaporkan:**

- `createItineraryOrderCheckoutFn` mendelegasikan ke `initiateItineraryDokuCheckoutCore` di `apps/web/src/server/itinerary-checkout.server.ts`.
- Tx1 membuat itinerary order `PENDING_PAYMENT` dan payment `PENDING`/`CREATING_SESSION` secara atomik sebelum network request DOKU.
- Order dibuat sebelum payment untuk memenuhi RLS `payments_traveler_own` WITH CHECK.
- Gateway reference: `DOKU-${paymentId}`.
- Idempotency key: `doku-itin:${paymentId}`.
- Migration `0008` menambahkan partial unique index satu blocking payment per itinerary order.
- Definitive failure menandai payment failed; order tetap `PENDING_PAYMENT` karena enum order tidak memiliki failed/cancelled status khusus.
- Ambiguous provider outcomes tetap disimpan sebagai pending untuk reconciliation.
- Webhook itinerary settlement membuat order PAID, menulis itinerary ledger, dan enqueue PDF job. Tidak menggunakan booking finalizer atau inventory hold.

**Catatan:** retry dari client setelah timeout dapat membuat order/payment pair baru karena input saat itu belum memiliki request-idempotency key. Jangan membuat dedupe berdasarkan product ID karena pelanggan dapat membeli produk yang sama lebih dari satu kali secara sah.

### TASK 25.4.4.1 — Itinerary Webhook State Guard

**Masalah:** webhook sebelumnya dapat menimpa order status tanpa memeriksa status order yang sedang tersimpan.

**Perubahan utama yang dilaporkan:**

- Hanya order `PENDING_PAYMENT` boleh berpindah menjadi `PAID`.
- Status `PAID`, `PDF_READY`, `PDF_FAILED`, dan `REFUNDED` tidak boleh diregresi.
- Jika DOKU SUCCESS terverifikasi tetapi order berada pada state lain, payment menjadi `MANUAL_REVIEW_ITINERARY_<ORDER_STATUS>`.
- Order status dipertahankan.
- MANUAL_REVIEW tidak menulis ledger dan tidak enqueue PDF job.
- Payment lock diperoleh sebelum itinerary order lock.
- Kegagalan tak terduga menyebabkan seluruh transaksi rollback.

### TASK 25.4.5 — Shared Itinerary-Order Payment Finalizer

**Tujuan:** memindahkan settlement itinerary digital ke domain package agar webhook dan worker menggunakan logika identik.

**File utama yang dilaporkan:**

- `packages/domain/src/payments/itinerary-order-payment-finalizer.ts`
- `packages/domain/src/payments/index.ts`
- `apps/web/src/server/doku-webhook.server.ts`

**Public function:**

```ts
finalizeItineraryOrderPaymentTx(
  tx: DrizzleTx,
  input: FinalizeItineraryOrderPaymentInput,
  deps: FinalizeItineraryOrderPaymentDeps,
): Promise<FinalizeItineraryOrderPaymentResult>
```

**Tanggung jawab finalizer:**

1. Mengunci payment dengan `FOR UPDATE`.
2. Memastikan payment merupakan itinerary-order payment, bukan booking payment.
3. Memvalidasi provider, reference, amount, dan status.
4. Mengunci `itinerary_orders` dengan `FOR UPDATE`.
5. Mengizinkan hanya `PENDING_PAYMENT → PAID`.
6. Mengirim order state lain ke MANUAL_REVIEW tanpa mengubah order state.
7. Menyimpan verified provider evidence.
8. Menulis balanced itinerary ledger.
9. Enqueue `itinerary.generate-pdf` melalui dependency injection.
10. Mengembalikan typed result.

**Ledger yang dilaporkan:** `CASH_DOKU_CLEARING` debit dan `ITINERARY_DIGITAL_REV` credit.

**Lock order:** `payments → itinerary_orders`.

**Pemisahan lifecycle:** jangan memakai `finalizeBookingPaymentTx` untuk itinerary order. Jangan memanggil inventory hold, booking credit, supplier confirmation, atau booking jobs dari itinerary finalizer.

### TASK 25.4.6 — Itinerary-Order Support di DOKU Reconciliation Worker

**Tujuan:** membuat DOKU worker memproses booking payment dan itinerary-order payment berdasarkan foreign key yang benar.

**Routing yang dilaporkan:**

| `bookingId` | `itineraryOrderId` | Aksi                                                                |
| ----------- | ------------------ | ------------------------------------------------------------------- |
| non-null    | null               | Booking reconciliation melalui `finalizeBookingPaymentTx`.          |
| null        | non-null           | Itinerary reconciliation melalui `finalizeItineraryOrderPaymentTx`. |
| null        | null               | Unsupported; skip.                                                  |
| non-null    | non-null           | Invalid association; log dan skip.                                  |

**Alur worker:**

1. Memilih payment DOKU PENDING.
2. Menerapkan grace period 120 detik untuk `CREATING_SESSION`.
3. Melakukan query status DOKU di luar DB transaction.
4. Membuka tenant transaction dengan `actorRole: 'worker'`.
5. Mengunci payment.
6. Memeriksa ulang provider, state, gateway reference, amount, currency, dan association.
7. Untuk itinerary payment, memanggil shared itinerary finalizer.
8. Memperlakukan MANUAL_REVIEW dan idempotent result sebagai hasil bisnis yang selesai, bukan error yang harus diulang secara membabi buta.
9. Membiarkan error DB/ledger/enqueue yang tak terduga melempar agar transaksi rollback.

**Testing yang dilaporkan:** worker unit tests dan real PostgreSQL/RLS integration tests mencakup worker-worker race, worker-webhook race, manual review, cross-tenant rejection, serta rollback saat job enqueue gagal.

### TASK 25.4.6.1 — Audit Provider Evidence Completeness

**Tujuan:** memastikan evidence dari DOKU status query tidak dibuat-buat atau dihilangkan.

**Hasil audit yang dilaporkan:**

- `TransactionStatusResult` status endpoint tidak menyediakan `dokuRequestId`.
- Status endpoint juga tidak menyediakan provider transaction timestamp `paidAt`.
- `actualReceivedIdr` berasal dari amount provider, bukan expected amount.
- `paymentChannel` opsional.
- `splitSettlementStatus` pada saat audit awal dianggap field yang selalu berisi enum.
- Gateway reference diambil dari payment row, digunakan untuk status lookup, dan divalidasi ulang di bawah lock.
- Jika request ID tidak disediakan provider, jangan membuatnya dari payment ID atau gateway reference.
- Jika paidAt tidak disediakan provider, gunakan payment.paidAt yang sudah ada, lalu injected `now` sesuai aturan finalizer.

### TASK 25.4.6.2 — DOKU Currency dan Split-Settlement Normalization

**Masalah 1: currency hilang dianggap IDR.** Tidak ditemukan kontrak DOKU di repository yang menjamin status response selalu mengirim IDR ketika field currency tidak tersedia.

**Perubahan yang dilaporkan:**

- Adapter mempertahankan currency `undefined` saat field hilang atau kosong.
- Worker tidak lagi memakai `statusResult.currency ?? 'IDR'`.
- SUCCESS dengan currency kosong/tidak diketahui tidak mencapai finalizer.
- Payment tetap PENDING agar dapat diperiksa kembali; tidak dianggap definitive failure.
- Explicit non-IDR tetap diperlakukan sebagai mismatch.

**Masalah 2: metadata split settlement yang tidak ada disintesis menjadi `NOT_APPLICABLE`.** Hal itu bisa menghapus evidence sebelumnya.

**Perubahan yang dilaporkan:**

- `TransactionStatusResult.splitSettlementStatus` dijadikan optional.
- Parser mengembalikan `undefined` bila field omitted, null, non-object, kosong, malformed, atau tidak dikenal.
- Nilai eksplisit `APPLIED`, `NOT_APPLICABLE`, `RECONCILED`, dan `FALLBACK_DEFAULT_ACCOUNT` tetap dipetakan.
- Worker menggunakan nilai provider bila tersedia; jika tidak, mempertahankan value payment yang sudah tersimpan.

**Invariant:** “provider tidak memberikan data” tidak sama dengan “provider menyatakan NOT_APPLICABLE”.

### TASK 25.4.6.3 — Direct DOKU Status Adapter Contract Tests

**Tujuan:** menguji raw DOKU response hingga normalized result secara langsung, bukan hanya mock hasil adapter di worker.

**File test baru yang dilaporkan:** `apps/web/src/server/doku-status-adapter.test.ts`.

**Cakupan yang dilaporkan:**

- Currency IDR, variasi huruf/spasi, non-IDR, omitted, null, blank, dan non-string.
- Split settlement explicit status, fallback flag, omitted, null, non-object, malformed nested payload, dan unknown status.
- Signed GET path dan header `Client-Id`, `Request-Id`, `Request-Timestamp`, `Signature`.
- Payment status normalization.
- `amountIdr` parsing menjadi bigint.
- Optional channel normalization.
- Non-OK HTTP, invalid JSON, dan empty object response.

**Hasil yang dilaporkan:** tidak ditemukan production defect tambahan pada adapter. Test baru menambah contract coverage tanpa mengubah adapter production.

---

## 6. Invariant yang Tidak Boleh Dilanggar AI Agent

Bagian ini wajib dibaca sebelum mengubah booking, payment, inventory, ledger, webhook, atau worker.

### 6.1 Booking payment berbeda dari itinerary-order payment

| Aspek                            | Booking payment                       | Itinerary-order payment                                                             |
| -------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------- |
| Foreign key                      | `bookingId` terisi                    | `itineraryOrderId` terisi                                                           |
| Booking state sebelum settlement | `AWAITING_PAYMENT`                    | Tidak digunakan                                                                     |
| Order state sebelum settlement   | Tidak digunakan                       | `PENDING_PAYMENT`                                                                   |
| Shared finalizer                 | `finalizeBookingPaymentTx`            | `finalizeItineraryOrderPaymentTx`                                                   |
| Inventory hold                   | Wajib di-commit sesuai aturan booking | Tidak ada                                                                           |
| Booking credits                  | Bisa terlibat sesuai aturan booking   | Jangan disentuh oleh itinerary settlement                                           |
| PDF/job utama                    | Voucher/booking jobs                  | `itinerary.generate-pdf`                                                            |
| Ledger                           | Booking/provider ledger accounts      | `CASH_DOKU_CLEARING` → `ITINERARY_DIGITAL_REV` menurut implementasi yang dilaporkan |

**Jangan pernah menyatukan kedua lifecycle ini hanya untuk mengurangi jumlah fungsi.**

### 6.2 Lock order

Lock order yang dilaporkan dan harus dipertahankan:

- Payment settlement booking: payment → booking → inventory hold → schedules → itinerary order bila alur credit memang membutuhkannya.
- Itinerary-order settlement: `payments → itinerary_orders`.
- Jangan mengunci booking/order terlebih dahulu lalu mencoba mengunci payment jika alur lain menggunakan urutan sebaliknya.
- Urutkan lock pada banyak schedule berdasarkan ID secara konsisten jika memang diperlukan.

Locking harus terjadi di dalam transaksi. Status harus dibaca ulang setelah lock diperoleh.

### 6.3 Transaction boundary

- Provider HTTP call dilakukan **di luar** database transaction.
- Setelah provider merespons, buka transaksi tenant-scoped.
- Lock payment row.
- Revalidate provider, status, reference, association, currency, dan amount.
- Jalankan finalizer dalam transaksi yang sama.
- Ledger, payment status, order/booking status, audit, dan enqueue job harus atomik jika kontrak flow mensyaratkannya.
- Unexpected error harus menyebabkan rollback.
- Jangan menangkap error lalu mengembalikan success palsu.

### 6.4 RLS dan database roles

- `app_runtime` digunakan untuk operasi runtime sesuai konfigurasi.
- `app_migrator` digunakan untuk migration sesuai konfigurasi.
- `actorRole: 'worker'` digunakan pada worker transaction yang membutuhkan akses worker.
- RLS harus diuji dalam role runtime non-superuser.
- FORCE ROW LEVEL SECURITY tidak boleh dilemahkan untuk membuat integration test lewat.
- Fungsi `SECURITY DEFINER` hanya boleh dipakai ketika ada alasan yang jelas, permukaan datanya minimal, owner/privilege tepat, dan PUBLIC access dicabut.

### 6.5 Payment states dan late success

- `REJECTED + FAILED` dapat dianggap definitive failure hanya pada provider/flow yang secara eksplisit menetapkan aturan tersebut.
- `REJECTED + EXPIRED` tidak sama dengan `REJECTED + FAILED` karena provider dapat melaporkan late SUCCESS.
- Wise passive bank reference dapat tetap menerima uang meski attempt sudah ditandai gagal; jangan menerapkan aturan DOKU secara otomatis ke Wise.
- Jangan menghapus partial unique index agar retry lebih mudah.
- Late SUCCESS yang tidak lagi boleh mengaktifkan booking harus disimpan sebagai MANUAL_REVIEW dengan provider evidence yang valid.

### 6.6 Provider evidence

- Expected amount bukan bukti bahwa provider benar-benar menerima amount tersebut.
- Currency yang hilang bukan otomatis IDR.
- Amount yang hilang bukan otomatis expected amount.
- Provider tidak mengirim optional metadata bukan berarti provider secara eksplisit mengirim status `NOT_APPLICABLE`.
- Jangan membuat request ID dari payment ID/gateway reference.
- Jangan mengubah foreign currency menjadi IDR atau menulisnya ke kolom IDR.
- Jangan mengganti gateway reference asli setelah payment attempt dibuat.

### 6.7 Idempotency

- Setiap webhook/worker dapat dijalankan lebih dari sekali.
- Payment row lock dan current state menjadi dasar untuk mencegah double settlement.
- Double ledger, double PDF job, double voucher, atau double inventory commitment tidak boleh terjadi.
- Idempotent response harus dibedakan dari transaksi settlement pertama.
- Jangan melakukan side effect di luar transaksi jika seharusnya atomik.

---

## 7. Batasan yang Masih Dilaporkan

Hal-hal berikut tidak boleh disebut selesai tanpa bukti baru.

1. **DOKU late-success recovery untuk payment terminal EXPIRED:** worker saat ini dilaporkan hanya memilih payment dengan `paymentReconciliationStatus = 'PENDING'`. Payment yang sudah `REJECTED/EXPIRED` tidak dipoll ulang untuk late SUCCESS recovery. Ini merupakan keterbatasan yang diketahui, bukan fitur yang boleh dianggap sudah tersedia.
2. **Wise production mutation feed:** `WiseAnchorIngestor.pollIncomingIdrMutations` dilaporkan mengembalikan `[]` sampai VQ-01b tervalidasi/diaktifkan. Worker no-op dalam kondisi ini. Jangan mengklaim Wise auto-reconciliation produksi telah berjalan.
3. **Itinerary checkout request idempotency:** `createItineraryOrderCheckoutFn` saat laporan 25.4.4 belum memakai request-idempotency key dari client. Retry dapat menghasilkan order/payment pair baru. Jangan dedupe berdasarkan product ID.
4. **DOKU duplicate invoice recovery:** pada kondisi duplicate invoice 409 tanpa URL atau status endpoint yang dapat memulihkan URL, payment tetap pending untuk reconciliation; jangan menandai failed hanya karena URL belum tersedia.
5. **Currency DOKU status tidak diketahui:** status SUCCESS tanpa currency yang dapat diverifikasi tidak diteruskan ke finalizer dan payment dipertahankan pending sesuai kebijakan yang dilaporkan.
6. **Database integration test contention:** beberapa test menggunakan test database bersama. Test database-dependent harus dijalankan sequential (`--no-file-parallelism`) bila parallel workers menyebabkan row saling berebut query `LIMIT 50`.
7. **TASK 21–24:** deskripsi per task belum tersedia di sumber riwayat yang diperiksa saat dokumen disusun.
8. **Currency DOKU webhook fallback:** berbeda dari status worker (`/orders/v1/status`), `verifyDokuWebhook` (`packages/integrations/src/doku/webhook.ts`) dan `handleDokuWebhookPost` (`apps/web/src/server/doku-webhook.server.ts`) masih melakukan fallback ke `'IDR'` bila `order.currency` di-omit dari payload webhook (sampai kontrak webhook DOKU dikonfirmasi pada VQ-01).

---

## 8. Panduan Kerja untuk AI Coding Agent Berbiaya Rendah

Gunakan urutan yang sama untuk setiap task. Jangan mengerjakan banyak task sekaligus.

### Langkah 1 — Pahami ruang lingkup

Baca prompt task sampai selesai. Tulis ulang dalam 3 poin internal:

- Apa hasil yang harus dicapai?
- File/fungsi mana yang boleh diubah?
- Apa yang secara eksplisit dilarang?

Jika prompt meminta satu task, jangan mulai task berikutnya.

### Langkah 2 — Periksa repository sebelum menyentuh file

Jalankan dari root repository:

```bash
git branch --show-current
git rev-parse HEAD
git status --short
git diff --stat
git diff --cached --stat
```

Catat modified, staged, dan untracked files.

**Jangan pernah menjalankan tanpa izin:**

```bash
git reset --hard
git clean -fd
git checkout -- .
git restore .
git stash
```

Perintah tersebut dapat menghilangkan pekerjaan pengguna. Jangan menghapus atau menimpa file yang sudah berubah sebelum task dimulai.

### Langkah 3 — Baca instruksi dan skill lokal

1. Baca root `AGENTS.md`.
2. Baca `AGENTS.md` pada package yang akan diubah.
3. Jalankan perintah Intent skill yang ditentukan AGENTS jika tersedia:

```bash
bunx --no-install --package @tanstack/intent intent list
```

4. Jika skill yang cocok tersedia, load skill tersebut menggunakan perintah yang ditampilkan Intent.
5. Jangan mengunduh/mengganti skill secara diam-diam jika dependency Intent tidak tersedia. Laporkan kondisi tersebut.

### Langkah 4 — Telusuri implementasi yang sebenarnya

Sebelum mengubah kode:

- Cari function definition.
- Cari seluruh call site.
- Baca tipe input dan output.
- Baca schema dan migration yang relevan.
- Baca test yang sudah ada.
- Periksa lock order, transaksi, RLS, dan side effects.
- Jangan mengambil keputusan dari nama file saja.

### Langkah 5 — Buat perubahan minimum

- Ubah file sesedikit mungkin.
- Ikuti pola yang sudah digunakan repository.
- Jangan membuat abstraction/framework baru untuk perubahan kecil.
- Jangan memakai `any`, `@ts-ignore`, atau assertion luas untuk menghindari masalah tipe.
- Jangan memperluas scope karena melihat kode lain yang bisa dirapikan.
- Jangan mengganti behavior lama yang tidak terkait task.

### Langkah 6 — Test secara bertahap

Urutan umum:

1. Test baru yang spesifik.
2. Test pada modul yang diubah.
3. Test integrasi database/RLS terkait.
4. Test regression pada consumer utama.
5. `bun run typecheck`.
6. `git diff --check`.
7. Review seluruh diff.

Untuk integration tests yang memakai database bersama, jalankan secara sequential jika dibutuhkan:

```bash
bunx vitest run --no-file-parallelism <test-files>
```

Jangan menyatakan PostgreSQL/RLS test lulus apabila yang dijalankan hanya mock test.

### Langkah 7 — Periksa hasil sebelum berhenti

Konfirmasi:

- Tidak ada perubahan di luar scope.
- Tidak ada perubahan lokal lama yang hilang.
- Tidak ada migration yang dibuat kecuali task memang mengizinkan.
- Test failures dijelaskan, tidak disembunyikan.
- Tidak ada secret di output.
- Tidak ada stage/commit/push/deploy.

### Langkah 8 — Buat laporan yang dapat diaudit

Setiap laporan harus menyebutkan:

1. Branch dan HEAD.
2. Initial working-tree status.
3. File yang ditambahkan/diubah/dihapus.
4. Ringkasan perubahan per file.
5. Invariant yang dipertahankan.
6. Test command dan hasil angka yang tepat.
7. Apakah test menggunakan mock atau real PostgreSQL.
8. Typecheck dan diff-check.
9. Limitasi yang belum terselesaikan.
10. Konfirmasi tidak ada stage/commit/push/deploy jika memang tidak dilakukan.

Jangan mengklaim hasil yang tidak dijalankan.

---

## 9. Template Prompt untuk Task Baru

AI yang membuat prompt task berikutnya harus menjaga format berikut. Ganti bagian dalam kurung siku dengan informasi task yang sebenarnya.

```text
TASK [NUMBER] — [ONE PRECISE OBJECTIVE]

OBJECTIVE
[Describe one measurable outcome.]

PREFLIGHT
1. Confirm repository, branch, HEAD, and working-tree status.
2. Preserve every existing modified, staged, and untracked file.
3. Read AGENTS.md and relevant package instructions.
4. Inspect actual implementation, schemas, callers, and tests.
5. Identify lock order, transaction boundary, RLS role, and side effects.

ALLOWED SCOPE
- [Explicit allowed files/functions.]

DO NOT CHANGE
- [Explicit prohibited files, schemas, flows, and behaviors.]

REQUIRED BEHAVIOR
1. [Invariant 1.]
2. [Invariant 2.]
3. [Failure behavior.]
4. [Idempotency/concurrency behavior.]

TESTS
- [Focused unit tests.]
- [Real PostgreSQL/RLS tests if applicable.]
- [Regression tests.]
- bun run typecheck
- git diff --check

STOP CONDITIONS
- Stop if the current implementation differs materially from assumptions.
- Stop if a required change crosses the prohibited boundary.
- Do not invent missing business rules.
- Do not weaken tests, RLS, constraints, or unique indexes.

FINAL REPORT
- Branch and HEAD.
- Initial/final working tree.
- Files changed.
- Behavior changes.
- Invariants verified.
- Test commands and exact results.
- Remaining limitations.
- Confirm no stage/commit/push/deploy unless explicitly authorized.

STOP after this task. Do not begin another task.
```

---

## 10. Checklist Sebelum AI Boleh Menganggap Task Selesai

```text
[ ] Saya membaca prompt task dan memahami satu hasil yang diminta.
[ ] Saya memeriksa branch dan HEAD aktual.
[ ] Saya mencatat seluruh working-tree changes sebelum mengedit.
[ ] Saya membaca AGENTS.md dan instruksi package terkait.
[ ] Saya membaca function, caller, schema, migration, dan tests terkait.
[ ] Saya tidak mengubah file di luar scope.
[ ] Saya tidak menghilangkan perubahan pengguna.
[ ] Saya tidak melemahkan RLS, constraint, unique index, atau assertion test.
[ ] Saya menjaga transaction boundary dan lock order.
[ ] Saya menguji idempotency dan concurrency bila relevan.
[ ] Saya membedakan mock test dan real PostgreSQL/RLS test.
[ ] Saya menjalankan typecheck dan git diff --check.
[ ] Saya meninjau seluruh diff.
[ ] Saya melaporkan limitasi dan test yang gagal secara jujur.
[ ] Saya tidak melakukan stage, commit, push, atau deploy tanpa izin.
[ ] Saya berhenti setelah task yang diminta selesai.
```

---

## 11. File Sumber yang Harus Dibaca Agent

Dokumen ini bukan pengganti file teknis sumber. Untuk task terkait, baca file berikut dari repository aktif:

| Sumber                                              | Kapan harus dibaca                                                                                 |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                                         | Sebelum setiap task.                                                                               |
| `README.md`                                         | Saat memeriksa scripts, setup, runtime, package map, dan quality gates.                            |
| `docs/designs/encounter-sumatra-mvp-marketplace.md` | Saat memeriksa business rules, PRD, architecture, payment, booking, inventory, AI, RLS, dan scope. |
| `packages/db/src/schema/`                           | Saat mengubah database fields, relations, enums, atau RLS-sensitive query.                         |
| `packages/db/drizzle/`                              | Saat memeriksa migration history dan database constraints.                                         |
| `packages/domain/src/payments/`                     | Saat mengubah payment settlement.                                                                  |
| `packages/domain/src/inventory/`                    | Saat mengubah inventory holds/capacity.                                                            |
| `packages/integrations/src/doku/`                   | Saat mengubah DOKU request/response adapters.                                                      |
| `apps/web/src/server/`                              | Saat mengubah web server functions, checkout, webhook, atau reconciliation adapters.               |
| `apps/worker/src/jobs/`                             | Saat mengubah scheduled/background jobs.                                                           |
| Test files pada package terkait                     | Sebelum dan sesudah setiap perubahan.                                                              |

---

## 12. Status Ringkas Riwayat yang Terdokumentasi

| Rentang              | Status dokumentasi                   | Catatan                                                                                                                                                                                         |
| -------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK 1–20            | **PRD implementation plan tersedia** | Dijelaskan satu per satu di Bagian 3. README menyatakan fase terkait telah terimplementasi pada baseline proyek, tetapi tidak ada satu laporan percakapan per butir dalam sumber yang tersedia. |
| TASK 21–24           | **DOCUMENTATION GAP**                | Detail per task belum tersedia. Jangan mengarang. Pertahankan semua working-tree changes lama.                                                                                                  |
| TASK 25.1–25.3.2     | **REPORTED COMPLETE**                | Inventory hold commit, shared booking finalizer, DOKU/Wise reconciliation, late-success handling.                                                                                               |
| TASK 25.4.1–25.4.3.1 | **REPORTED COMPLETE**                | Payment uniqueness, DOKU pre-persist checkout, Wise initiation/timeout, test fixture repair.                                                                                                    |
| TASK 25.4.4–25.4.5   | **REPORTED COMPLETE**                | Itinerary checkout pre-persist, webhook state guard, shared itinerary-order finalizer.                                                                                                          |
| TASK 25.4.6–25.4.6.3 | **REPORTED COMPLETE**                | Worker itinerary reconciliation, provider evidence audit, currency/split normalization, direct adapter contract tests.                                                                          |

### Baseline terakhir yang diverifikasi

- Branch aktif: `main` (commit `736b64b8d7be63768c83de9af9f961c62e40701d` di atas `71cbf0c96a7030800633523d8d765b59583eb508`).
- Working tree lokal pasca-review: perubahan `@tanstack/intent` (`package.json`, `bun.lock`), dokumen handover ini, serta perbaikan guard `actualReceivedIdr` non-IDR pada `apps/worker/src/jobs/doku-reconcile.ts` dan `apps/worker/src/jobs/wise-reconcile.ts` beserta test-nya (`doku-reconcile.worker.test.ts`, `wise-reconcile.worker.test.ts`).
- Hasil verifikasi terakhir (2 Desember 2026):
  - `bun run typecheck`: 7/7 packages lulus.
  - `@encounter/domain`: 7/7 file test (44/44 test) lulus.
  - `@encounter/web` (`bunx vitest run --no-file-parallelism`): 28/28 file test (308/308 test, termasuk 8 suite integrasi PostgreSQL/FORCE RLS) lulus.
  - `git diff --check`: lulus.

**Jangan menganggap angka atau HEAD ini sebagai keadaan terkini. Selalu jalankan preflight Git pada repository aktif.**

---

## 13. Instruksi Penutup untuk AI Agent

Kamu sedang bekerja pada marketplace yang memproses uang, inventory, identitas pengguna, dan data lintas tenant. Kesalahan kecil pada payment state, lock order, RLS, atau idempotency dapat menyebabkan double charge, double booking, settlement yang salah, atau kebocoran data.

Karena itu:

1. Baca sebelum mengubah.
2. Buktikan sebelum menyimpulkan.
3. Ubah sesedikit mungkin.
4. Gunakan shared domain logic yang sudah tersedia.
5. Jangan mencampur booking dengan itinerary-order lifecycle.
6. Jangan mengarang provider evidence.
7. Jangan melemahkan database security.
8. Uji race condition dan rollback bila menyentuh transaksi.
9. Pertahankan seluruh perubahan lokal pengguna.
10. Selesaikan hanya task yang diminta, lalu berhenti.

Jika informasi tidak tersedia, tulis **“belum dapat diverifikasi”**. Jangan menebak.
