-- Reuse one vector for identical descriptions across seasons, sizes and retailers.
alter table catalog_products add column semantic_key text generated always as
 (md5(left(coalesce(brand,'') || ' ' || title || ' ' || coalesce(color_name,'') || ' ' || coalesce(composition,''),290))) stored;
create index catalog_semantic_idx on catalog_products(semantic_key);
create table catalog_semantics (
  key text primary key,
  model text not null,
  embedding vector(768) not null
);
create index catalog_semantics_hnsw on catalog_semantics using hnsw (embedding vector_cosine_ops);
grant select,insert,update,delete on catalog_semantics to dressit_app;
