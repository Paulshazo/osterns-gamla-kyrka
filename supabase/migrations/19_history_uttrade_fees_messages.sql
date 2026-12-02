-- Payment messaging log, utträde, and adjustable fee reasons.
-- Idempotent.

ALTER TABLE public.familjer
    ADD COLUMN IF NOT EXISTS uttrad_datum DATE,
    ADD COLUMN IF NOT EXISTS uttrad_orsak TEXT,
    ADD COLUMN IF NOT EXISTS make_avgift_orsak TEXT,
    ADD COLUMN IF NOT EXISTS hustru_avgift_orsak TEXT;

ALTER TABLE public.barn
    ADD COLUMN IF NOT EXISTS avgift_orsak TEXT;

CREATE TABLE IF NOT EXISTS public.message_sends (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id UUID REFERENCES public.organisations(id) ON DELETE CASCADE,
    family_id       UUID REFERENCES public.familjer(id) ON DELETE SET NULL,
    betalning_id    UUID REFERENCES public.betalningar(id) ON DELETE SET NULL,
    channel         TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
    kind            TEXT NOT NULL CHECK (kind IN ('receipt', 'reminder', 'birthday', 'jubilee', 'mailing')),
    recipient       TEXT,
    subject         TEXT,
    body_preview    TEXT,
    sent_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS message_sends_org_idx ON public.message_sends(organisation_id);
CREATE INDEX IF NOT EXISTS message_sends_family_idx ON public.message_sends(family_id);
CREATE INDEX IF NOT EXISTS message_sends_sent_at_idx ON public.message_sends(sent_at DESC);

ALTER TABLE public.message_sends ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Org members read message sends" ON public.message_sends;
CREATE POLICY "Org members read message sends"
    ON public.message_sends FOR SELECT TO authenticated
    USING (
        public.is_platform_staff()
        OR organisation_id IN (
            SELECT organisation_id FROM public.organisation_members
            WHERE user_id = auth.uid() AND COALESCE(is_active, true) = true
        )
    );

DROP POLICY IF EXISTS "Org admins insert message sends" ON public.message_sends;
CREATE POLICY "Org admins insert message sends"
    ON public.message_sends FOR INSERT TO authenticated
    WITH CHECK (
        public.is_platform_staff()
        OR organisation_id IN (
            SELECT organisation_id FROM public.organisation_members
            WHERE user_id = auth.uid() AND COALESCE(is_active, true) = true
        )
    );

-- Keep family RPCs in sync with new columns.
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
        uttrad_orsak         = NULLIF(family_data->>'uttrad_orsak', '')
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
