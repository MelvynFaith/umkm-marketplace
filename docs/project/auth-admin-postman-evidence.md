# Bukti pengujian Postman Auth/Admin

Waktu UTC: 2026-11-02T09:51:03.494Z. Branch sumber: codex/auth-admin-postman.

Newman mengirim HTTP ke Gateway dan Auth asli dengan database PGlite sementara. Token fixture ditandatangani key lokal sementara. Tidak memakai Neon atau secret production. Rate limiter diganti keputusan allow; bukan pengujian rate limit.

Hasil: **PASS**; 29/29 request, 110 assertion, 0 kegagalan.

SHA-256 koleksi (JSON ternormalisasi): `65805502e4a67a75c019ec19ae369debe95d0869f35733f2620f565b738df32a`. Guard opt-out: PASS, request POST diblokir sebelum HTTP saat izin mutasi NO.

**Login Google asli: NOT RUN. Mutasi admin online: NOT RUN.** Respons profil bukan bukti callback Google berhasil. Pengujian login dengan provider simulasi tersedia terpisah di tests/auth.test.ts.

| Request | HTTP aktual | Assertion |
|---|---|---|
| 01 Anonymous profile denied | 401 | PASS |
| 02 Invalid token denied | 401 | PASS |
| 03 Buyer profile | 200 | PASS |
| 04 Admin profile | 200 | PASS |
| 05 Anonymous admin list denied | 401 | PASS |
| 06 Buyer admin list denied | 403 | PASS |
| 07 Admin pending list | 200 | PASS |
| 08 Submit dedicated application | 201 | PASS |
| 09 Duplicate submission denied | 409 | PASS |
| 10 Buyer approval denied | 403 | PASS |
| 11 Buyer rejection denied | 403 | PASS |
| 12 Buyer suspension denied | 403 | PASS |
| 13 Buyer reactivation denied | 403 | PASS |
| 14 Application remains pending after denied actions | 200 | PASS |
| 15 Admin rejects application | 200 | PASS |
| 16 Repeated rejection denied | 409 | PASS |
| 17 Rejection visible to applicant | 200 | PASS |
| 18 Rejected applicant remains buyer | 200 | PASS |
| 19 Reapply after rejection | 201 | PASS |
| 20 Admin approves application | 200 | PASS |
| 21 Repeated approval denied | 409 | PASS |
| 22 Profile reflects saved seller role | 200 | PASS |
| 23 Admin suspends test seller | 200 | PASS |
| 24 Suspended profile denied with existing JWT | 403 | PASS |
| 25 Suspended application access denied | 403 | PASS |
| 26 Admin reactivates same seller | 200 | PASS |
| 27 Repeated reactivation denied | 409 | PASS |
| 28 Reactivated profile accessible | 200 | PASS |
| 29 Approved application preserved | 200 | PASS |

## Bukti respons

### 01 Anonymous profile denied

`GET /auth/me` → HTTP 401; correlation ID: `f8fc13f1-358a-4b8a-8a0b-cfe1babb963e`.

```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Token tidak valid atau kedaluwarsa",
    "correlationId": "f8fc13f1-358a-4b8a-8a0b-cfe1babb963e"
  }
}
```

### 02 Invalid token denied

`GET /auth/me` → HTTP 401; correlation ID: `9e56eff2-8913-4768-9ecc-b14d8376e69b`.

```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Token tidak valid atau kedaluwarsa",
    "correlationId": "9e56eff2-8913-4768-9ecc-b14d8376e69b"
  }
}
```

### 03 Buyer profile

`GET /auth/me` → HTTP 200; correlation ID: `3d4b4a5a-a6a3-4d20-8358-c505800a8164`.

```json
{
  "id": "postman-buyer",
  "email": "postman-buyer@example.test",
  "displayName": "postman-buyer",
  "role": "buyer",
  "status": "ACTIVE"
}
```

### 04 Admin profile

`GET /auth/me` → HTTP 200; correlation ID: `5bbf7936-5647-404c-a1aa-b7044f7d45c6`.

```json
{
  "id": "postman-admin",
  "email": "postman-admin@example.test",
  "displayName": "postman-admin",
  "role": "admin",
  "status": "ACTIVE"
}
```

### 05 Anonymous admin list denied

`GET /admin/seller-applications` → HTTP 401; correlation ID: `37f0e8d0-0e8d-4b69-8ce5-5e72555f06ac`.

```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Token tidak valid atau kedaluwarsa",
    "correlationId": "37f0e8d0-0e8d-4b69-8ce5-5e72555f06ac"
  }
}
```

### 06 Buyer admin list denied

