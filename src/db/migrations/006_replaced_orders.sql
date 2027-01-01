-- A new order for a plain setting takes the place of the one that waits for the same setting. The old one stays, marked as replaced.
alter table game.orders drop constraint orders_status_check;
alter table game.orders add constraint orders_status_check check (status in ('queued', 'applied', 'rejected', 'cancelled', 'replaced'));
alter table game.orders
  add column replace_key text,            -- names the setting; null for an order that does something
  add column replaced_by bigint,          -- the order that took its place
  add column created json,                -- the ids of what it made when it was carried out, so that orders given before can refer to it
  add check ((status = 'replaced') = (replaced_by is not null));
create index orders_replaceable on game.orders (world_id, company_id, replace_key) where status = 'queued' and replace_key is not null;
