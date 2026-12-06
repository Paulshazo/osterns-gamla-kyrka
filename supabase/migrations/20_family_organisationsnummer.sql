-- Optional organisation number on a family (the customer on the receipt).
-- Empty stays empty. Idempotent.

ALTER TABLE public.familjer
    ADD COLUMN IF NOT EXISTS organisationsnummer TEXT;

CREATE OR REPLACE FUNCTION public.add_family_with_children(
    family_data JSONB,
    children_data JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    new_family_id UUID;
    child_data JSONB;
    v_org_id UUID;
BEGIN
    v_org_id := NULLIF(family_data->>'organisation_id', '')::UUID;
    IF v_org_id IS NULL OR NOT public.can_edit_section(v_org_id, 'register') THEN
        RAISE EXCEPTION 'Inte behörig att redigera registret';
    END IF;

    INSERT INTO familjer (
        familje_namn, make_namn, make_personnummer, make_manads_avgift, make_avgift_orsak,
        hustru_namn, hustru_personnummer, hustru_manads_avgift, hustru_avgift_orsak,
        mobil_nummer, mail, adress, ort, post_kod, land,
        civilstand, registreringsdatum, uttrad_datum, uttrad_orsak,
        organisationsnummer,
        organisation_id
    ) VALUES (
        family_data->>'familje_namn',
        family_data->>'make_namn',
        NULLIF(family_data->>'make_personnummer', ''),
        COALESCE((family_data->>'make_manads_avgift')::INTEGER, 200),
        NULLIF(family_data->>'make_avgift_orsak', ''),
        family_data->>'hustru_namn',
        NULLIF(family_data->>'hustru_personnummer', ''),
        COALESCE((family_data->>'hustru_manads_avgift')::INTEGER, 200),
        NULLIF(family_data->>'hustru_avgift_orsak', ''),
        family_data->>'mobil_nummer',
        family_data->>'mail',
        family_data->>'adress',
        family_data->>'ort',
        family_data->>'post_kod',
        COALESCE(family_data->>'land', 'Sverige'),
        NULLIF(family_data->>'civilstand', ''),
        COALESCE((family_data->>'registreringsdatum')::DATE, CURRENT_DATE),
        NULLIF(family_data->>'uttrad_datum', '')::DATE,
        NULLIF(family_data->>'uttrad_orsak', ''),
        NULLIF(btrim(family_data->>'organisationsnummer'), ''),
        v_org_id
    ) RETURNING id INTO new_family_id;

    IF children_data IS NOT NULL AND jsonb_typeof(children_data) = 'array' THEN
        FOR child_data IN SELECT * FROM jsonb_array_elements(children_data)
        LOOP
            IF child_data->>'namn' IS NOT NULL AND child_data->>'namn' != '' THEN
                INSERT INTO barn (familj_id, ordning, namn, personnummer, manads_avgift, avgift_orsak, organisation_id)
                VALUES (
                    new_family_id,
                    COALESCE((child_data->>'ordning')::INTEGER, 1),
                    child_data->>'namn',
                    NULLIF(child_data->>'personnummer', ''),
                    COALESCE((child_data->>'manads_avgift')::INTEGER, 100),
                    NULLIF(child_data->>'avgift_orsak', ''),
                    v_org_id
                );
            END IF;
        END LOOP;
    END IF;

    RETURN new_family_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_family_with_children(
    p_family_id UUID,
    family_data JSONB,
    children_data JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    child_data JSONB;
    v_exists BOOLEAN;
    v_org_id UUID;
BEGIN
    SELECT EXISTS(SELECT 1 FROM familjer WHERE id = p_family_id) INTO v_exists;
    IF NOT v_exists THEN
        RAISE EXCEPTION 'Family with id % not found', p_family_id;
    END IF;

    SELECT organisation_id INTO v_org_id FROM familjer WHERE id = p_family_id;

    IF v_org_id IS NULL OR NOT public.can_edit_section(v_org_id, 'register') THEN
        RAISE EXCEPTION 'Inte behörig att redigera registret';
    END IF;

    UPDATE familjer SET
        familje_namn         = family_data->>'familje_namn',
        make_namn            = family_data->>'make_namn',
        make_personnummer    = NULLIF(family_data->>'make_personnummer', ''),
        make_manads_avgift   = COALESCE((family_data->>'make_manads_avgift')::INTEGER, 200),
        make_avgift_orsak    = NULLIF(family_data->>'make_avgift_orsak', ''),
        hustru_namn          = family_data->>'hustru_namn',
        hustru_personnummer  = NULLIF(family_data->>'hustru_personnummer', ''),
        hustru_manads_avgift = COALESCE((family_data->>'hustru_manads_avgift')::INTEGER, 200),
        hustru_avgift_orsak  = NULLIF(family_data->>'hustru_avgift_orsak', ''),
        mobil_nummer         = family_data->>'mobil_nummer',
        mail                 = family_data->>'mail',
        adress               = family_data->>'adress',
        ort                  = family_data->>'ort',
        post_kod             = family_data->>'post_kod',
        land                 = COALESCE(family_data->>'land', 'Sverige'),
        civilstand           = NULLIF(family_data->>'civilstand', ''),
        registreringsdatum   = COALESCE((family_data->>'registreringsdatum')::DATE, registreringsdatum),
        uttrad_datum         = NULLIF(family_data->>'uttrad_datum', '')::DATE,
        uttrad_orsak         = NULLIF(family_data->>'uttrad_orsak', ''),
        organisationsnummer  = NULLIF(btrim(family_data->>'organisationsnummer'), '')
    WHERE id = p_family_id;

    DELETE FROM barn WHERE familj_id = p_family_id;

    IF children_data IS NOT NULL AND jsonb_typeof(children_data) = 'array' THEN
        FOR child_data IN SELECT * FROM jsonb_array_elements(children_data)
        LOOP
            IF child_data->>'namn' IS NOT NULL AND child_data->>'namn' != '' THEN
                INSERT INTO barn (familj_id, ordning, namn, personnummer, manads_avgift, avgift_orsak, organisation_id)
                VALUES (
                    p_family_id,
                    COALESCE((child_data->>'ordning')::INTEGER, 1),
                    child_data->>'namn',
                    NULLIF(child_data->>'personnummer', ''),
                    COALESCE((child_data->>'manads_avgift')::INTEGER, 100),
                    NULLIF(child_data->>'avgift_orsak', ''),
                    v_org_id
                );
            END IF;
        END LOOP;
    END IF;
END;
$$;