`GET /admin/seller-applications` → HTTP 403; correlation ID: `471888aa-a16c-4a96-8b35-cd74dc77bc7b`.

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Izin tidak sesuai",
    "correlationId": "471888aa-a16c-4a96-8b35-cd74dc77bc7b"
  }
}
```

### 07 Admin pending list

`GET /admin/seller-applications?status=PENDING&limit=50` → HTTP 200; correlation ID: `450a9ada-8fc3-47ed-832c-0587298967ac`.

```json
{
  "items": [],
  "nextCursor": null
}
```

### 08 Submit dedicated application

`POST /seller-applications` → HTTP 201; correlation ID: `0cbcfa61-0a1c-4756-aebf-bbc9556c94fe`.

```json
{
  "id": "5c98df4d-d38f-446d-8a8f-d80caecd5fc8",
  "userId": "postman-buyer",
  "shopName": "Postman Auth Admin Test",
  "shopDescription": "Dedicated test account; no real shop is created.",
  "status": "PENDING",
  "createdAt": "2026-11-02T09:51:07.334000Z",
  "reviewedAt": null,
  "reviewedBy": null,
  "reason": null
}
```

### 09 Duplicate submission denied

`POST /seller-applications` → HTTP 409; correlation ID: `c19f8510-0f0b-499b-86a8-8a1980588d9e`.

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Status sudah berubah atau operasi tidak diizinkan",
    "correlationId": "c19f8510-0f0b-499b-86a8-8a1980588d9e"
  }
}
```

### 10 Buyer approval denied

`POST /admin/seller-applications/5c98df4d-d38f-446d-8a8f-d80caecd5fc8/approve` → HTTP 403; correlation ID: `59a47404-6b6a-4df9-920e-67eda2e6d185`.

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Izin tidak sesuai",
    "correlationId": "59a47404-6b6a-4df9-920e-67eda2e6d185"
  }
}
```

### 11 Buyer rejection denied

`POST /admin/seller-applications/5c98df4d-d38f-446d-8a8f-d80caecd5fc8/reject` → HTTP 403; correlation ID: `df059a3d-d9fb-4603-89a1-421bd2ced4f6`.

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Izin tidak sesuai",
    "correlationId": "df059a3d-d9fb-4603-89a1-421bd2ced4f6"
  }
}
```

### 12 Buyer suspension denied

`POST /admin/users/postman-buyer/suspend` → HTTP 403; correlation ID: `65a942e7-e6b7-44dd-a366-a54b4baa7617`.

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Izin tidak sesuai",
    "correlationId": "65a942e7-e6b7-44dd-a366-a54b4baa7617"
  }
}
```

### 13 Buyer reactivation denied

`POST /admin/users/postman-buyer/reactivate` → HTTP 403; correlation ID: `80b303bd-74e0-4a4b-8444-6c11ae24ae27`.

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Izin tidak sesuai",
    "correlationId": "80b303bd-74e0-4a4b-8444-6c11ae24ae27"
  }
}
```

### 14 Application remains pending after denied actions

`GET /seller-applications/me` → HTTP 200; correlation ID: `613b9a50-ff5e-46b8-8475-1190414d5ee7`.

```json
{
  "id": "5c98df4d-d38f-446d-8a8f-d80caecd5fc8",
  "userId": "postman-buyer",
  "shopName": "Postman Auth Admin Test",
  "shopDescription": "Dedicated test account; no real shop is created.",
  "status": "PENDING",
  "createdAt": "2026-11-02T09:51:07.334000Z",
  "reviewedAt": null,
  "reviewedBy": null,
  "reason": null
}
```

### 15 Admin rejects application

`POST /admin/seller-applications/5c98df4d-d38f-446d-8a8f-d80caecd5fc8/reject` → HTTP 200; correlation ID: `e76fe3e2-c323-484f-8e4c-2bb511c789a0`.

```json
{
  "id": "5c98df4d-d38f-446d-8a8f-d80caecd5fc8",
  "userId": "postman-buyer",
  "shopName": "Postman Auth Admin Test",
  "shopDescription": "Dedicated test account; no real shop is created.",
  "status": "REJECTED",
  "createdAt": "2026-11-02T09:51:07.334000Z",
  "reviewedAt": "2026-11-02T09:51:07.979000Z",
  "reviewedBy": "postman-admin",
  "reason": "Please complete test shop details"
}
```

### 16 Repeated rejection denied

