-- Histórico mensual de los indicadores operativos del dashboard.
-- Requiere public.incidencias_diaria (crear/actualizar con mv_dashboard.sql).
-- Luego: NOTIFY pgrst, 'reload schema';

DROP FUNCTION IF EXISTS public.get_dashboard_monthly_history(date,date,text,text);
CREATE OR REPLACE FUNCTION public.get_dashboard_monthly_history(
  p_fecha_inicio DATE DEFAULT NULL,
  p_fecha_fin DATE DEFAULT NULL,
  p_sector TEXT DEFAULT NULL,
  p_turno_filter TEXT DEFAULT NULL
)
RETURNS TABLE (
  mes DATE,
  delitos BIGINT,
  tiempo_respuesta_min NUMERIC,
  patrullaje_integrado BIGINT,
  capacitaciones BIGINT,
  patrullaje BIGINT,
  operativos_conjuntos BIGINT,
  puntos_riesgo BIGINT
)
LANGUAGE sql
AS $$
  WITH base AS (
    SELECT
      d.fecha,
      d.franja,
      d.inc_delictivas,
      d.tasa_resp,
      d.n_tasa,
      d.patrullaje_integrado,
      d.patrullaje,
      d.coordinacion_capacitaciones,
      d.operativos_conjuntos
    FROM public.incidencias_diaria d
    WHERE
      (p_fecha_inicio IS NULL OR d.fecha >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR d.fecha <= p_fecha_fin)
      AND (p_sector IS NULL OR p_sector = '' OR d.sector = p_sector)
      AND (
        p_turno_filter IS NULL
        OR p_turno_filter = ''
        OR d.franja = CASE p_turno_filter
          WHEN 'manana' THEN '0612'
          WHEN 'tarde' THEN '1218'
          WHEN 'noche' THEN '1824'
          ELSE NULL
        END
      )
  ),
  rango AS (
    SELECT
      date_trunc('month', COALESCE(p_fecha_inicio, (SELECT MIN(fecha) FROM base)))::DATE AS desde,
      date_trunc('month', COALESCE(p_fecha_fin, (SELECT MAX(fecha) FROM base)))::DATE AS hasta
  ),
  meses AS (
    SELECT generate_series(r.desde::TIMESTAMP, r.hasta::TIMESTAMP, INTERVAL '1 month')::DATE AS mes
    FROM rango r
    WHERE r.desde IS NOT NULL AND r.hasta IS NOT NULL
  ),
  mensual AS (
    SELECT
      date_trunc('month', b.fecha)::DATE AS mes,
      SUM(b.inc_delictivas)::BIGINT AS delitos,
      SUM(b.tasa_resp * b.n_tasa) / NULLIF(SUM(b.n_tasa), 0) AS tiempo_respuesta_min,
      SUM(b.patrullaje_integrado)::BIGINT AS patrullaje_integrado,
      SUM(b.coordinacion_capacitaciones)::BIGINT AS capacitaciones,
      SUM(b.patrullaje)::BIGINT AS patrullaje,
      SUM(b.operativos_conjuntos)::BIGINT AS operativos_conjuntos
    FROM base b
    GROUP BY 1
  ),
  puntos AS (
    SELECT
      date_trunc('month', i.fecha_apertura)::DATE AS mes,
      COUNT(*)::BIGINT AS puntos_riesgo
    FROM public.incidencias i
    WHERE LOWER(BTRIM(i.sub_clasificacion)) = 'delitos'
      AND i.latitud IS NOT NULL
      AND i.longitud IS NOT NULL
      AND (p_fecha_inicio IS NULL OR i.fecha_apertura >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR i.fecha_apertura <= p_fecha_fin)
      AND (p_sector IS NULL OR p_sector = '' OR
        (CASE UPPER(i.sector) WHEN '9A' THEN '9' WHEN '9B' THEN '9' ELSE UPPER(i.sector) END) = p_sector)
      AND (
        p_turno_filter IS NULL
        OR p_turno_filter = ''
        OR public.clasificar_franja(i.turno) = CASE p_turno_filter
          WHEN 'manana' THEN '06–12h'
          WHEN 'tarde' THEN '12–18h'
          WHEN 'noche' THEN '18–24h'
          ELSE NULL
        END
      )
    GROUP BY 1
  )
  SELECT
    m.mes,
    COALESCE(d.delitos, 0)::BIGINT,
    d.tiempo_respuesta_min,
    COALESCE(d.patrullaje_integrado, 0)::BIGINT,
    COALESCE(d.capacitaciones, 0)::BIGINT,
    COALESCE(d.patrullaje, 0)::BIGINT,
    COALESCE(d.operativos_conjuntos, 0)::BIGINT,
    COALESCE(p.puntos_riesgo, 0)::BIGINT
  FROM meses m
  LEFT JOIN mensual d ON d.mes = m.mes
  LEFT JOIN puntos p ON p.mes = m.mes
  ORDER BY m.mes;
$$;

GRANT EXECUTE ON FUNCTION public.get_dashboard_monthly_history(date,date,text,text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
