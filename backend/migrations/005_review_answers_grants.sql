-- In production the API connects as manara_api, which may only read a new table
-- until it is granted more. Other setups use one role and need nothing.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'manara_api') THEN
        GRANT SELECT, INSERT, UPDATE ON review_answers TO manara_api;
    END IF;
END
$$;
