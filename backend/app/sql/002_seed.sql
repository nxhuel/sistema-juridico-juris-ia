-- Carpetas iniciales de la base de conocimiento y relaciones de ejemplo.
-- Las carpetas se crean vacias: los textos de las leyes se cargan desde la UI
-- (archivo o enlace de InfoLEG).
SET search_path TO {{schema}}, public;

INSERT INTO kb_folders (name, description) VALUES
  ('Constitución Nacional', 'Norma suprema. Art. 31 CN: supremacía constitucional.'),
  ('Código Penal', 'Ley 11.179 y modificatorias. Incluye los delitos militares incorporados por la Ley 26.394.'),
  ('Régimen Militar (Ley 26.394)', 'Código de Disciplina de las Fuerzas Armadas (Anexo IV Ley 26.394): faltas disciplinarias.'),
  ('Patentes y Modelos de Utilidad (Ley 24.481)', 'Régimen de patentes de invención y modelos de utilidad.'),
  ('Ley de Contrato de Trabajo (LCT)', 'Ley 20.744.'),
  ('Código Civil y Comercial', 'Ley 26.994.'),
  ('Derecho de Familia', ''),
  ('Propiedad Horizontal', '');

INSERT INTO law_relations (source_folder_id, target_folder_id, relation_type, criterion)
SELECT s.id, t.id, r.relation_type, r.criterion
FROM (VALUES
  ('Régimen Militar (Ley 26.394)', 'Código Penal', 'derivacion',
   'Primero verificar si el hecho encuadra en una falta disciplinaria del Código de Disciplina. Si el hecho excede lo disciplinario y constituye un delito (por ejemplo homicidio o lesiones de un militar a un compañero), derivar al Código Penal.'),
  ('Régimen Militar (Ley 26.394)', 'Constitución Nacional', 'jerarquia',
   'Controlar que la solución respete las garantías constitucionales (debido proceso, defensa en juicio, art. 18 CN).'),
  ('Código Penal', 'Constitución Nacional', 'jerarquia',
   'Controlar principio de legalidad y garantías del art. 18 CN.')
) AS r(src, dst, relation_type, criterion)
JOIN kb_folders s ON s.name = r.src
JOIN kb_folders t ON t.name = r.dst;

INSERT INTO audit_events (entity, action, actor, payload)
VALUES ('sistema', 'inicializar_base', 'sistema', '{"migracion":"002_seed"}');
