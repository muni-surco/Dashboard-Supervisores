-- Puntos críticos: agrupa los delitos con coordenadas por celda de 4 decimales.
-- Devuelve JSONB: [{sector, lat, lng, tipo, cnt}, ...] ordenado por cnt DESC.
-- Luego: NOTIFY pgrst, 'reload schema';

CREATE INDEX IF NOT EXISTS idx_incidencias_delitos_coord
  ON public.incidencias (latitud, longitud)
  WHERE LOWER(BTRIM(sub_clasificacion)) = 'delitos';

DROP FUNCTION IF EXISTS public.get_puntos_riesgo(date,date,text,integer);
CREATE OR REPLACE FUNCTION public.get_puntos_riesgo(
  p_fecha_inicio DATE DEFAULT NULL,
  p_fecha_fin DATE DEFAULT NULL,
  p_turno_filter TEXT DEFAULT NULL,
  p_limite INTEGER DEFAULT 200
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_zonas JSONB;
BEGIN
  WITH zonas AS (
    SELECT
      CASE UPPER(i.sector) WHEN '9A' THEN '9' WHEN '9B' THEN '9' ELSE UPPER(i.sector) END AS sector,
      ROUND(i.latitud::NUMERIC, 4) AS lat,
      ROUND(i.longitud::NUMERIC, 4) AS lng,
      COALESCE(NULLIF(BTRIM(i.tipo), ''), 'Sin tipo') AS tipo,
      COUNT(*) AS cnt
    FROM public.incidencias i
    WHERE LOWER(BTRIM(i.sub_clasificacion)) = 'delitos'
      AND i.latitud IS NOT NULL
      AND i.longitud IS NOT NULL
      AND (p_fecha_inicio IS NULL OR i.fecha_apertura >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR i.fecha_apertura <= p_fecha_fin)
      AND (p_turno_filter IS NULL OR p_turno_filter = '' OR public.clasificar_franja(i.turno) = (
        CASE p_turno_filter
          WHEN 'manana' THEN '06–12h'
          WHEN 'tarde' THEN '12–18h'
          WHEN 'noche' THEN '18–24h'
          ELSE NULL
        END))
    GROUP BY 1, 2, 3, 4
    ORDER BY COUNT(*) DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limite, 200), 1), 1000)
  )
  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT(
    'sector', sector, 'lat', lat, 'lng', lng, 'tipo', tipo, 'cnt', cnt
  ) ORDER BY cnt DESC), '[]'::JSONB)
  INTO v_zonas
  FROM zonas;

  RETURN v_zonas;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_puntos_riesgo(date,date,text,integer) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