`POST /admin/seller-applications/5c98df4d-d38f-446d-8a8f-d80caecd5fc8/reject` → HTTP 409; correlation ID: `d4f6f88a-d115-4e33-9e28-4748223394ca`.

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Status sudah berubah atau operasi tidak diizinkan",
    "correlationId": "d4f6f88a-d115-4e33-9e28-4748223394ca"
  }
}
```

### 17 Rejection visible to applicant

`GET /seller-applications/me` → HTTP 200; correlation ID: `8c69e775-242a-4910-8e79-8c27991fac91`.

```json
{
  "id": "5c98df4d-d38f-446d-8a8f-d80caecd5fc8",
  "userId": "postman-buyer",
  "shopName": "Postman Auth Admin Test",
  "shopDescription": "Dedicated test account; no real shop is created.",
  "status": "REJECTED",
  "createdAt": "2026-11-02T09:51:07.334000Z",
  "reviewedAt": "2026-11-02T09:51:07.979000Z",
  "reviewedBy": "postman-admin",
  "reason": "Please complete test shop details"
}
```

### 18 Rejected applicant remains buyer

`GET /auth/me` → HTTP 200; correlation ID: `22d253e3-61e4-4298-bcce-186097f38d54`.

```json
{
  "id": "postman-buyer",
  "email": "postman-buyer@example.test",
  "displayName": "postman-buyer",
  "role": "buyer",
  "status": "ACTIVE"
}
```

### 19 Reapply after rejection

`POST /seller-applications` → HTTP 201; correlation ID: `f1043cd5-5673-4fde-817b-6c6f9d135939`.

```json
{
  "id": "69133008-e313-4646-8f58-1c8b8b3da822",
  "userId": "postman-buyer",
  "shopName": "Postman Auth Admin Revised",
  "shopDescription": "Revised dedicated test application",
  "status": "PENDING",
  "createdAt": "2026-11-02T09:51:08.352000Z",
  "reviewedAt": null,
  "reviewedBy": null,
  "reason": null
}
```

### 20 Admin approves application

`POST /admin/seller-applications/69133008-e313-4646-8f58-1c8b8b3da822/approve` → HTTP 200; correlation ID: `956eefd0-f359-44c8-8160-660f4600e705`.

```json
{
  "id": "69133008-e313-4646-8f58-1c8b8b3da822",
  "userId": "postman-buyer",
  "shopName": "Postman Auth Admin Revised",
  "shopDescription": "Revised dedicated test application",
  "status": "APPROVED",
  "createdAt": "2026-11-02T09:51:08.352000Z",
  "reviewedAt": "2026-11-02T09:51:08.448000Z",
  "reviewedBy": "postman-admin",
  "reason": null
}
```

### 21 Repeated approval denied

`POST /admin/seller-applications/69133008-e313-4646-8f58-1c8b8b3da822/approve` → HTTP 409; correlation ID: `76cf4a49-951d-495f-a4b1-f68a4d3d3f11`.

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Status sudah berubah atau operasi tidak diizinkan",
    "correlationId": "76cf4a49-951d-495f-a4b1-f68a4d3d3f11"
  }
}
```

### 22 Profile reflects saved seller role

`GET /auth/me` → HTTP 200; correlation ID: `62130ede-2195-42af-bdde-94afa0bad2ce`.

```json
{
  "id": "postman-buyer",
  "email": "postman-buyer@example.test",
  "displayName": "postman-buyer",
  "role": "seller",
  "status": "ACTIVE"
}
```

### 23 Admin suspends test seller

`POST /admin/users/postman-buyer/suspend` → HTTP 200; correlation ID: `c615b85e-019e-4fca-a977-9069f3cc034d`.

```json
{
  "id": "postman-buyer",
  "role": "seller",
  "status": "SUSPENDED"
}
```

### 24 Suspended profile denied with existing JWT

`GET /auth/me` → HTTP 403; correlation ID: `a1c42763-af83-437b-869d-07beed54d0db`.

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Akun atau izin tidak sesuai",
    "correlationId": "a1c42763-af83-437b-869d-07beed54d0db"
  }
}
```

### 25 Suspended application access denied

`GET /seller-applications/me` → HTTP 403; correlation ID: `335516de-9be3-4245-a7a2-5509ae85df06`.

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Akun atau izin tidak sesuai",
    "correlationId": "335516de-9be3-4245-a7a2-5509ae85df06"
  }
}
```

### 26 Admin reactivates same seller

`POST /admin/users/postman-buyer/reactivate` → HTTP 200; correlation ID: `94205188-fac4-461e-8ea2-c21d23591096`.

```json
{
  "id": "postman-buyer",
  "role": "seller",
  "status": "ACTIVE"
}
```

### 27 Repeated reactivation denied

`POST /admin/users/postman-buyer/reactivate` → HTTP 409; correlation ID: `b6396471-57cc-45a1-abca-e2b2103cfbdb`.

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Status sudah berubah atau operasi tidak diizinkan",
    "correlationId": "b6396471-57cc-45a1-abca-e2b2103cfbdb"
  }
}
```

### 28 Reactivated profile accessible

`GET /auth/me` → HTTP 200; correlation ID: `e5c5392c-3f96-47bc-ae73-aa6e9b32a037`.

```json
{
  "id": "postman-buyer",
  "email": "postman-buyer@example.test",
  "displayName": "postman-buyer",
  "role": "seller",
  "status": "ACTIVE"
}
```

### 29 Approved application preserved

`GET /seller-applications/me` → HTTP 200; correlation ID: `d1eeba81-26a0-4457-a31f-6c1e34a8f407`.

```json
{
  "id": "69133008-e313-4646-8f58-1c8b8b3da822",
  "userId": "postman-buyer",
  "shopName": "Postman Auth Admin Revised",
  "shopDescription": "Revised dedicated test application",
  "status": "APPROVED",
  "createdAt": "2026-11-02T09:51:08.352000Z",
  "reviewedAt": "2026-11-02T09:51:08.448000Z",
  "reviewedBy": "postman-admin",
  "reason": null
}
```

## Keadaan akhir fixture

```json
{
  "id": "postman-buyer",
  "role": "seller",
  "status": "ACTIVE"
}
```

Database sementara dibuang setelah proses. Ulangi dengan `npm run postman:auth-admin`. JSON bukti lengkap lokal: `.local/postman-auth-admin-last-run.json`.
