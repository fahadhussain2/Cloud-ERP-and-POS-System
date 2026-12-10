import cases from '../golden/fitters-to-pay.json';
import { fittersToPay, type FittersToPayInput } from './fitters';
import { runGolden, type GoldenFile } from './testing/golden';

// What each fitter can be paid now (W2-39, D-149, owner answer 1), for the desk's panel and the back-office list.
runGolden(cases as unknown as GoldenFile<FittersToPayInput>, (i) => fittersToPay(i));
