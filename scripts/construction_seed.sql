BEGIN;

DO $$
DECLARE
    inserted_count INTEGER;
BEGIN
    IF current_database() <> 'construction_index_db' THEN
        RAISE EXCEPTION
            'Генерация разрешена только в construction_index_db';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.construction_service_items
        WHERE title LIKE 'INDEX-TEST %'
    ) THEN
        RAISE EXCEPTION
            'Тестовые строительные проекты уже существуют';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.construction_service_items
        WHERE status = 'published'
          AND item_id IN (1, 2, 3, 4, 5)
    ) THEN
        RAISE EXCEPTION
            'Не найдены исходные строительные проекты';
    END IF;

    WITH construction_templates AS (
        SELECT
            title,
            description,
            image_url,
            video_url,
            creator_id,
            description_en,
            ROW_NUMBER() OVER (
                ORDER BY item_id
            ) AS template_number,
            COUNT(*) OVER () AS template_count
        FROM public.construction_service_items
        WHERE status = 'published'
          AND item_id IN (1, 2, 3, 4, 5)
    )

    INSERT INTO public.construction_service_items (
        title,
        description,
        price,
        area,
        image_url,
        video_url,
        status,
        created_at,
        formed_at,
        creator_id,
        description_en
    )
    SELECT
        'INDEX-TEST ' || g.number || ': ' || t.title,
        t.description,
        FLOOR(10000 + RANDOM() * 58001)::INTEGER,
        FLOOR(100 + RANDOM() * 79901)::INTEGER,
        t.image_url,
        t.video_url,
        'published',
        CURRENT_TIMESTAMP - RANDOM() * INTERVAL '365 days',
        CURRENT_TIMESTAMP,
        t.creator_id,
        t.description_en

    FROM generate_series(1, 100001) AS g(number)

    JOIN construction_templates t
        ON t.template_number =
            1 + (g.number - 1) % t.template_count;

    GET DIAGNOSTICS inserted_count = ROW_COUNT;

    IF inserted_count <> 100001 THEN
        RAISE EXCEPTION
            'Некорректное количество записей: %',
            inserted_count;
    END IF;

    RAISE NOTICE
        'Добавлено строительных проектов: %',
        inserted_count;
END $$;

COMMIT;

ANALYZE public.construction_service_items;