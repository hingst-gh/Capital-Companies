-- Which of a founder's companies an order was written for. A company keeps its id when it is closed, bought up or wound up and its founder starts
-- again, so the id alone does not say. `life` is how many companies the founder had closed before the one the order is for (`lifeOf` in `src/db/orders.ts`).
-- Null: an order of the system, or one from before this column.
alter table game.orders add column life integer;
-- Those that wait for the open week were most likely given for the company there is now.
update game.orders o set life = json_array_length(f.state->'founder'->'resets')
  from game.founders f, game.worlds w
  where o.status = 'queued' and o.source = 'player' and w.id = o.world_id and o.for_tick = w.tick + 1 and f.world_id = o.world_id and f.id = o.founder_id;
