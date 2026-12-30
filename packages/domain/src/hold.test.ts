import holdCases from '../golden/hold.json';
import { checkHold } from './hold';
import { BRANCH, grantsOf } from './testing/counter';
import { runGolden, type GoldenFile } from './testing/golden';

// Holding a bill (POS-08, POS spec §17, W1-12).

interface HoldCase {
  userId: string;
  lineCount: number;
  label?: string | null;
}

runGolden(holdCases as unknown as GoldenFile<HoldCase>, (i) =>
  checkHold({
    grants: grantsOf(i.userId),
    branchId: BRANCH,
    lineCount: i.lineCount,
    label: i.label ?? null,
  }),
);
