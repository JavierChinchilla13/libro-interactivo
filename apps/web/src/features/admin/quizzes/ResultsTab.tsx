import { useQuery } from '@tanstack/react-query';
import { Button, SelectField, TextField } from '../../../shared/ui/controls';
import { Card, EmptyState } from '../../../shared/ui/layout';
import { keys, wikiApi } from '../api';
import { MediaField } from '../components/MediaFields';
import { RichTextEditor } from '../components/RichTextEditor';
import { StringListEditor } from '../components/StringListEditor';
import { addResult, removeResult, updateResult, type Draft, type DraftResult } from './draft';
import { anchorId } from './quizTarget';

/** Pestaña «Resultados»: título, descripción, secuencia de revelado, datos e imagen o video corto. */
export function ResultsTab({
  draft,
  bookId,
  onChange,
}: {
  draft: Draft;
  bookId: string;
  onChange: (draft: Draft) => void;
}) {
  const fields = useQuery({
    queryKey: [...keys.wiki, 'power_field', bookId, 'saga'],
    // Los campos del libro y los de toda la saga: el servidor reconoce los dos al publicar y al mostrar el resultado.
    queryFn: () => wikiApi.list({ kind: 'power_field', bookId, includeSaga: 'true' }),
  });
  const fieldOptions: FieldOption[] = (fields.data?.entries ?? []).map((field) => ({
    slug: field.slug,
    name: field.name,
    status: field.status,
    saga: field.bookId === undefined,
  }));
  if (draft.stages.length === 0) {
    return (
      <EmptyState title="Primero agrega una etapa">
        Los resultados pertenecen a una etapa: en la pestaña «Etapas y preguntas» crea la primera.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {draft.stages.map((stage) => {
        const results = draft.results.filter((result) => result.stageId === stage.id);
        return (
          <section
            key={stage.id}
            id={anchorId.stageResults(stage.id)}
            aria-labelledby={`results-${stage.id}`}
            className="flex scroll-mt-24 flex-col gap-4"
          >
            <h2 id={`results-${stage.id}`} className="text-lg font-semibold">
              Resultados de «{stage.title?.trim() || stage.id}»
            </h2>
            {results.map((result) => (
              <ResultEditor
                key={result.key}
                draft={draft}
                result={result}
                fields={fieldOptions}
                fieldsState={fields.isError ? 'error' : fields.isPending ? 'loading' : 'ready'}
                onChange={onChange}
              />
            ))}
            <Button
              variant="secondary"
              className="self-start"
              onClick={() => onChange(addResult(draft, stage.id))}
            >
              + Resultado en esta etapa
            </Button>
          </section>
        );
      })}
    </div>
  );
}

/** Un campo de poder que se puede elegir en un resultado. */
interface FieldOption {
  slug: string;
  name: string;
  status: string;
  /** Sin libro: sirve a todos los libros de la saga. */
  saga: boolean;
}

const FIELD_HINT =
  'Quien obtiene este resultado ve el fondo animado de ese campo. El fondo animado se elige en la ficha del campo, en la wiki.';

/** Texto de ayuda del selector: explica por qué puede no haber opciones en vez de dejar solo «Ninguno». */
function fieldHint(state: 'loading' | 'ready' | 'error', fields: readonly FieldOption[]): string {
  if (state === 'error')
    return 'No pudimos cargar los campos de poder. Recarga la página para intentarlo de nuevo.';
  if (state === 'ready' && fields.length === 0)
    return 'Todavía no hay campos de poder para este libro. Créalos en Wiki › Campos de poder y publícalos para poder elegirlos aquí.';
  if (fields.some((field) => field.status !== 'published'))
    return `${FIELD_HINT} Solo los campos publicados muestran el fondo.`;
  return FIELD_HINT;
}

function ResultEditor({
  draft,
  result,
  fields,
  fieldsState,
  onChange,
}: {
  draft: Draft;
  result: DraftResult;
  fields: readonly FieldOption[];
  fieldsState: 'loading' | 'ready' | 'error';
  onChange: (draft: Draft) => void;
}) {
  const set = (patch: Partial<DraftResult>) => onChange(updateResult(draft, result.key, patch));
  const facts = result.facts ?? [];
  const reveal = result.reveal ?? { lines: [] };

  return (
    <div id={anchorId.result(result.key)} className="scroll-mt-24">
      <Card as="article" className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium">
            {result.title || 'Resultado sin título'}{' '}
            <span className="text-xs font-normal text-muted">({result.key})</span>
          </h3>
          <Button variant="ghost" onClick={() => onChange(removeResult(draft, result.key))}>
            Eliminar
          </Button>
        </div>
        <TextField
          label="Título"
          value={result.title}
          maxLength={160}
          onChange={(event) => set({ title: event.target.value })}
        />
        <RichTextEditor
          label="Descripción"
          value={result.description ?? ''}
          onChange={(html) => set({ description: html })}
        />
        <MediaField
          value={result.media}
          onChange={(media) => {
            const { media: _removed, ...rest } = result;
            onChange({
              ...draft,
              results: draft.results.map((current) =>
                current.key === result.key ? (media ? { ...rest, media } : rest) : current,
              ),
            });
          }}
        />
        <SelectField
          label="Campo de poder"
          value={result.fieldSlug ?? ''}
          placeholder="Ninguno"
          hint={fieldHint(fieldsState, fields)}
          options={[
            ...fields.map((field) => ({
              value: field.slug,
              label: `${field.name}${field.saga ? ' (toda la saga)' : ''}${field.status === 'published' ? '' : ' (sin publicar)'}`,
            })),
            // Un campo elegido que ya no aparece en la lista (borrado o de otro libro) no debe verse como «Ninguno».
            ...(result.fieldSlug && !fields.some((field) => field.slug === result.fieldSlug)
              ? [{ value: result.fieldSlug, label: `${result.fieldSlug} (no encontrado)` }]
              : []),
          ]}
          onChange={(event) => {
            const { fieldSlug: _removed, ...rest } = result;
            onChange({
              ...draft,
              results: draft.results.map((current) =>
                current.key === result.key
                  ? event.target.value
                    ? { ...rest, fieldSlug: event.target.value }
                    : rest
                  : current,
              ),
            });
          }}
        />
        <StringListEditor
          label="Líneas propias antes de este resultado"
          addLabel="Línea"
          items={reveal.lines}
          onChange={(lines) => set({ reveal: { ...reveal, lines } })}
        />
        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-medium">
            Datos curiosos del resultado (por ejemplo «Tu cápsula»)
          </legend>
          {facts.map((fact, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <TextField
                label="Nombre del dato"
                value={fact.label}
                maxLength={80}
                onChange={(event) =>
                  set({
                    facts: facts.map((f, i) =>
                      i === index ? { ...f, label: event.target.value } : f,
                    ),
                  })
                }
              />
              <TextField
                label="Contenido"
                value={fact.value}
                maxLength={500}
                onChange={(event) =>
                  set({
                    facts: facts.map((f, i) =>
                      i === index ? { ...f, value: event.target.value } : f,
                    ),
                  })
                }
              />
              <Button
                variant="ghost"
                aria-label={`Quitar el dato ${index + 1}`}
                onClick={() => set({ facts: facts.filter((_, i) => i !== index) })}
              >
                ✕
              </Button>
            </div>
          ))}
          <Button
            variant="secondary"
            className="self-start"
            onClick={() => set({ facts: [...facts, { label: '', value: '' }] })}
          >
            + Dato
          </Button>
        </fieldset>
      </Card>
    </div>
  );
}
