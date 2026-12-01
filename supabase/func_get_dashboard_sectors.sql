-- Requiere ejecutar primero mv_dashboard.sql (MV incidencias_diaria, incidencias_tipos_diaria, incidencias_subclas_diaria)
-- Incluye Serenazgo sin Fronteras y desgloses por comisaria de Patrullaje Integrado y Extraordinario; requiere DROP FUNCTION. Luego: NOTIFY pgrst, 'reload schema';
DROP FUNCTION IF EXISTS public.get_dashboard_sectors(date,date,text);
CREATE OR REPLACE FUNCTION public.get_dashboard_sectors(
  p_fecha_inicio DATE DEFAULT NULL,
  p_fecha_fin DATE DEFAULT NULL,
  p_turno_filter TEXT DEFAULT NULL
)
RETURNS TABLE (
  "id" TEXT,
  "nombre" TEXT,
  "sector_display" TEXT,
  "initials" TEXT,
  "incTotal" BIGINT,
  "incDelictivas" BIGINT,
  "tasaResp" NUMERIC,
  "comisarias" TEXT[],
  "franjas" JSONB,
  "franjasDelitos" JSONB,
  "tiposDelito" JSONB,
  "subclas" JSONB,
  "subclasFranjas" JSONB,
  "robosFrustrados" BIGINT,
  "operativosCount" BIGINT,
  "serenazgoSinFronteras" BIGINT,
  "operativosConjuntos" BIGINT,
  "operativosConjuntosFranjas" JSONB,
  "coordVecinales" BIGINT,
  "capturas" BIGINT,
  "patrullajeCount" BIGINT,
  "patrullajeIntegrado" BIGINT,
  "patrullajeExtraordinario" BIGINT,
  "patrullajeIntegradoComisarias" JSONB,
  "patrullajeExtraordinarioComisarias" JSONB,
  "coordinacionCapacitaciones" BIGINT,
  "capacitacionesDetalle" JSONB
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  WITH filt AS (
    SELECT
      d.sector,
      d.franja,
      d.inc_total,
      d.inc_delictivas,
      d.tasa_resp,
      d.n_tasa,
      d.comisarias,
      d.robos_frustrados,
      d.operativos,
      d.serenazgo_sin_fronteras,
      d.operativos_conjuntos,
      d.coord_vecinales,
      d.capturas,
      d.patrullaje,
      d.patrullaje_integrado,
      d.patrullaje_extraordinario,
      d.coordinacion_capacitaciones,
      d.cap_vecinos,
      d.cap_escolares,
      d.cap_vigilantes
    FROM public.incidencias_diaria d
    WHERE
      (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio) AND
      (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin) AND
      (p_turno_filter IS NULL OR p_turno_filter = '' OR d.franja = (
        CASE p_turno_filter
          WHEN 'manana' THEN '0612'
          WHEN 'tarde' THEN '1218'
          WHEN 'noche' THEN '1824'
          ELSE NULL
        END))
  ),
  fran AS (
    SELECT
      d.sector,
      SUM(d.inc_total) FILTER (WHERE d.franja = '0612') AS f0612,
      SUM(d.inc_total) FILTER (WHERE d.franja = '1218') AS f1218,
      SUM(d.inc_total) FILTER (WHERE d.franja = '1824') AS f1824
    FROM public.incidencias_diaria d
    WHERE
      (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio) AND
      (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin)
    GROUP BY d.sector
  ),
  franD AS (
    SELECT
      d.sector,
      SUM(d.cnt) FILTER (WHERE d.franja = '0612') AS d0612,
      SUM(d.cnt) FILTER (WHERE d.franja = '1218') AS d1218,
      SUM(d.cnt) FILTER (WHERE d.franja = '1824') AS d1824
    FROM public.incidencias_subclas_diaria d
    WHERE
      (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio) AND
      (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin)
    GROUP BY d.sector
  ),
  agg AS (
    SELECT
      d.sector,
      SUM(d.inc_total)::BIGINT AS inc_total,
      SUM(d.inc_delictivas)::BIGINT AS inc_delictivas,
      CASE WHEN SUM(d.n_tasa) = 0 THEN 0 ELSE SUM(d.tasa_resp * d.n_tasa) / SUM(d.n_tasa) END AS tasa_resp,
      SUM(d.inc_total) FILTER (WHERE d.franja = '0006') AS f0006,
      SUM(d.inc_total) FILTER (WHERE d.franja = '0612') AS f0612,
      SUM(d.inc_total) FILTER (WHERE d.franja = '1218') AS f1218,
      SUM(d.inc_total) FILTER (WHERE d.franja = '1824') AS f1824,
      SUM(d.robos_frustrados)::BIGINT AS robos_frustrados,
      SUM(d.operativos)::BIGINT AS operativos,
      SUM(d.serenazgo_sin_fronteras)::BIGINT AS serenazgo_sin_fronteras,
      SUM(d.operativos_conjuntos)::BIGINT AS operativos_conjuntos,
      SUM(d.coord_vecinales)::BIGINT AS coord_vecinales,
      SUM(d.capturas)::BIGINT AS capturas,
      SUM(d.patrullaje)::BIGINT AS patrullaje,
      SUM(d.patrullaje_integrado)::BIGINT AS patrullaje_integrado,
      SUM(d.patrullaje_extraordinario)::BIGINT AS patrullaje_extraordinario,
      SUM(d.coordinacion_capacitaciones)::BIGINT AS coordinacion_capacitaciones,
      SUM(d.cap_vecinos)::BIGINT AS cap_vecinos,
      SUM(d.cap_escolares)::BIGINT AS cap_escolares,
      SUM(d.cap_vigilantes)::BIGINT AS cap_vigilantes
    FROM filt d
    GROUP BY d.sector
  ),
  ocFran AS (
    SELECT
      d.sector,
      SUM(d.operativos_conjuntos) FILTER (WHERE d.franja = '0612') AS o0612,
      SUM(d.operativos_conjuntos) FILTER (WHERE d.franja = '1218') AS o1218,
      SUM(d.operativos_conjuntos) FILTER (WHERE d.franja = '1824') AS o1824
    FROM public.incidencias_diaria d
    WHERE
      (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio) AND
      (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin)
    GROUP BY d.sector
  ),
  patInt AS (
    SELECT
      d.sector,
      d.comisaria,
      SUM(d.cnt) AS cnt
    FROM public.incidencias_tipos_diaria d
    WHERE
      UPPER(BTRIM(d.tipo)) = 'PATRULLAJE INTEGRADO PNP'
      AND (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin)
      AND (p_turno_filter IS NULL OR p_turno_filter = '' OR d.franja = (
        CASE p_turno_filter
          WHEN 'manana' THEN '0612'
          WHEN 'tarde' THEN '1218'
          WHEN 'noche' THEN '1824'
          ELSE NULL
        END))
    GROUP BY d.sector, d.comisaria
  ),
  patIntCom AS (
    SELECT sector, JSONB_OBJECT_AGG(comisaria, cnt) AS comisarias
    FROM patInt
    GROUP BY sector
  ),
  patExtra AS (
    SELECT
      d.sector,
      d.comisaria,
      SUM(d.cnt) AS cnt
    FROM public.incidencias_tipos_diaria d
    WHERE
      (
        (
          UPPER(BTRIM(d.tipo)) = 'PATRULLAJE INDIVIDUALIZADO PNP'
          AND UPPER(BTRIM(d.subtipo)) = 'EXTRAORDINARIO'
        ) OR (
          LOWER(d.tipo) LIKE '%operativo%'
          AND UPPER(BTRIM(d.subtipo)) = 'CONJUNTO PNP (EXTRAORDINARIO)'
        )
      )
      AND (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin)
      AND (p_turno_filter IS NULL OR p_turno_filter = '' OR d.franja = (
        CASE p_turno_filter
          WHEN 'manana' THEN '0612'
          WHEN 'tarde' THEN '1218'
          WHEN 'noche' THEN '1824'
          ELSE NULL
        END))
    GROUP BY d.sector, d.comisaria
  ),
  patExtraCom AS (
    SELECT sector, JSONB_OBJECT_AGG(comisaria, cnt) AS comisarias
    FROM patExtra
    GROUP BY sector
  ),
  comis AS (
    SELECT
      d.sector,
      ARRAY_AGG(DISTINCT c ORDER BY c) FILTER (WHERE c IS NOT NULL AND c != '') AS comisarias
    FROM filt d, LATERAL UNNEST(d.comisarias) AS c
    GROUP BY d.sector
  ),
  t AS (
    SELECT
      d.sector,
      d.tipo,
      SUM(d.cnt) AS cnt
    FROM public.incidencias_subclas_diaria d
    WHERE
      (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio) AND
      (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin) AND
      (p_turno_filter IS NULL OR p_turno_filter = '' OR d.franja = (
        CASE p_turno_filter
          WHEN 'manana' THEN '0612'
          WHEN 'tarde' THEN '1218'
          WHEN 'noche' THEN '1824'
          ELSE NULL
        END))
    GROUP BY d.sector, d.tipo
  ),
  ranked AS (
    SELECT sector, tipo, cnt,
      ROW_NUMBER() OVER (PARTITION BY sector ORDER BY cnt DESC) AS rn
    FROM t
  ),
  top10 AS (
    SELECT sector,
      JSONB_OBJECT_AGG(tipo, cnt) AS tipos
    FROM ranked
    WHERE rn <= 10
    GROUP BY sector
  ),
  ts AS (
    SELECT
      d.sector,
      d.tipo,
      SUM(d.cnt) AS cnt
    FROM public.incidencias_subclas_diaria d
    WHERE
      (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio) AND
      (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin) AND
      (p_turno_filter IS NULL OR p_turno_filter = '' OR d.franja = (
        CASE p_turno_filter
          WHEN 'manana' THEN '0612'
          WHEN 'tarde' THEN '1218'
          WHEN 'noche' THEN '1824'
          ELSE NULL
        END))
    GROUP BY d.sector, d.tipo
  ),
  ranked_sub AS (
    SELECT ts.sector, ts.tipo, ts.cnt,
      ROW_NUMBER() OVER (PARTITION BY ts.sector ORDER BY ts.cnt DESC) AS rn
    FROM ts
  ),
  top10_sub AS (
    SELECT ranked_sub.sector,
      JSONB_OBJECT_AGG(ranked_sub.tipo, ranked_sub.cnt) AS subclas
    FROM ranked_sub
    WHERE ranked_sub.rn <= 10
    GROUP BY ranked_sub.sector
  ),
  tsf AS (
    SELECT
      d.sector,
      d.franja,
      d.tipo,
      SUM(d.cnt) AS cnt
    FROM public.incidencias_subclas_diaria d
    WHERE
      (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio) AND
      (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin)
    GROUP BY d.sector, d.franja, d.tipo
  ),
  tsf_agg AS (
    SELECT
      sector,
      JSONB_OBJECT_AGG(
        CASE franja WHEN '0612' THEN 'Mañana' WHEN '1218' THEN 'Tarde' ELSE 'Noche' END,
        tipos
      ) AS subclas_franjas
    FROM (
      SELECT
        t.sector,
        t.franja,
        JSONB_OBJECT_AGG(t.tipo, t.cnt) AS tipos
      FROM tsf t
      GROUP BY t.sector, t.franja
    ) x
    GROUP BY sector
  )
  SELECT
    ja.sector AS id,
    ja.nombre,
    'Sector ' || ja.sector AS sector_display,
    UPPER(SUBSTRING(ja.nombre FROM 1 FOR 1) || COALESCE(SUBSTRING(ja.nombre FROM POSITION(' ' IN ja.nombre) + 1 FOR 1), '')) AS initials,
    COALESCE(a.inc_total, 0) AS incTotal,
    COALESCE(a.inc_delictivas, 0) AS incDelictivas,
    COALESCE(a.tasa_resp, 0) AS tasaResp,
    COALESCE(c.comisarias, '{}'::TEXT[]) AS comisarias,
    JSONB_BUILD_ARRAY(
      JSONB_BUILD_OBJECT('l', 'Mañana', 'v', COALESCE(f.f0612, 0), 'c', '#27AE60'),
      JSONB_BUILD_OBJECT('l', 'Tarde', 'v', COALESCE(f.f1218, 0), 'c', '#F5A623'),
      JSONB_BUILD_OBJECT('l', 'Noche', 'v', COALESCE(f.f1824, 0), 'c', '#E03E3E')
    ) AS franjas,
    JSONB_BUILD_ARRAY(
      JSONB_BUILD_OBJECT('l', 'Mañana', 'v', COALESCE(fd.d0612, 0)),
      JSONB_BUILD_OBJECT('l', 'Tarde', 'v', COALESCE(fd.d1218, 0)),
      JSONB_BUILD_OBJECT('l', 'Noche', 'v', COALESCE(fd.d1824, 0))
    ) AS franjasDelitos,
    COALESCE(t.tipos, '{}'::JSONB) AS tiposDelito,
    COALESCE(t2.subclas, '{}'::JSONB) AS subclas,
    COALESCE(tsfa.subclas_franjas, '{}'::JSONB) AS subclasFranjas,
    COALESCE(a.robos_frustrados, 0) AS robosFrustrados,
    COALESCE(a.operativos, 0) AS operativosCount,
    COALESCE(a.serenazgo_sin_fronteras, 0) AS "serenazgoSinFronteras",
    COALESCE(a.operativos_conjuntos, 0) AS operativosConjuntos,
    JSONB_BUILD_ARRAY(
      JSONB_BUILD_OBJECT('l', 'Mañana', 'v', COALESCE(oc.o0612, 0)),
      JSONB_BUILD_OBJECT('l', 'Tarde', 'v', COALESCE(oc.o1218, 0)),
      JSONB_BUILD_OBJECT('l', 'Noche', 'v', COALESCE(oc.o1824, 0))
    ) AS operativosConjuntosFranjas,
    COALESCE(a.coord_vecinales, 0) AS coordVecinales,
    COALESCE(a.capturas, 0) AS capturas,
    COALESCE(a.patrullaje, 0) AS patrullajeCount,
    COALESCE(a.patrullaje_integrado, 0) AS patrullajeIntegrado,
    COALESCE(a.patrullaje_extraordinario, 0) AS "patrullajeExtraordinario",
    COALESCE(pic.comisarias, '{}'::JSONB) AS patrullajeIntegradoComisarias,
    COALESCE(pec.comisarias, '{}'::JSONB) AS patrullajeExtraordinarioComisarias,
    COALESCE(a.coordinacion_capacitaciones, 0) AS coordinacionCapacitaciones,
    JSONB_BUILD_OBJECT(
      'vecinos', COALESCE(a.cap_vecinos, 0),
      'escolares', COALESCE(a.cap_escolares, 0),
      'vigilantes', COALESCE(a.cap_vigilantes, 0)
    ) AS capacitacionesDetalle
  FROM public.jefes_area ja
  LEFT JOIN agg a ON a.sector = ja.sector
  LEFT JOIN fran f ON f.sector = ja.sector
  LEFT JOIN franD fd ON fd.sector = ja.sector
  LEFT JOIN ocFran oc ON oc.sector = ja.sector
  LEFT JOIN patIntCom pic ON pic.sector = ja.sector
  LEFT JOIN patExtraCom pec ON pec.sector = ja.sector
  LEFT JOIN comis c ON c.sector = ja.sector
  LEFT JOIN top10 t ON t.sector = ja.sector
  LEFT JOIN top10_sub t2 ON t2.sector = ja.sector
  LEFT JOIN tsf_agg tsfa ON tsfa.sector = ja.sector
  ORDER BY ja.sector;
END;
$$;
