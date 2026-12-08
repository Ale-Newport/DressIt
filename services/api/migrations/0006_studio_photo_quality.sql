-- How the catalogue photos of a user's garments are made (Perfil → Fotos de catálogo): `standard`
-- (FLUX.2 klein, about a minute) or `max` (Qwen-Image-Edit-2511, 4-5 minutes, on servers that host it).
alter table user_preferences
  add column studio_photo_quality text not null default 'standard'
    check (studio_photo_quality in ('standard', 'max'));
