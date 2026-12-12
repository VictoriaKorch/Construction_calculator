BEGIN;

DO $$
BEGIN
    IF current_database() <> 'construction_index_db' THEN
        RAISE EXCEPTION
            'Создание индекса разрешено только в construction_index_db';
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS
    construction_items_published_price_id_idx

ON public.construction_service_items
    USING BTREE (price, item_id)

WHERE status = 'published';

COMMIT;

ANALYZE public.construction_service_items;