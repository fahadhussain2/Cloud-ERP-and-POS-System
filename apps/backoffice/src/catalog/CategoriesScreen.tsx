import type { CatalogLookups } from '@erp/contracts';
import { PageHeader } from '@erp/ui';
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import {
  Button,
  IconButton,
  ListLoad,
  ListToolbar,
  loadState,
  Table,
  TableActions,
  TableBody,
  TableBox,
  TableCell,
  TableCount,
  TableHead,
  TableHeader,
  TableRow,
  UpdatingNote,
} from '../ui';
import { CategoryDialog } from './CategoryDialog';
import { percentText, useLookups } from './data';

// Categories (W1-15, CAT-01, CAT-05): code, name and floor margin, the "+ 5 %" of floor = cost + margin (PRD Q2).
// W2-55 (D-166): a category is added and renamed here, in one window, by whoever edits items; the margin moved into it
// and stays the owner's (D-104). A changed margin re-writes the category's floors at once, so the counters get them at
// their next pull. No delete: a wrong name is corrected.

/** The heading, the search and the list share one narrow column: three short columns read as one row, where the page's
 * whole width left them far apart (owner, 2026-12-22). The gap is the page's own. */
const COLUMN = 'flex w-full max-w-[600px] min-w-0 flex-col gap-2.5';

export function CategoriesScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const { lookups, load, reload } = useLookups(api);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<CatalogLookups['categories'][number] | 'new' | null>(null);
  // Loading (W2-44 part C, D-153): grey rows until the categories are in, dimmed while they load again after a save,
  // and a failure with Try again.
  const state = loadState(load);
  // By code or name, every word somewhere in either.
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = lookups?.categories.filter((c) =>
    words.every((w) => `${c.code} ${c.name}`.toLowerCase().includes(w)),
  );
  return (
    <>
      <div className={COLUMN}>
        <PageHeader
          title={t('catalog.categories.title')}
          help={t('catalog.categories.help')}
          actions={
            lookups?.can.editItems && (
              <Button icon={Plus} onClick={() => setEditing('new')}>
                {t('catalog.categories.new')}
              </Button>
            )
          }
        />
        <ListToolbar
          search={{ label: t('catalog.categories.search'), value: text, onChange: setText }}
          end={state.updating && <UpdatingNote />}
        />
        <TableBox className="overflow-hidden" busy={state.updating}>
          <ListLoad state={state} bar={false} what={t('catalog.categories.title')} columns={4}>
            {shown &&
              (shown.length === 0 ? (
                <p className="m-0 p-4 text-muted-foreground">
                  {t(words.length ? 'catalog.categories.noMatch' : 'catalog.categories.empty')}
                </p>
              ) : (
                <Table aria-label={t('catalog.categories.title')}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('catalog.fields.code')}</TableHead>
                      <TableHead>{t('catalog.fields.name')}</TableHead>
                      <TableHead className="text-end">{t('catalog.categories.margin')}</TableHead>
                      <TableHead>
                        <span className="sr-only">{t('catalog.categories.actions')}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-mono">{c.code}</TableCell>
                        {/* Wraps on a phone, so a long name doesn't push the pencil out of sight. */}
                        <TableCell className="whitespace-normal">{c.name}</TableCell>
                        <TableCell className="text-end whitespace-nowrap tabular-nums">
                          {c.floorMarginBp === null ? '—' : `${percentText(c.floorMarginBp)} %`}
                        </TableCell>
                        <TableActions>
                          <IconButton
                            icon={Pencil}
                            label={t('catalog.categories.editOf', { code: c.code })}
                            onClick={() => setEditing(c)}
                          />
                        </TableActions>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableCount columns={4} label={t('catalog.categories.title')} count={shown.length} />
                </Table>
              ))}
          </ListLoad>
        </TableBox>
      </div>
      {editing !== null && lookups && (
        <CategoryDialog
          api={api}
          category={editing === 'new' ? null : editing}
          can={lookups.can}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </>
  );
}
