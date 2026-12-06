-- Least-privilege grants for the Catalog runtime role (NFR-SEC-06).
-- Production role is created as NOLOGIN first. The Cloudflare operator activates LOGIN
-- with a fresh secret during the coordinated CATALOG_DATABASE_URL cutover.
-- Apply as the database owner after the migrations, once the role exists:
--   GRANT CONNECT ON DATABASE <catalog database> TO umkm_catalog_runtime;
-- Derived from the SQL in services/catalog/src/store.ts. tests/catalog-runtime-role.test.ts runs every store
-- operation as this role, so a new query that needs more rights fails the test.
-- SELECT ... FOR UPDATE needs UPDATE on the locked table. Products are soft-deleted, so no table gets DELETE.
GRANT USAGE ON SCHEMA public TO umkm_catalog_runtime;
GRANT SELECT, INSERT, UPDATE ON catalog_shops, catalog_products, catalog_reservations, catalog_partner_keys TO umkm_catalog_runtime;
GRANT SELECT, INSERT ON catalog_reservation_items, catalog_product_images TO umkm_catalog_runtime;
