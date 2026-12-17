-- Metas institucionales de los 6 indicadores C4.
-- sector = 'TODOS' aplica la meta a todos los sectores; si existe una fila
-- específica por sector, esa prevalece en el dashboard.
-- Ejecutar en el SQL Editor y luego: NOTIFY pgrst, 'reload schema';

CREATE TABLE IF NOT EXISTS public.metas_indicadores (
  indicador TEXT NOT NULL,
  sector TEXT NOT NULL DEFAULT 'TODOS',
  periodo TEXT NOT NULL DEFAULT '2026',
  meta NUMERIC NOT NULL,
  PRIMARY KEY (indicador, sector, periodo)
);

ALTER TABLE public.metas_indicadores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lectura_publica_metas" ON public.metas_indicadores;
CREATE POLICY "lectura_publica_metas" ON public.metas_indicadores
  FOR SELECT TO anon, authenticated USING (true);

GRANT SELECT ON public.metas_indicadores TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_cumplimiento_metas(p_periodo TEXT DEFAULT '2026')
RETURNS TABLE (indicador TEXT, sector TEXT, periodo TEXT, meta NUMERIC)
LANGUAGE sql
STABLE
AS $$
  SELECT m.indicador, m.sector, m.periodo, m.meta
  FROM public.metas_indicadores m
  WHERE m.periodo = p_periodo;
$$;

GRANT EXECUTE ON FUNCTION public.get_cumplimiento_metas(TEXT) TO anon, authenticated;

-- Los nombres de indicador deben coincidir exactamente con los del dashboard:
--   1 · Incidencia delictiva
--   2 · Puntos de riesgo
--   3 · Capacitaciones y participación   (alias legacy: '3 · Prevención y participación')
--   4 · Operativos conjuntos
--   5 · Patrullaje integrado
--   6 · Metas operativas
-- Ejemplo:
-- INSERT INTO public.metas_indicadores (indicador, sector, periodo, meta) VALUES
--   ('1 · Incidencia delictiva', 'TODOS', '2026', 120),
--   ('4 · Operativos conjuntos', 'TODOS', '2026', 600)
-- ON CONFLICT (indicador, sector, periodo) DO UPDATE SET meta = EXCLUDED.meta;

NOTIFY pgrst, 'reload schema';
