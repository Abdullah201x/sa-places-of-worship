-- LIKE INCLUDING ALL assigns fresh names to copied indexes. Restore the
-- names used by init_db and remove only equivalent, loader-generated copies.
DO $$
DECLARE
    spec record;
    candidate record;
    kept boolean;
BEGIN
    FOR spec IN SELECT * FROM (VALUES
        ('regions', 'idx_regions_geom', 'gist (geom)'),
        ('places', 'idx_places_osm', 'btree (osm_type, osm_id)'),
        ('places', 'idx_places_poi_node_id', 'btree (poi_node_id)'),
        ('places', 'idx_places_geom', 'gist (geom)'),
        ('places', 'idx_places_name_norm_trgm', 'gin (name_norm gin_trgm_ops)'),
        ('places', 'idx_places_name_en_trgm', 'gin (name_en gin_trgm_ops)'),
        ('places', 'idx_places_region', 'btree (region_code)'),
        ('places', 'idx_places_religion', 'btree (religion)'),
        ('gaps', 'idx_gaps_geom', 'gist (geom)'),
        ('gaps', 'idx_gaps_region', 'btree (region_code)'),
        ('suggestions', 'idx_suggestions_wikidata', 'btree (wikidata_id)'),
        ('suggestions', 'idx_suggestions_geom', 'gist (geom)'),
        ('suggestions', 'idx_suggestions_name_norm_trgm', 'gin (name_norm gin_trgm_ops)'),
        ('suggestions', 'idx_suggestions_region', 'btree (region_code)'),
        ('issues', 'idx_issues_rule', 'btree (rule_id)'),
        ('issues', 'idx_issues_region', 'btree (region_code)'),
        ('issues', 'idx_issues_osm', 'btree (osm_type, osm_id)')
    ) AS definitions(tbl, canonical, definition)
    LOOP
        kept := false;
        FOR candidate IN
            SELECT c.relname
            FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
            WHERE i.indrelid = to_regclass(spec.tbl)
              AND i.indisvalid AND i.indisready AND NOT i.indisunique
              AND NOT i.indisexclusion AND NOT i.indisreplident AND NOT i.indisclustered
              AND (c.relname = spec.canonical OR c.relname ~ ('^' || spec.tbl || '_staging_.*_idx[0-9]*$'))
              AND pg_get_indexdef(i.indexrelid) = format(
                  'CREATE INDEX %I ON %I.%I USING %s',
                  c.relname, current_schema(), spec.tbl, spec.definition)
            ORDER BY (c.relname = spec.canonical) DESC, c.oid
        LOOP
            IF kept THEN
                EXECUTE format('DROP INDEX %I.%I', current_schema(), candidate.relname);
            ELSIF candidate.relname <> spec.canonical THEN
                EXECUTE format('ALTER INDEX %I.%I RENAME TO %I',
                               current_schema(), candidate.relname, spec.canonical);
            END IF;
            kept := true;
        END LOOP;
    END LOOP;
END $$;
