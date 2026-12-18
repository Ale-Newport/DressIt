-- Inactive never means "licensed for archival display". Only explicit grants can expose it.
alter table catalog_products
  add column reference text,
  add column season text,
  add column collection text,
  add column composition text,
  add column identity_key text,
  add column archive_until timestamptz,
  add column retired_at timestamptz,
  add column content_hash text,
  add column search_document tsvector generated always as (
    to_tsvector('spanish', immutable_unaccent(coalesce(title,'') || ' ' || coalesce(brand,'') || ' ' ||
      coalesce(color_name,'') || ' ' || coalesce(subcategory,'') || ' ' || coalesce(description,'') || ' ' ||
      coalesce(reference,'') || ' ' || external_id || ' ' || coalesce(season,'') || ' ' ||
      coalesce(collection,'') || ' ' || coalesce(composition,'')))
  ) stored;
create index catalog_document_idx on catalog_products using gin(search_document);
create index catalog_title_trgm_idx on catalog_products using gin(title gin_trgm_ops);
create index catalog_brand_trgm_idx on catalog_products using gin(brand gin_trgm_ops);
create index catalog_reference_idx on catalog_products(lower(reference));
create index catalog_identity_idx on catalog_products(identity_key) where identity_key is not null;
create index catalog_integration_idx on catalog_products(integration_id, is_active, last_seen_at);
alter table product_variants add column available boolean;
create index catalog_sku_idx on product_variants(lower(sku));
alter table product_embeddings add column image_sha256 text;
create index catalog_sha_idx on product_embeddings(image_sha256);
