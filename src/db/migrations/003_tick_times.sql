-- While a week is being resolved, the one after it already takes orders, but its times are only set when that week is published: how long
-- before the end a week closes depends on how long the last one took.
alter table game.ticks alter column cutoff_at drop not null;
alter table game.ticks alter column resolves_at drop not null;
alter table game.ticks add constraint ticks_times check ((cutoff_at is null) = (resolves_at is null));
