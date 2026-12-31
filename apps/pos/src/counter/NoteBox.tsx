import { MAX_BILL_NOTE } from '@erp/domain';
import { useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { pressOf, runWith, scanEnded, type KeyRun } from './box-keys';
import { Key } from './Key';

/** From so many characters left on, the box says how many. */
const LEFT_FROM = 40;

/** The bill's note, typed on it (W2-75, D-184). */
export interface BillNote {
  text: string;
  onText: (text: string) => void;
  onFocus: () => void;
  /** The cursor goes to the search. */
  onDone: () => void;
  /** Something was scanned with the cursor here: it goes on the bill, as scanned in the search. */
  onScan: (keys: string) => void;
}

/**
 * The note printed on the bill (W2-75, D-184, POS spec §10), beside the sums: always there and as high as they are, so it
 * takes nothing from the lines. A field to fill in or leave; every change is kept at once, like the walk-in's phone.
 */
export function NoteBox({ note, noteRef }: { note: BillNote; noteRef: Ref<HTMLTextAreaElement> }) {
  const { t } = useTranslation();
  const [typing, setTyping] = useState(false);
  const run = useRef<KeyRun | null>(null);
  /** What it said when the cursor came, for Esc. */
  const was = useRef('');
  const left = MAX_BILL_NOTE - note.text.length;

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const scan = scanEnded(run.current, e.timeStamp);
      run.current = null;
      if (scan === null) return note.onDone();
      note.onText(scan.before);
      return note.onScan(scan.keys);
    }
    if (e.key === 'Escape' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      if (e.key === 'Escape') note.onText(was.current);
      return note.onDone();
    }
    const press = pressOf(e);
    if (press === null) return;
    // A key held down repeats as fast as a scanner sends.
    run.current = e.repeat ? null : runWith(run.current, press);
  };

  return (
    <div className="relative">
      <textarea
        ref={noteRef}
        dir="auto"
        autoComplete="off"
        maxLength={MAX_BILL_NOTE}
        aria-label={t('bill.note')}
        aria-keyshortcuts="Alt+N"
        placeholder={t('bill.note')}
        value={note.text}
        onFocus={() => {
          was.current = note.text;
          setTyping(true);
          note.onFocus();
        }}
        onBlur={() => {
          setTyping(false);
          run.current = null;
        }}
        // One paragraph: a pasted address loses its line breaks.
        onChange={(e) => note.onText(e.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
        onKeyDown={onKeyDown}
        className="absolute inset-0 m-0 size-full resize-none rounded-[10px] border border-box bg-surface px-3 py-[7px] text-sm leading-[19px] outline-none placeholder:text-muted-foreground hover:border-muted-foreground focus:border-field focus:shadow-ring"
      />
      {!typing && note.text === '' && (
        <Key aria-hidden className="pointer-events-none absolute end-2 top-[7px]">
          Alt+N
        </Key>
      )}
      {left <= LEFT_FROM && (
        <small
          role="status"
          className="pointer-events-none absolute end-2.5 bottom-[3px] bg-surface ps-1.5 text-xs text-muted-foreground tabular-nums"
        >
          {t('bill.noteLeft', { count: left })}
        </small>
      )}
    </div>
  );
}
