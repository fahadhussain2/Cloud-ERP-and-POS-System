import type { CatalogLookups, CategoryAdded, CategoryRefusal } from '@erp/contracts';
import { CATEGORY_FLOOR_MARGIN_BP, categoryProblems } from '@erp/domain';
import { Label } from '@erp/ui';
import { Plus, Save } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { FIELD_LABEL, FieldNote, FormDialog, notify, REQUIRED, TextBox, TextInput } from '../ui';
import { catalogRefusal, percentText, percentValue } from './data';

// A category added or edited in one window (W2-55, D-166): from its screen, and from the item form when the search
// finds none. The code can't change once added, as item codes start with it; the margin is the owner's (D-104), greyed
// out for anyone else; only what changed is sent. Checked here with the server's own check, each problem at its field.
// Where it is used inside another form, it is rendered beside that form, not in it: React passes a submit up through
// a portal, so "Add category" would also submit the form around it.

type Category = CatalogLookups['categories'][number];
type Field = 'code' | 'name' | 'floorMarginBp';

/** A code to show how item codes start, until a good one is typed. */
const EXAMPLE = 'DCAM';

export function CategoryDialog({
  api,
  category,
  name: startName = '',
  can,
  onClose,
  onDone,
}: {
  api: Api;
  /** The category to edit; null for a new one. */
  category: Category | null;
  /** A new one's name, as typed where it was missed. */
  name?: string;
  can: Pick<CatalogLookups['can'], 'editItems' | 'editPrices'>;
  onClose: () => void;
  /** Saved: the new category, or the one edited. */
  onDone: (category: CategoryAdded) => void;
}) {
  const { t } = useTranslation();
  const isNew = category === null;
  const marginId = useId();
  const [code, setCode] = useState(category?.code ?? '');
  const [name, setName] = useState(category?.name ?? startName);
  const [margin, setMargin] = useState(
    percentText(isNew ? CATEGORY_FLOOR_MARGIN_BP : category.floorMarginBp),
  );
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [busy, setBusy] = useState(false);
  const clear = (at: Field) => errors[at] && setErrors({ ...errors, [at]: undefined });

  const submit = async () => {
    // Only what this person may change, and on Edit only what they did change.
    const bp = percentValue(margin);
    const newName = isNew || name.trim() !== category.name.trim();
    const newMargin = can.editPrices && (isNew || bp !== category.floorMarginBp);
    if (!newName && !newMargin) return onClose();
    const checked = categoryProblems({
      ...(isNew ? { code } : {}),
      ...(newName ? { name } : {}),
      // Not a percentage at all: not a number of basis points either.
      ...(newMargin ? { floorMarginBp: bp === undefined ? Number.NaN : bp } : {}),
    });
    if (checked.problems.length > 0) return show(checked.problems);
    const changes = {
      ...(newName ? { name: checked.name } : {}),
      ...(newMargin ? { floorMarginBp: bp ?? null } : {}),
    };
    setBusy(true);
    const r = isNew
      ? await api('POST', '/api/catalog/categories', { code: checked.code, ...changes })
      : await api('PATCH', `/api/catalog/categories/${encodeURIComponent(category.id)}`, {
          rowVersion: category.rowVersion,
          ...changes,
        });
    setBusy(false);
    if (r.status === 201) {
      const added = r.body as CategoryAdded;
      notify.done(t('catalog.categories.added', { code: added.code, name: added.name }));
      return onDone(added);
    }
    if (r.status === 200 && !isNew) {
      notify.done(
        t(newMargin ? 'catalog.categories.savedMargin' : 'catalog.categories.saved', { code: category.code }),
      );
      return onDone({ id: category.id, code: category.code, name: newName ? checked.name : category.name });
    }
    const refused = r.body as Partial<CategoryRefusal> | null;
    if (refused?.error === 'invalid' && refused.problems?.length) return show(refused.problems);
    notify.problem(catalogRefusal(t, (k) => t(k) !== k, r.body));
  };
  const show = (problems: CategoryRefusal['problems']) =>
    setErrors(
      Object.fromEntries(problems.map((p) => [p.at, t(`catalog.problems.${p.code}`, { ...p.category })])),
    );

  const typed = categoryProblems({ code });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="sm"
      title={t(isNew ? 'catalog.categories.new' : 'catalog.categories.editTitle')}
      description={t(isNew ? 'catalog.categories.newHelp' : 'catalog.categories.editHelp')}
      actionLabel={t(isNew ? 'catalog.categories.add' : 'catalog.categories.save')}
      actionIcon={isNew ? Plus : Save}
      busy={busy}
      errors={errors}
      onSubmit={() => {
        if (!busy) void submit();
      }}
    >
      <TextInput
        label={<span className={REQUIRED}>{t('catalog.fields.code')}</span>}
        hint={
          isNew
            ? t('catalog.categories.codeHint', {
                code: typed.problems.length === 0 ? typed.code : EXAMPLE,
              })
            : t('catalog.categories.codeLocked')
        }
        error={errors.code}
        className="font-mono uppercase"
        disabled={!isNew}
        aria-required
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          clear('code');
        }}
      />
      <TextInput
        label={<span className={REQUIRED}>{t('catalog.fields.name')}</span>}
        error={errors.name}
        disabled={!can.editItems}
        aria-required
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          clear('name');
        }}
      />
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={marginId} className={FIELD_LABEL}>
          {t('catalog.categories.margin')}
        </Label>
        <span className="flex items-center gap-2">
          <TextBox
            id={marginId}
            className="w-24 text-end tabular-nums"
            inputMode="decimal"
            disabled={!can.editPrices}
            aria-invalid={errors.floorMarginBp ? true : undefined}
            aria-describedby={`${marginId}-note`}
            value={margin}
            onChange={(e) => {
              setMargin(e.target.value);
              clear('floorMarginBp');
            }}
          />
          <span aria-hidden="true">%</span>
        </span>
        <FieldNote
          id={`${marginId}-note`}
          error={errors.floorMarginBp}
          hint={
            can.editPrices ? (
              t('catalog.categories.marginHint')
            ) : (
              <>
                <span>{t('catalog.categories.marginOwner')}</span>
                {isNew && (
                  <span>
                    {' '}
                    {t('catalog.categories.marginStart', { percent: percentText(CATEGORY_FLOOR_MARGIN_BP) })}
                  </span>
                )}
              </>
            )
          }
        />
      </div>
    </FormDialog>
  );
}
